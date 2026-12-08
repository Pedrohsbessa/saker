use serde::{Deserialize, Serialize};
use serde_json::Value;
use similar::{ChangeTag, TextDiff};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiffChangeKind {
    Added,
    Removed,
    Changed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JsonDiffEntry {
    pub path: String,
    pub kind: DiffChangeKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub right: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TextDiffLine {
    pub tag: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffReport {
    pub identical: bool,
    pub is_json: bool,
    pub json_changes: Vec<JsonDiffEntry>,
    pub text_lines: Vec<TextDiffLine>,
}

/// Computes both structural JSON diff (when both payloads are valid JSON) and line-by-line text diff.
pub fn diff_payloads(left: &str, right: &str) -> DiffReport {
    let mut json_changes = Vec::new();
    let is_json = match (
        serde_json::from_str::<Value>(left),
        serde_json::from_str::<Value>(right),
    ) {
        (Ok(l), Ok(r)) => {
            diff_json_values(&l, &r, "$", &mut json_changes);
            true
        }
        _ => false,
    };

    let left_pretty = prettify_if_json(left);
    let right_pretty = prettify_if_json(right);
    let diff = TextDiff::from_lines(&left_pretty, &right_pretty);

    let mut text_lines = Vec::new();
    let mut text_has_changes = false;
    for change in diff.iter_all_changes() {
        let tag = match change.tag() {
            ChangeTag::Delete => {
                text_has_changes = true;
                "removed"
            }
            ChangeTag::Insert => {
                text_has_changes = true;
                "added"
            }
            ChangeTag::Equal => "equal",
        };
        text_lines.push(TextDiffLine {
            tag: tag.to_string(),
            content: change.to_string().trim_end_matches('\n').to_string(),
        });
    }

    let identical = if is_json {
        json_changes.is_empty()
    } else {
        !text_has_changes
    };

    DiffReport {
        identical,
        is_json,
        json_changes,
        text_lines,
    }
}

fn prettify_if_json(input: &str) -> String {
    serde_json::from_str::<Value>(input)
        .and_then(|v| serde_json::to_string_pretty(&v))
        .unwrap_or_else(|_| input.to_string())
}

fn diff_json_values(left: &Value, right: &Value, path: &str, out: &mut Vec<JsonDiffEntry>) {
    if left == right {
        return;
    }

    match (left, right) {
        (Value::Object(lmap), Value::Object(rmap)) => {
            for (k, lv) in lmap {
                let child_path = format!("{path}.{k}");
                match rmap.get(k) {
                    Some(rv) => diff_json_values(lv, rv, &child_path, out),
                    None => out.push(JsonDiffEntry {
                        path: child_path,
                        kind: DiffChangeKind::Removed,
                        left: Some(lv.to_string()),
                        right: None,
                    }),
                }
            }
            for (k, rv) in rmap {
                if !lmap.contains_key(k) {
                    out.push(JsonDiffEntry {
                        path: format!("{path}.{k}"),
                        kind: DiffChangeKind::Added,
                        left: None,
                        right: Some(rv.to_string()),
                    });
                }
            }
        }
        (Value::Array(larr), Value::Array(rarr)) => {
            let max_len = larr.len().max(rarr.len());
            for i in 0..max_len {
                let child_path = format!("{path}[{i}]");
                match (larr.get(i), rarr.get(i)) {
                    (Some(lv), Some(rv)) => diff_json_values(lv, rv, &child_path, out),
                    (Some(lv), None) => out.push(JsonDiffEntry {
                        path: child_path,
                        kind: DiffChangeKind::Removed,
                        left: Some(lv.to_string()),
                        right: None,
                    }),
                    (None, Some(rv)) => out.push(JsonDiffEntry {
                        path: child_path,
                        kind: DiffChangeKind::Added,
                        left: None,
                        right: Some(rv.to_string()),
                    }),
                    (None, None) => {}
                }
            }
        }
        _ => out.push(JsonDiffEntry {
            path: path.to_string(),
            kind: DiffChangeKind::Changed,
            left: Some(left.to_string()),
            right: Some(right.to_string()),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_structural_json_changes() {
        let a = r#"{"status":"ok","count":1,"old":true}"#;
        let b = r#"{"status":"ok","count":2,"added":"yes"}"#;
        let report = diff_payloads(a, b);
        assert!(report.is_json);
        assert!(!report.identical);
        assert_eq!(report.json_changes.len(), 3);
    }
}
