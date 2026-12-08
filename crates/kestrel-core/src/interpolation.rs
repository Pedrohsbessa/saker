use chrono::Utc;
use indexmap::IndexMap;
use rand::Rng;
use regex::Regex;
use std::collections::HashSet;
use std::sync::LazyLock;
use uuid::Uuid;

use crate::domain::{AuthConfig, HttpRequestSpec, KeyValue, MultipartField, RequestBody};
use crate::error::{KestrelError, Result};

static TEMPLATE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\{\{\s*([^{}]+?)\s*\}\}").expect("valid template regex"));

const MAX_INTERPOLATION_DEPTH: usize = 8;

/// Layered variable resolver obeying Kestrel/Postman scope precedence:
/// `local` > `environment` > `collection` > `globals` > `secrets` > dynamic `$...`
#[derive(Debug, Clone, Default)]
pub struct VariableScope {
    pub local: IndexMap<String, String>,
    pub environment: IndexMap<String, String>,
    pub collection: IndexMap<String, String>,
    pub globals: IndexMap<String, String>,
    pub secrets: IndexMap<String, String>,
}

impl VariableScope {
    pub fn lookup(&self, key: &str) -> Option<String> {
        if let Some(dynamic) = resolve_dynamic(key) {
            return Some(dynamic);
        }
        if let Some(v) = self.local.get(key) {
            return Some(v.clone());
        }
        if let Some(v) = self.environment.get(key) {
            return Some(v.clone());
        }
        if let Some(v) = self.collection.get(key) {
            return Some(v.clone());
        }
        if let Some(v) = self.globals.get(key) {
            return Some(v.clone());
        }
        if let Some(v) = self.secrets.get(key) {
            return Some(v.clone());
        }
        None
    }

    /// Resolves `{{var}}` placeholders up to `MAX_INTERPOLATION_DEPTH`, preserving unknown variables
    /// unless `strict` is enabled.
    pub fn resolve_str(&self, input: &str) -> Result<String> {
        self.resolve_str_inner(input, false)
    }

    pub fn resolve_str_strict(&self, input: &str) -> Result<String> {
        self.resolve_str_inner(input, true)
    }

    /// Single-pass, non-recursive interpolation for untrusted contexts (e.g. Mock Server path params).
    /// Resolves ONLY `local` variables and safe dynamic variables (`$uuid`, `$timestamp`, etc.);
    /// never reads OS `$env:*` variables, never reads vault `secrets`, and never re-interpolates
    /// substituted values (preventing SSTI).
    pub fn resolve_str_single_pass_no_env(&self, input: &str) -> String {
        if !input.contains("{{") {
            return input.to_string();
        }
        TEMPLATE_RE
            .replace_all(input, |caps: &regex::Captures<'_>| {
                let key = caps.get(1).map(|m| m.as_str().trim()).unwrap_or_default();
                if let Some(dynamic) = resolve_dynamic_safe(key) {
                    return dynamic;
                }
                if let Some(val) = self.local.get(key) {
                    return val.clone();
                }
                caps.get(0).map(|m| m.as_str()).unwrap_or_default().to_string()
            })
            .into_owned()
    }

    fn resolve_str_inner(&self, input: &str, strict: bool) -> Result<String> {
        let mut current = input.to_string();
        for _ in 0..MAX_INTERPOLATION_DEPTH {
            if !current.contains("{{") {
                return Ok(current);
            }
            let mut changed = false;
            let mut missing = Vec::new();
            let next = TEMPLATE_RE
                .replace_all(&current, |caps: &regex::Captures<'_>| {
                    let key = caps.get(1).map(|m| m.as_str().trim()).unwrap_or_default();
                    if let Some(val) = self.lookup(key) {
                        changed = true;
                        val
                    } else {
                        missing.push(key.to_string());
                        caps.get(0).map(|m| m.as_str()).unwrap_or_default().to_string()
                    }
                })
                .into_owned();

            if strict && !missing.is_empty() {
                return Err(KestrelError::Interpolation(format!(
                    "unresolved variables: {}",
                    missing.join(", ")
                )));
            }
            if !changed {
                return Ok(next);
            }
            current = next;
        }

        if TEMPLATE_RE.is_match(&current) {
            return Err(KestrelError::Interpolation(
                "maximum variable interpolation depth exceeded (possible circular reference)"
                    .to_string(),
            ));
        }
        Ok(current)
    }

    /// Resolves all variables inside an HTTP request specification.
    pub fn resolve_http_request(&self, spec: &HttpRequestSpec) -> Result<HttpRequestSpec> {
        let mut out = spec.clone();
        out.url = self.resolve_str(&spec.url)?;
        out.query = self.resolve_kv_list(&spec.query)?;
        out.headers = self.resolve_kv_list(&spec.headers)?;
        out.auth = self.resolve_auth(&spec.auth)?;
        out.body = self.resolve_body(&spec.body)?;
        if let Some(proxy) = &spec.settings.proxy_url {
            out.settings.proxy_url = Some(self.resolve_str(proxy)?);
        }
        Ok(out)
    }

    fn resolve_kv_list(&self, list: &[KeyValue]) -> Result<Vec<KeyValue>> {
        list.iter()
            .map(|kv| {
                Ok(KeyValue {
                    key: self.resolve_str(&kv.key)?,
                    value: self.resolve_str(&kv.value)?,
                    enabled: kv.enabled,
                    description: kv.description.clone(),
                })
            })
            .collect()
    }

    fn resolve_auth(&self, auth: &AuthConfig) -> Result<AuthConfig> {
        Ok(match auth {
            AuthConfig::None => AuthConfig::None,
            AuthConfig::Inherit => AuthConfig::Inherit,
            AuthConfig::Bearer { token, prefix } => AuthConfig::Bearer {
                token: self.resolve_str(token)?,
                prefix: self.resolve_str(prefix)?,
            },
            AuthConfig::Basic { username, password } => AuthConfig::Basic {
                username: self.resolve_str(username)?,
                password: self.resolve_str(password)?,
            },
            AuthConfig::ApiKey {
                key,
                value,
                location,
            } => AuthConfig::ApiKey {
                key: self.resolve_str(key)?,
                value: self.resolve_str(value)?,
                location: location.clone(),
            },
            AuthConfig::OAuth2ClientCredentials {
                token_url,
                client_id,
                client_secret,
                scope,
                audience,
            } => AuthConfig::OAuth2ClientCredentials {
                token_url: self.resolve_str(token_url)?,
                client_id: self.resolve_str(client_id)?,
                client_secret: self.resolve_str(client_secret)?,
                scope: scope.as_deref().map(|s| self.resolve_str(s)).transpose()?,
                audience: audience
                    .as_deref()
                    .map(|s| self.resolve_str(s))
                    .transpose()?,
            },
            AuthConfig::OAuth2AuthCodePkce {
                auth_url,
                token_url,
                client_id,
                client_secret,
                scope,
                access_token,
                refresh_token,
            } => AuthConfig::OAuth2AuthCodePkce {
                auth_url: self.resolve_str(auth_url)?,
                token_url: self.resolve_str(token_url)?,
                client_id: self.resolve_str(client_id)?,
                client_secret: client_secret
                    .as_deref()
                    .map(|s| self.resolve_str(s))
                    .transpose()?,
                scope: scope.as_deref().map(|s| self.resolve_str(s)).transpose()?,
                access_token: access_token
                    .as_deref()
                    .map(|s| self.resolve_str(s))
                    .transpose()?,
                refresh_token: refresh_token
                    .as_deref()
                    .map(|s| self.resolve_str(s))
                    .transpose()?,
            },
        })
    }

    fn resolve_body(&self, body: &RequestBody) -> Result<RequestBody> {
        Ok(match body {
            RequestBody::None => RequestBody::None,
            RequestBody::Json { content } => RequestBody::Json {
                content: self.resolve_str(content)?,
            },
            RequestBody::Raw {
                content,
                content_type,
            } => RequestBody::Raw {
                content: self.resolve_str(content)?,
                content_type: self.resolve_str(content_type)?,
            },
            RequestBody::FormUrlEncoded { fields } => RequestBody::FormUrlEncoded {
                fields: self.resolve_kv_list(fields)?,
            },
            RequestBody::Multipart { fields } => RequestBody::Multipart {
                fields: fields
                    .iter()
                    .map(|f| {
                        Ok(MultipartField {
                            name: self.resolve_str(&f.name)?,
                            value: self.resolve_str(&f.value)?,
                            file_path: f
                                .file_path
                                .as_deref()
                                .map(|p| self.resolve_str(p))
                                .transpose()?,
                            content_type: f.content_type.clone(),
                            enabled: f.enabled,
                        })
                    })
                    .collect::<Result<Vec<_>>>()?,
            },
            RequestBody::GraphQl {
                query,
                variables,
                operation_name,
            } => RequestBody::GraphQl {
                query: self.resolve_str(query)?,
                variables: variables
                    .as_deref()
                    .map(|v| self.resolve_str(v))
                    .transpose()?,
                operation_name: operation_name
                    .as_deref()
                    .map(|v| self.resolve_str(v))
                    .transpose()?,
            },
            RequestBody::Binary { file_path } => RequestBody::Binary {
                file_path: self.resolve_str(file_path)?,
            },
        })
    }

    /// Replaces any non-empty secret values in `text` with `***REDACTED***`.
    pub fn redact(&self, text: &str) -> String {
        let mut out = text.to_string();
        let unique: HashSet<&str> = self
            .secrets
            .values()
            .map(String::as_str)
            .filter(|v| v.len() >= 4)
            .collect();
        for secret in unique {
            out = out.replace(secret, "***REDACTED***");
        }
        out
    }
}

/// Evaluates Postman-compatible dynamic variables and OS environment variables (`$env:VAR`).
pub fn resolve_dynamic(key: &str) -> Option<String> {
    if let Some(env_name) = key.strip_prefix("$env:") {
        return std::env::var(env_name).ok();
    }
    resolve_dynamic_safe(key)
}

/// Evaluates pure synthetic dynamic variables without reading process environment variables.
pub fn resolve_dynamic_safe(key: &str) -> Option<String> {
    let mut rng = rand::thread_rng();
    match key {
        "$uuid" | "$guid" | "$randomUUID" => Some(Uuid::new_v4().to_string()),
        "$timestamp" => Some(Utc::now().timestamp().to_string()),
        "$timestampMs" => Some(Utc::now().timestamp_millis().to_string()),
        "$isoTimestamp" => Some(Utc::now().to_rfc3339()),
        "$randomInt" => Some(rng.gen_range(0..1000).to_string()),
        "$randomBoolean" => Some(rng.gen_bool(0.5).to_string()),
        "$randomEmail" => Some(format!("user_{}@example.test", rng.gen_range(10000..99999))),
        "$randomName" => {
            const NAMES: &[&str] = &[
                "Ada Lovelace",
                "Grace Hopper",
                "Alan Turing",
                "Margaret Hamilton",
                "Linus Torvalds",
                "Barbara Liskov",
            ];
            Some(NAMES[rng.gen_range(0..NAMES.len())].to_string())
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_scope_precedence_and_nested_templates() {
        let mut scope = VariableScope::default();
        scope.globals.insert("host".into(), "global.api".into());
        scope.environment.insert("host".into(), "env.api".into());
        scope
            .environment
            .insert("base_url".into(), "https://{{host}}/v1".into());
        scope.secrets.insert("api_key".into(), "sk_live_secret_999".into());

        let resolved = scope
            .resolve_str("{{base_url}}/users?key={{api_key}}")
            .unwrap();
        assert_eq!(resolved, "https://env.api/v1/users?key=sk_live_secret_999");

        let redacted = scope.redact(&resolved);
        assert_eq!(redacted, "https://env.api/v1/users?key=***REDACTED***");
    }

    #[test]
    fn detects_circular_references() {
        let mut scope = VariableScope::default();
        scope.local.insert("a".into(), "{{b}}".into());
        scope.local.insert("b".into(), "{{a}}".into());

        let err = scope.resolve_str("{{a}}").unwrap_err();
        assert!(matches!(err, KestrelError::Interpolation(_)));
    }

    #[test]
    fn resolves_dynamic_variables() {
        let scope = VariableScope::default();
        let val = scope.resolve_str("id={{$uuid}}&ts={{$timestamp}}").unwrap();
        assert!(!val.contains("{{$uuid}}"));
        assert!(!val.contains("{{$timestamp}}"));
    }
}
