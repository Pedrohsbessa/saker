use boa_engine::{property::Attribute, Context, JsString, Source};
use std::time::Instant;

use kestrel_core::domain::{ScriptContextInput, ScriptExecutionResult};
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::ports::ScriptEngine;

const PM_SHIM_JS: &str = include_str!("pm_shim.js");

/// Pure-Rust sandboxed JavaScript script engine powered by `boa_engine`.
#[derive(Debug, Clone)]
pub struct BoaScriptEngine {
    /// Maximum loop iterations allowed per script to prevent infinite loop DoS.
    pub max_loop_iterations: u64,
    /// Maximum call stack recursion depth.
    pub max_recursion_depth: usize,
}

impl Default for BoaScriptEngine {
    fn default() -> Self {
        Self {
            max_loop_iterations: 200_000,
            max_recursion_depth: 256,
        }
    }
}

impl ScriptEngine for BoaScriptEngine {
    fn run_script(&self, script: &str, ctx: &ScriptContextInput) -> Result<ScriptExecutionResult> {
        if script.trim().is_empty() {
            return Ok(ScriptExecutionResult::default());
        }

        let start = Instant::now();
        let mut boa_ctx = Context::default();
        boa_ctx
            .runtime_limits_mut()
            .set_loop_iteration_limit(self.max_loop_iterations);
        boa_ctx
            .runtime_limits_mut()
            .set_recursion_limit(self.max_recursion_depth);

        let input_json = serde_json::to_string(ctx)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;

        boa_ctx
            .register_global_property(
                JsString::from("__KESTREL_INPUT_JSON__"),
                JsString::from(input_json),
                Attribute::READONLY,
            )
            .map_err(|e| KestrelError::Script(format!("failed injecting script context: {e}")))?;

        boa_ctx
            .eval(Source::from_bytes(PM_SHIM_JS))
            .map_err(|e| KestrelError::Script(format!("pm runtime init failed: {e}")))?;

        boa_ctx
            .eval(Source::from_bytes(script))
            .map_err(|e| KestrelError::Script(format!("script runtime error: {e}")))?;

        let raw_result = boa_ctx
            .eval(Source::from_bytes("globalThis.__KESTREL_COLLECT_RESULT__()"))
            .map_err(|e| KestrelError::Script(format!("failed collecting script result: {e}")))?;

        let json_str = raw_result
            .as_string()
            .ok_or_else(|| KestrelError::Script("script result was not a JSON string".into()))?
            .to_std_string_escaped();

        let mut parsed: ScriptExecutionResult = serde_json::from_str(&json_str)
            .map_err(|e| KestrelError::Serialization(format!("invalid script result JSON: {e}")))?;
        parsed.duration_ms = start.elapsed().as_millis() as u64;
        Ok(parsed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use indexmap::IndexMap;
    use kestrel_core::domain::{
        HttpRequestSpec, HttpResponseData, ResponseHeader, ResponseSize, ResponseTimings,
        ScriptPhase,
    };

    #[test]
    fn executes_postman_pm_tests_and_env_mutations() {
        let engine = BoaScriptEngine::default();
        let ctx = ScriptContextInput {
            phase: ScriptPhase::PostResponse,
            request_name: "Login".into(),
            request: HttpRequestSpec::default(),
            response: Some(HttpResponseData {
                status: 200,
                status_text: "OK".into(),
                http_version: "HTTP/1.1".into(),
                final_url: "https://api.example.com/login".into(),
                headers: vec![ResponseHeader {
                    name: "Content-Type".into(),
                    value: "application/json".into(),
                }],
                cookies: vec![],
                body_text: r#"{"token":"jwt_abc_123","user":{"role":"admin"}}"#.into(),
                body_is_binary: false,
                content_type: Some("application/json".into()),
                timings: ResponseTimings {
                    total_ms: 42,
                    ttfb_ms: Some(20),
                    download_ms: Some(22),
                },
                size: ResponseSize {
                    headers_bytes: 32,
                    body_bytes: 47,
                    total_bytes: 79,
                },
                timestamp: Utc::now(),
            }),
            env_vars: IndexMap::new(),
            collection_vars: IndexMap::new(),
            global_vars: IndexMap::new(),
            local_vars: IndexMap::new(),
        };

        let script = r#"
            pm.test("Status is 200", function () {
                pm.response.to.have.status(200);
            });
            pm.test("Extracts token and verifies role", function () {
                const body = pm.response.json();
                pm.expect(body).to.have.property("token");
                pm.expect(body.user.role).to.equal("admin");
                pm.environment.set("auth_token", body.token);
            });
            console.log("Captured token successfully");
        "#;

        let res = engine.run_script(script, &ctx).unwrap();
        assert_eq!(res.tests.len(), 2);
        assert!(res.tests.iter().all(|t| t.passed), "tests: {:?}", res.tests);
        assert_eq!(
            res.env_mutations.get("auth_token").and_then(|v| v.as_deref()),
            Some("jwt_abc_123")
        );
        assert_eq!(res.console.len(), 1);
    }

    #[test]
    fn enforces_infinite_loop_limit() {
        let engine = BoaScriptEngine {
            max_loop_iterations: 1_000,
            max_recursion_depth: 64,
        };
        let ctx = ScriptContextInput {
            phase: ScriptPhase::PreRequest,
            request_name: "Loop".into(),
            request: HttpRequestSpec::default(),
            response: None,
            env_vars: IndexMap::new(),
            collection_vars: IndexMap::new(),
            global_vars: IndexMap::new(),
            local_vars: IndexMap::new(),
        };

        let res = engine.run_script("while (true) {}", &ctx);
        assert!(res.is_err());
    }
}
