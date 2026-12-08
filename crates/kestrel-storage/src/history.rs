use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use kestrel_core::domain::HistoryEntry;
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::ports::HistoryStore;

/// Append-only local JSONL request history stored under `<workspace>/.kestrel/history.jsonl`.
#[derive(Debug, Clone)]
pub struct JsonlHistoryStore {
    path: PathBuf,
}

impl JsonlHistoryStore {
    pub fn new(workspace_root: impl AsRef<Path>) -> Self {
        Self {
            path: workspace_root
                .as_ref()
                .join(".kestrel")
                .join("history.jsonl"),
        }
    }
}

impl HistoryStore for JsonlHistoryStore {
    fn append(&self, entry: &HistoryEntry) -> Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| KestrelError::Storage(format!("create history dir: {e}")))?;
        }
        let line = serde_json::to_string(entry)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .map_err(|e| KestrelError::Storage(format!("open history file: {e}")))?;
        writeln!(file, "{line}")
            .map_err(|e| KestrelError::Storage(format!("write history line: {e}")))?;
        Ok(())
    }

    fn list(&self, limit: usize) -> Result<Vec<HistoryEntry>> {
        if !self.path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(&self.path)
            .map_err(|e| KestrelError::Storage(format!("read history: {e}")))?;
        let mut entries: Vec<HistoryEntry> = raw
            .lines()
            .filter(|l| !l.trim().is_empty())
            .filter_map(|l| serde_json::from_str::<HistoryEntry>(l).ok())
            .collect();
        entries.reverse();
        if limit > 0 && entries.len() > limit {
            entries.truncate(limit);
        }
        Ok(entries)
    }

    fn clear(&self) -> Result<()> {
        if self.path.exists() {
            fs::remove_file(&self.path)
                .map_err(|e| KestrelError::Storage(format!("clear history: {e}")))?;
        }
        Ok(())
    }
}
