use async_trait::async_trait;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use tempfile::NamedTempFile;
use walkdir::WalkDir;

use kestrel_core::domain::{
    Collection, Environment, SavedRequest, Variable, Workspace, WorkspaceManifest,
};
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::ports::WorkspaceRepository;

/// Git-friendly filesystem repository.
///
/// Layout:
/// ```text
/// <workspace>/
///   kestrel.toml
///   environments/<name>.toml
///   collections/<slug>/
///     collection.toml
///     <order>-<slug>.toml
/// ```
#[derive(Debug, Clone)]
pub struct FsWorkspaceRepository {
    root: PathBuf,
}

impl FsWorkspaceRepository {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Initializes a brand-new Git-friendly Kestrel workspace directory with `.gitignore` protection.
    pub fn init_workspace(root: impl AsRef<Path>, name: &str) -> Result<Self> {
        let root = root.as_ref();
        fs::create_dir_all(root.join("collections"))
            .map_err(|e| KestrelError::Storage(format!("failed creating collections dir: {e}")))?;
        fs::create_dir_all(root.join("environments"))
            .map_err(|e| KestrelError::Storage(format!("failed creating environments dir: {e}")))?;
        fs::create_dir_all(root.join("mocks"))
            .map_err(|e| KestrelError::Storage(format!("failed creating mocks dir: {e}")))?;

        let manifest = WorkspaceManifest {
            version: 1,
            name: name.to_string(),
            description: Some("Local-first Kestrel API workspace".to_string()),
            active_environment: Some("local".to_string()),
            globals: Vec::new(),
        };
        let manifest_toml = toml::to_string_pretty(&manifest)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(&root.join("kestrel.toml"), manifest_toml.as_bytes())?;

        // Ensure secrets and history are never accidentally committed to Git.
        let gitignore_path = root.join(".gitignore");
        if !gitignore_path.exists() {
            atomic_write(
                &gitignore_path,
                b"# Kestrel local secrets and runtime state (DO NOT COMMIT)\n.kestrel.vault\n.kestrel/\n.env\n.env.local\n",
            )?;
        }

        let local_env = Environment {
            version: 1,
            name: "local".to_string(),
            color: Some("#10B981".to_string()),
            variables: vec![Variable::new("base_url", "http://127.0.0.1:4010")],
        };
        let env_toml = toml::to_string_pretty(&local_env)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(
            &root.join("environments").join("local.toml"),
            env_toml.as_bytes(),
        )?;

        Ok(Self::new(root.to_path_buf()))
    }

    fn load_manifest(&self) -> Result<WorkspaceManifest> {
        let path = self.root.join("kestrel.toml");
        if !path.exists() {
            return Ok(WorkspaceManifest::default());
        }
        let raw = fs::read_to_string(&path)
            .map_err(|e| KestrelError::Storage(format!("failed reading kestrel.toml: {e}")))?;
        toml::from_str(&raw)
            .map_err(|e| KestrelError::Serialization(format!("invalid kestrel.toml: {e}")))
    }

    fn save_manifest(&self, manifest: &WorkspaceManifest) -> Result<()> {
        let raw = toml::to_string_pretty(manifest)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(&self.root.join("kestrel.toml"), raw.as_bytes())
    }

    fn load_environments(&self) -> Result<Vec<Environment>> {
        let dir = self.root.join("environments");
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut envs = Vec::new();
        for entry in fs::read_dir(&dir)
            .map_err(|e| KestrelError::Storage(format!("failed reading environments dir: {e}")))?
        {
            let entry = entry.map_err(|e| KestrelError::Storage(e.to_string()))?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("toml") {
                let raw = fs::read_to_string(&path)
                    .map_err(|e| KestrelError::Storage(format!("read {}: {e}", path.display())))?;
                let env: Environment = toml::from_str(&raw).map_err(|e| {
                    KestrelError::Serialization(format!("parse {}: {e}", path.display()))
                })?;
                envs.push(env);
            }
        }
        envs.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(envs)
    }

    fn load_collections(&self) -> Result<Vec<Collection>> {
        let dir = self.root.join("collections");
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut collections = Vec::new();
        for entry in fs::read_dir(&dir)
            .map_err(|e| KestrelError::Storage(format!("failed reading collections dir: {e}")))?
        {
            let entry = entry.map_err(|e| KestrelError::Storage(e.to_string()))?;
            let col_dir = entry.path();
            if !col_dir.is_dir() {
                continue;
            }
            let slug = col_dir
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("collection")
                .to_string();
            let meta_path = col_dir.join("collection.toml");
            let mut collection = if meta_path.exists() {
                let raw = fs::read_to_string(&meta_path)
                    .map_err(|e| KestrelError::Storage(e.to_string()))?;
                toml::from_str::<Collection>(&raw).map_err(|e| {
                    KestrelError::Serialization(format!("parse {}: {e}", meta_path.display()))
                })?
            } else {
                Collection {
                    version: 1,
                    id: slug.clone(),
                    name: slug.clone(),
                    description: None,
                    auth: Default::default(),
                    variables: Vec::new(),
                    scripts: Default::default(),
                    requests: Vec::new(),
                    slug: slug.clone(),
                }
            };
            collection.slug = slug;
            collection.requests = load_requests_in_dir(&col_dir)?;
            collections.push(collection);
        }
        collections.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(collections)
    }
}

fn load_requests_in_dir(col_dir: &Path) -> Result<Vec<SavedRequest>> {
    let mut requests = Vec::new();
    for entry in WalkDir::new(col_dir)
        .min_depth(1)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if path.file_name().and_then(|s| s.to_str()) == Some("collection.toml") {
            continue;
        }
        if path.extension().and_then(|s| s.to_str()) != Some("toml") {
            continue;
        }
        let raw = fs::read_to_string(path)
            .map_err(|e| KestrelError::Storage(format!("read {}: {e}", path.display())))?;
        let mut req: SavedRequest = toml::from_str(&raw)
            .map_err(|e| KestrelError::Serialization(format!("parse {}: {e}", path.display())))?;
        let rel = path
            .strip_prefix(col_dir)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");
        if req.folder_path.is_none() {
            if let Some(parent) = path.parent().and_then(|p| p.strip_prefix(col_dir).ok()) {
                let p_str = parent.to_string_lossy().replace('\\', "/");
                if !p_str.is_empty() {
                    req.folder_path = Some(p_str);
                }
            }
        }
        req.file_path = Some(rel);
        requests.push(req);
    }
    requests.sort_by(|a, b| {
        a.sort_order
            .cmp(&b.sort_order)
            .then_with(|| a.file_path.cmp(&b.file_path))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(requests)
}

#[async_trait]
impl WorkspaceRepository for FsWorkspaceRepository {
    async fn load_workspace(&self) -> Result<Workspace> {
        let manifest = self.load_manifest()?;
        let collections = self.load_collections()?;
        let environments = self.load_environments()?;
        Ok(Workspace {
            root_path: self.root.to_string_lossy().to_string(),
            manifest,
            collections,
            environments,
        })
    }

    async fn save_collection(&self, collection: &Collection) -> Result<()> {
        let slug = if collection.slug.trim().is_empty() {
            slugify(&collection.name)
        } else {
            slugify(&collection.slug)
        };
        let col_dir = safe_join(&self.root.join("collections"), Path::new(&slug))?;
        fs::create_dir_all(&col_dir)
            .map_err(|e| KestrelError::Storage(format!("create collection dir: {e}")))?;

        let mut meta = collection.clone();
        meta.slug = slug.clone();
        // Requests are stored as individual files for clean Git diffs.
        meta.requests.clear();
        let meta_toml =
            toml::to_string_pretty(&meta).map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(&col_dir.join("collection.toml"), meta_toml.as_bytes())?;

        for req in &collection.requests {
            self.save_request(&slug, req).await?;
        }
        Ok(())
    }

    async fn save_request(&self, collection_slug: &str, request: &SavedRequest) -> Result<String> {
        let safe_col = slugify(collection_slug);
        let col_dir = safe_join(&self.root.join("collections"), Path::new(&safe_col))?;
        fs::create_dir_all(&col_dir)
            .map_err(|e| KestrelError::Storage(format!("create collection dir: {e}")))?;

        let mut target_dir = col_dir.clone();
        if let Some(folder) = &request.folder_path {
            if !folder.trim().is_empty() {
                target_dir = safe_join(&col_dir, Path::new(folder))?;
                fs::create_dir_all(&target_dir)
                    .map_err(|e| KestrelError::Storage(format!("create folder dir: {e}")))?;
            }
        }

        // Remove older file with the same request ID if renamed.
        if let Ok(Some(old_path)) = find_request_file_by_id(&col_dir, &request.id) {
            let _ = fs::remove_file(old_path);
        }

        let filename = format!("{:02}-{}.toml", request.sort_order.max(0), slugify(&request.name));
        let dest = safe_join(&target_dir, Path::new(&filename))?;
        let toml_str = toml::to_string_pretty(request)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(&dest, toml_str.as_bytes())?;

        Ok(dest
            .strip_prefix(&self.root)
            .unwrap_or(&dest)
            .to_string_lossy()
            .replace('\\', "/"))
    }

    async fn delete_request(&self, collection_slug: &str, request_id: &str) -> Result<()> {
        let safe_col = slugify(collection_slug);
        let col_dir = safe_join(&self.root.join("collections"), Path::new(&safe_col))?;
        if !col_dir.exists() {
            return Err(KestrelError::NotFound(format!(
                "collection '{collection_slug}' not found"
            )));
        }
        if let Some(path) = find_request_file_by_id(&col_dir, request_id)? {
            fs::remove_file(&path)
                .map_err(|e| KestrelError::Storage(format!("delete {}: {e}", path.display())))?;
            Ok(())
        } else {
            Err(KestrelError::NotFound(format!(
                "request '{request_id}' not found"
            )))
        }
    }

    async fn save_environment(&self, env: &Environment) -> Result<()> {
        let env_dir = self.root.join("environments");
        fs::create_dir_all(&env_dir)
            .map_err(|e| KestrelError::Storage(format!("create environments dir: {e}")))?;

        // Security invariant: strip values of secret variables so secrets NEVER touch Git-tracked TOML files.
        let mut sanitized = env.clone();
        for var in &mut sanitized.variables {
            if var.secret {
                var.value.clear();
            }
        }

        let filename = format!("{}.toml", slugify(&env.name));
        let dest = safe_join(&env_dir, Path::new(&filename))?;
        let raw = toml::to_string_pretty(&sanitized)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(&dest, raw.as_bytes())
    }

    async fn set_active_environment(&self, env_name: Option<String>) -> Result<()> {
        let mut manifest = self.load_manifest()?;
        manifest.active_environment = env_name;
        self.save_manifest(&manifest)
    }
}

fn find_request_file_by_id(col_dir: &Path, request_id: &str) -> Result<Option<PathBuf>> {
    for entry in WalkDir::new(col_dir)
        .min_depth(1)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let path = entry.path();
        if !path.is_file() || path.extension().and_then(|s| s.to_str()) != Some("toml") {
            continue;
        }
        if path.file_name().and_then(|s| s.to_str()) == Some("collection.toml") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(path) {
            if let Ok(req) = toml::from_str::<SavedRequest>(&raw) {
                if req.id == request_id {
                    return Ok(Some(path.to_path_buf()));
                }
            }
        }
    }
    Ok(None)
}

/// Joins `rel` onto `base` while rejecting any path traversal (`..`, absolute paths, NUL bytes).
pub fn safe_join(base: &Path, rel: &Path) -> Result<PathBuf> {
    if rel.is_absolute() {
        return Err(KestrelError::PathTraversal(rel.display().to_string()));
    }
    let mut result = base.to_path_buf();
    for comp in rel.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if s.contains('\0') {
                    return Err(KestrelError::PathTraversal("null byte in path".into()));
                }
                result.push(seg);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(KestrelError::PathTraversal(rel.display().to_string()));
            }
        }
    }
    Ok(result)
}

/// Converts an arbitrary name into a clean, deterministic Git-friendly slug.
pub fn slugify(input: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in input.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let trimmed = slug.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed
    }
}

/// Writes bytes atomically via temporary file + rename in the destination directory.
pub fn atomic_write(path: &Path, contents: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| KestrelError::Storage("missing parent directory".into()))?;
    fs::create_dir_all(parent)
        .map_err(|e| KestrelError::Storage(format!("create dir {}: {e}", parent.display())))?;
    let mut tmp = NamedTempFile::new_in(parent)
        .map_err(|e| KestrelError::Storage(format!("temp file error: {e}")))?;
    tmp.write_all(contents)
        .map_err(|e| KestrelError::Storage(format!("write temp file: {e}")))?;
    tmp.flush()
        .map_err(|e| KestrelError::Storage(format!("flush temp file: {e}")))?;
    tmp.persist(path)
        .map_err(|e| KestrelError::Storage(format!("atomic rename to {}: {e}", path.display())))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use kestrel_core::domain::{HttpMethod, HttpRequestSpec};

    #[test]
    fn rejects_path_traversal() {
        let base = Path::new("/tmp/workspace");
        assert!(safe_join(base, Path::new("../etc/passwd")).is_err());
        assert!(safe_join(base, Path::new("/etc/passwd")).is_err());
        assert!(safe_join(base, Path::new("petstore/01-health.toml")).is_ok());
    }

    #[tokio::test]
    async fn roundtrips_workspace_and_strips_secret_values_from_git_files() {
        let dir = tempfile::tempdir().unwrap();
        let repo = FsWorkspaceRepository::init_workspace(dir.path(), "Test API").unwrap();

        let mut env = Environment::new("staging");
        env.variables.push(Variable::new("base_url", "https://staging.example.com"));
        env.variables.push(Variable {
            key: "api_secret".into(),
            value: "SUPER_SENSITIVE_TOKEN".into(),
            enabled: true,
            secret: true,
            description: None,
        });
        repo.save_environment(&env).await.unwrap();

        let raw_toml = fs::read_to_string(dir.path().join("environments/staging.toml")).unwrap();
        assert!(!raw_toml.contains("SUPER_SENSITIVE_TOKEN"));

        let req = SavedRequest::new_http(
            "List Users",
            HttpRequestSpec {
                method: HttpMethod::Get,
                url: "{{base_url}}/users".into(),
                ..Default::default()
            },
        );
        repo.save_request("core", &req).await.unwrap();

        let loaded = repo.load_workspace().await.unwrap();
        assert_eq!(loaded.manifest.name, "Test API");
        assert_eq!(loaded.collections.len(), 1);
        assert_eq!(loaded.collections[0].requests.len(), 1);
        assert_eq!(loaded.collections[0].requests[0].name, "List Users");
    }
}
