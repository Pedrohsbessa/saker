use kestrel_core::assertions::evaluate_assertions;
use kestrel_core::domain::{
    AuthConfig, Collection, ConsoleEntry, ExecutionOutcome, KeyValue, SavedRequest,
    ScriptContextInput, ScriptPhase,
};
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::interpolation::VariableScope;
use kestrel_core::ports::{HttpExecutor, ScriptEngine};

/// Executes the full Kestrel HTTP/GraphQL pipeline for a single request:
/// 1. Auth inheritance from parent collection
/// 2. Pre-request script (`pm.*` via Boa Engine)
/// 3. Variable interpolation (`{{var}}` & `{{$dynamic}}`)
/// 4. HTTP execution (`reqwest`)
/// 5. Post-response script (`pm.test` / `pm.expect` / env mutations)
/// 6. Declarative assertions (`status`, `json_path`, `json_schema`, `response_time_ms`, etc.)
pub async fn execute_request_pipeline(
    request: &SavedRequest,
    collection: Option<&Collection>,
    scope: &mut VariableScope,
    http: &dyn HttpExecutor,
    scripts: &dyn ScriptEngine,
) -> Result<ExecutionOutcome> {
    let mut http_spec = request
        .http
        .clone()
        .ok_or_else(|| KestrelError::Validation("request does not contain an HTTP spec".into()))?;

    if matches!(http_spec.auth, AuthConfig::Inherit) {
        if let Some(col) = collection {
            http_spec.auth = col.auth.clone();
        } else {
            http_spec.auth = AuthConfig::None;
        }
    }

    let mut all_console: Vec<ConsoleEntry> = Vec::new();
    let mut all_tests = Vec::new();
    let mut env_updates: Vec<(String, Option<String>)> = Vec::new();

    // 1. Pre-request scripts (collection-level, then request-level)
    let pre_scripts: Vec<&str> = collection
        .and_then(|c| c.scripts.pre_request.as_deref())
        .into_iter()
        .chain(request.scripts.pre_request.as_deref())
        .filter(|s| !s.trim().is_empty())
        .collect();

    for src in pre_scripts {
        let ctx = ScriptContextInput {
            phase: ScriptPhase::PreRequest,
            request_name: request.name.clone(),
            request: http_spec.clone(),
            response: None,
            env_vars: scope.environment.clone(),
            collection_vars: scope.collection.clone(),
            global_vars: scope.globals.clone(),
            local_vars: scope.local.clone(),
        };
        let res = scripts.run_script(src, &ctx)?;
        apply_script_mutations(scope, &mut http_spec, &res, &mut env_updates);
        all_console.extend(res.console);
        all_tests.extend(res.tests);
    }

    // 2. Variable interpolation
    let resolved_spec = scope.resolve_http_request(&http_spec)?;

    // 3. Execute HTTP request (redact any secret values from error strings)
    let mut response = http.execute(&resolved_spec).await.map_err(|e| match e {
        KestrelError::Http(msg) => KestrelError::Http(scope.redact(&msg)),
        other => other,
    })?;
    response.final_url = scope.redact(&response.final_url);

    // Build redacted request snapshot for post-response scripts so vault secrets are not leaked to scripts.
    let mut redacted_req_for_script = resolved_spec.clone();
    redacted_req_for_script.url = scope.redact(&redacted_req_for_script.url);
    for h in &mut redacted_req_for_script.headers {
        h.value = scope.redact(&h.value);
    }
    redacted_req_for_script.auth = AuthConfig::None;

    // 4. Post-response scripts (collection-level, then request-level)
    let post_scripts: Vec<&str> = collection
        .and_then(|c| c.scripts.post_response.as_deref())
        .into_iter()
        .chain(request.scripts.post_response.as_deref())
        .filter(|s| !s.trim().is_empty())
        .collect();

    for src in post_scripts {
        let ctx = ScriptContextInput {
            phase: ScriptPhase::PostResponse,
            request_name: request.name.clone(),
            request: redacted_req_for_script.clone(),
            response: Some(response.clone()),
            env_vars: scope.environment.clone(),
            collection_vars: scope.collection.clone(),
            global_vars: scope.globals.clone(),
            local_vars: scope.local.clone(),
        };
        let res = scripts.run_script(src, &ctx)?;
        apply_script_mutations(scope, &mut http_spec, &res, &mut env_updates);
        all_console.extend(res.console);
        all_tests.extend(res.tests);
    }

    for entry in &mut all_console {
        entry.message = scope.redact(&entry.message);
    }

    // 5. Evaluate declarative assertions
    let assertions = evaluate_assertions(&request.assertions, &response);
    let passed = assertions.iter().all(|a| a.passed) && all_tests.iter().all(|t| t.passed);

    Ok(ExecutionOutcome {
        request_id: request.id.clone(),
        request_name: request.name.clone(),
        resolved_url: scope.redact(&resolved_spec.url),
        resolved_method: resolved_spec.method.to_string(),
        response,
        assertions,
        script_tests: all_tests,
        console_logs: all_console,
        env_updates,
        passed,
    })
}

fn apply_script_mutations(
    scope: &mut VariableScope,
    spec: &mut kestrel_core::domain::HttpRequestSpec,
    res: &kestrel_core::domain::ScriptExecutionResult,
    env_updates: &mut Vec<(String, Option<String>)>,
) {
    for (k, v) in &res.env_mutations {
        match v {
            Some(val) => {
                scope.environment.insert(k.clone(), val.clone());
            }
            None => {
                scope.environment.shift_remove(k);
            }
        }
        env_updates.push((k.clone(), v.clone()));
    }
    for (k, v) in &res.collection_mutations {
        match v {
            Some(val) => {
                scope.collection.insert(k.clone(), val.clone());
            }
            None => {
                scope.collection.shift_remove(k);
            }
        }
    }
    for (k, v) in &res.global_mutations {
        match v {
            Some(val) => {
                scope.globals.insert(k.clone(), val.clone());
            }
            None => {
                scope.globals.shift_remove(k);
            }
        }
    }
    for (k, v) in &res.local_mutations {
        match v {
            Some(val) => {
                scope.local.insert(k.clone(), val.clone());
            }
            None => {
                scope.local.shift_remove(k);
            }
        }
    }
    for (k, v) in &res.header_mutations {
        spec.headers.retain(|h| !h.key.eq_ignore_ascii_case(k));
        if let Some(val) = v {
            spec.headers.push(KeyValue::new(k.clone(), val.clone()));
        }
    }
    if let Some(new_url) = &res.url_override {
        spec.url = new_url.clone();
    }
}
