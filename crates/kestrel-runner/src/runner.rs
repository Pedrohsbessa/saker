use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{Duration, Instant};

use crate::pipeline::execute_request_pipeline;
use kestrel_core::domain::{Collection, ExecutionOutcome, ProtocolKind};
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::interpolation::VariableScope;
use kestrel_core::ports::{HttpExecutor, ScriptEngine};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectionRunOptions {
    #[serde(default = "default_iterations")]
    pub iterations: usize,
    #[serde(default)]
    pub delay_ms: u64,
    #[serde(default)]
    pub bail_on_failure: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub data_rows: Vec<IndexMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_filter: Option<String>,
}

impl Default for CollectionRunOptions {
    fn default() -> Self {
        Self {
            iterations: 1,
            delay_ms: 0,
            bail_on_failure: false,
            data_rows: Vec::new(),
            folder_filter: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RequestRunResult {
    pub iteration: usize,
    pub request_id: String,
    pub request_name: String,
    pub passed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<ExecutionOutcome>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectionRunSummary {
    pub collection_name: String,
    pub iterations: usize,
    pub total_requests: usize,
    pub passed_requests: usize,
    pub failed_requests: usize,
    pub total_assertions: usize,
    pub passed_assertions: usize,
    pub failed_assertions: usize,
    pub total_duration_ms: u64,
    pub passed: bool,
    pub results: Vec<RequestRunResult>,
}

/// Runs all HTTP/GraphQL requests in a collection with variable persistence across steps,
/// iterations, and optional CSV/JSON data-driven inputs.
pub struct CollectionRunner<'a> {
    http: &'a dyn HttpExecutor,
    scripts: &'a dyn ScriptEngine,
}

impl<'a> CollectionRunner<'a> {
    pub fn new(http: &'a dyn HttpExecutor, scripts: &'a dyn ScriptEngine) -> Self {
        Self { http, scripts }
    }

    pub async fn run<F>(
        &self,
        collection: &Collection,
        base_scope: &VariableScope,
        options: &CollectionRunOptions,
        mut on_step: F,
    ) -> Result<CollectionRunSummary>
    where
        F: FnMut(&RequestRunResult),
    {
        let start = Instant::now();
        let mut scope = base_scope.clone();
        for v in &collection.variables {
            if v.enabled && !v.secret {
                scope.collection.insert(v.key.clone(), v.value.clone());
            }
        }

        let requests: Vec<_> = collection
            .requests
            .iter()
            .filter(|r| matches!(r.protocol, ProtocolKind::Http | ProtocolKind::Graphql))
            .filter(|r| {
                if let Some(filter) = &options.folder_filter {
                    r.folder_path
                        .as_deref()
                        .map(|f| f.starts_with(filter.as_str()))
                        .unwrap_or(false)
                } else {
                    true
                }
            })
            .collect();

        let total_iterations = if !options.data_rows.is_empty() {
            options.data_rows.len()
        } else {
            options.iterations.max(1)
        };

        let mut results = Vec::new();
        let mut passed_requests = 0usize;
        let mut failed_requests = 0usize;
        let mut total_assertions = 0usize;
        let mut passed_assertions = 0usize;
        let mut failed_assertions = 0usize;

        'outer: for iter_idx in 0..total_iterations {
            if let Some(row) = options.data_rows.get(iter_idx) {
                for (k, v) in row {
                    scope.local.insert(k.clone(), v.clone());
                }
            }

            for req in &requests {
                let step = match execute_request_pipeline(
                    req,
                    Some(collection),
                    &mut scope,
                    self.http,
                    self.scripts,
                )
                .await
                {
                    Ok(outcome) => {
                        let req_assert_total =
                            outcome.assertions.len() + outcome.script_tests.len();
                        let req_assert_pass = outcome.assertions.iter().filter(|a| a.passed).count()
                            + outcome.script_tests.iter().filter(|t| t.passed).count();
                        total_assertions += req_assert_total;
                        passed_assertions += req_assert_pass;
                        failed_assertions += req_assert_total.saturating_sub(req_assert_pass);

                        let ok = outcome.passed;
                        if ok {
                            passed_requests += 1;
                        } else {
                            failed_requests += 1;
                        }
                        RequestRunResult {
                            iteration: iter_idx + 1,
                            request_id: req.id.clone(),
                            request_name: req.name.clone(),
                            passed: ok,
                            outcome: Some(outcome),
                            error: None,
                        }
                    }
                    Err(e) => {
                        failed_requests += 1;
                        RequestRunResult {
                            iteration: iter_idx + 1,
                            request_id: req.id.clone(),
                            request_name: req.name.clone(),
                            passed: false,
                            outcome: None,
                            error: Some(e.to_string()),
                        }
                    }
                };

                on_step(&step);
                let should_bail = options.bail_on_failure && !step.passed;
                results.push(step);

                if should_bail {
                    break 'outer;
                }
                if options.delay_ms > 0 {
                    tokio::time::sleep(Duration::from_millis(options.delay_ms)).await;
                }
            }
        }

        let total_requests = results.len();
        Ok(CollectionRunSummary {
            collection_name: collection.name.clone(),
            iterations: total_iterations,
            total_requests,
            passed_requests,
            failed_requests,
            total_assertions,
            passed_assertions,
            failed_assertions,
            total_duration_ms: start.elapsed().as_millis() as u64,
            passed: failed_requests == 0,
            results,
        })
    }
}

/// Loads data-driven iteration rows from a `.csv` or `.json` file.
pub fn load_data_rows(path: impl AsRef<Path>) -> Result<Vec<IndexMap<String, String>>> {
    let path = path.as_ref();
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ext == "json" {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| KestrelError::Storage(format!("read data file: {e}")))?;
        let arr: Vec<serde_json::Value> = serde_json::from_str(&raw)
            .map_err(|e| KestrelError::Serialization(format!("invalid data JSON array: {e}")))?;
        let rows = arr
            .into_iter()
            .filter_map(|v| {
                let obj = v.as_object()?;
                let mut map = IndexMap::new();
                for (k, val) in obj {
                    let s = match val {
                        serde_json::Value::String(st) => st.clone(),
                        other => other.to_string(),
                    };
                    map.insert(k.clone(), s);
                }
                Some(map)
            })
            .collect();
        Ok(rows)
    } else {
        let mut rdr = csv::Reader::from_path(path)
            .map_err(|e| KestrelError::Storage(format!("read CSV data file: {e}")))?;
        let headers: Vec<String> = rdr
            .headers()
            .map_err(|e| KestrelError::Serialization(e.to_string()))?
            .iter()
            .map(ToString::to_string)
            .collect();
        let mut rows = Vec::new();
        for record in rdr.records() {
            let rec = record.map_err(|e| KestrelError::Serialization(e.to_string()))?;
            let mut map = IndexMap::new();
            for (h, val) in headers.iter().zip(rec.iter()) {
                map.insert(h.clone(), val.to_string());
            }
            rows.push(map);
        }
        Ok(rows)
    }
}

/// Renders a standard JUnit XML test report for CI/CD systems (GitHub Actions, GitLab CI, Jenkins).
pub fn render_junit_xml(summary: &CollectionRunSummary) -> String {
    let mut xml = String::new();
    xml.push_str(r#"<?xml version="1.0" encoding="UTF-8"?>"#);
    xml.push('\n');
    xml.push_str(&format!(
        r#"<testsuite name="{}" tests="{}" failures="{}" time="{:.3}">"#,
        escape_xml(&summary.collection_name),
        summary.total_requests,
        summary.failed_requests,
        summary.total_duration_ms as f64 / 1000.0
    ));
    xml.push('\n');

    for res in &summary.results {
        let time_secs = res
            .outcome
            .as_ref()
            .map(|o| o.response.timings.total_ms as f64 / 1000.0)
            .unwrap_or(0.0);
        xml.push_str(&format!(
            r#"  <testcase classname="iter-{}" name="{}" time="{:.3}">"#,
            res.iteration,
            escape_xml(&res.request_name),
            time_secs
        ));
        if !res.passed {
            let mut reasons = Vec::new();
            if let Some(err) = &res.error {
                reasons.push(err.clone());
            }
            if let Some(out) = &res.outcome {
                for a in out.assertions.iter().filter(|a| !a.passed) {
                    reasons.push(format!(
                        "Assertion '{}' failed: expected {}, got {}",
                        a.label, a.expected, a.actual
                    ));
                }
                for t in out.script_tests.iter().filter(|t| !t.passed) {
                    reasons.push(format!(
                        "Test '{}' failed: {}",
                        t.name,
                        t.error.as_deref().unwrap_or("failed")
                    ));
                }
            }
            xml.push_str(&format!(
                "\n    <failure message=\"{}\">{}</failure>\n  ",
                escape_xml(reasons.first().map(String::as_str).unwrap_or("failed")),
                escape_xml(&reasons.join("\n"))
            ));
        }
        xml.push_str("</testcase>\n");
    }
    xml.push_str("</testsuite>\n");
    xml
}

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn default_iterations() -> usize {
    1
}
