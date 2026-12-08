use async_trait::async_trait;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use tempfile::NamedTempFile;
use walkdir::WalkDir;

use kestrel_core::domain::{
    AuthConfig, Collection, Environment, SavedRequest, Variable, Workspace, WorkspaceManifest,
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
///     <folder>/<subfolder>/
///       .gitkeep
///       <order>-<slug>.toml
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
        reject_symlink(&path)?;
        let raw = fs::read_to_string(&path)
            .map_err(|e| KestrelError::Storage(format!("failed reading kestrel.toml: {e}")))?;
        toml::from_str(&raw)
            .map_err(|e| KestrelError::Serialization(format!("invalid kestrel.toml: {e}")))
    }

    fn save_manifest(&self, manifest: &WorkspaceManifest) -> Result<()> {
        let mut sanitized = manifest.clone();
        strip_secret_values(&mut sanitized.globals);
        let raw = toml::to_string_pretty(&sanitized)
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
            if is_symlink(&path) {
                continue;
            }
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
            if is_symlink(&col_dir) || !col_dir.is_dir() {
                continue;
            }
            let slug = col_dir
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("collection")
                .to_string();
            if slug.starts_with('.') {
                continue;
            }
            let meta_path = col_dir.join("collection.toml");
            let mut collection = if meta_path.exists() && !is_symlink(&meta_path) {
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
                    folders: Vec::new(),
                    slug: slug.clone(),
                }
            };
            collection.slug = slug;
            collection.folders = load_folders_in_dir(&col_dir)?;
            collection.requests = load_requests_in_dir(&col_dir)?;
            collections.push(collection);
        }
        collections.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(collections)
    }
}

fn load_folders_in_dir(col_dir: &Path) -> Result<Vec<String>> {
    let mut folders = Vec::new();
    for entry in WalkDir::new(col_dir)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if entry.path_is_symlink() || !entry.file_type().is_dir() {
            continue;
        }
        let path = entry.path();
        if path
            .file_name()
            .and_then(|s| s.to_str())
            .map(|n| n.starts_with('.'))
            .unwrap_or(false)
        {
            continue;
        }
        if let Ok(rel) = path.strip_prefix(col_dir) {
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if !rel_str.is_empty() && !rel_str.split('/').any(|seg| seg.starts_with('.')) {
                folders.push(rel_str);
            }
        }
    }
    folders.sort();
    folders.dedup();
    Ok(folders)
}

fn load_requests_in_dir(col_dir: &Path) -> Result<Vec<SavedRequest>> {
    let mut requests = Vec::new();
    for entry in WalkDir::new(col_dir)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if entry.path_is_symlink() || !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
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
        // Always derive folder_path from actual parent directory on disk for truth consistency.
        if let Some(parent) = path.parent().and_then(|p| p.strip_prefix(col_dir).ok()) {
            let p_str = parent.to_string_lossy().replace('\\', "/");
            req.folder_path = if p_str.is_empty() { None } else { Some(p_str) };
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
        // Security invariant: strip values of secret variables so secrets NEVER touch Git-tracked TOML files.
        strip_secret_values(&mut meta.variables);
        // Requests and folders are materialized on disk for clean Git diffs.
        meta.requests.clear();
        meta.folders.clear();
        let meta_toml =
            toml::to_string_pretty(&meta).map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(&col_dir.join("collection.toml"), meta_toml.as_bytes())?;

        for folder in &collection.folders {
            if let Ok(clean) = sanitize_folder_path(folder) {
                let folder_dir = safe_join(&col_dir, Path::new(&clean))?;
                fs::create_dir_all(&folder_dir)
                    .map_err(|e| KestrelError::Storage(format!("create folder dir: {e}")))?;
                ensure_gitkeep(&folder_dir)?;
            }
        }

        for req in &collection.requests {
            self.save_request(&slug, req).await?;
        }
        Ok(())
    }

    async fn delete_collection(&self, collection_slug: &str) -> Result<()> {
        let safe_col = slugify(collection_slug);
        if safe_col == "untitled" && collection_slug.trim().is_empty() {
            return Err(KestrelError::Validation(
                "collection slug cannot be empty".into(),
            ));
        }
        let col_dir = safe_join(&self.root.join("collections"), Path::new(&safe_col))?;
        if !col_dir.exists() {
            return Err(KestrelError::NotFound(format!(
                "collection '{collection_slug}' not found"
            )));
        }
        fs::remove_dir_all(&col_dir)
            .map_err(|e| KestrelError::Storage(format!("delete collection '{safe_col}': {e}")))?;
        Ok(())
    }

    async fn create_folder(&self, collection_slug: &str, folder_path: &str) -> Result<()> {
        let safe_col = slugify(collection_slug);
        let col_dir = safe_join(&self.root.join("collections"), Path::new(&safe_col))?;
        fs::create_dir_all(&col_dir)
            .map_err(|e| KestrelError::Storage(format!("create collection dir: {e}")))?;

        let clean_folder = sanitize_folder_path(folder_path)?;
        let target_dir = safe_join(&col_dir, Path::new(&clean_folder))?;
        fs::create_dir_all(&target_dir)
            .map_err(|e| KestrelError::Storage(format!("create folder '{clean_folder}': {e}")))?;
        ensure_gitkeep(&target_dir)?;
        Ok(())
    }

    async fn rename_folder(
        &self,
        collection_slug: &str,
        old_folder_path: &str,
        new_folder_path: &str,
    ) -> Result<()> {
        let safe_col = slugify(collection_slug);
        let col_dir = safe_join(&self.root.join("collections"), Path::new(&safe_col))?;
        let clean_old = sanitize_folder_path(old_folder_path)?;
        let clean_new = sanitize_folder_path(new_folder_path)?;

        if clean_old == clean_new {
            return Ok(());
        }
        if clean_new.starts_with(&format!("{clean_old}/")) {
            return Err(KestrelError::Validation(
                "cannot move a folder inside itself".into(),
            ));
        }

        let old_dir = safe_join(&col_dir, Path::new(&clean_old))?;
        if !old_dir.is_dir() {
            return Err(KestrelError::NotFound(format!(
                "folder '{clean_old}' not found in collection '{safe_col}'"
            )));
        }
        let new_dir = safe_join(&col_dir, Path::new(&clean_new))?;
        if new_dir.exists() {
            return Err(KestrelError::Validation(format!(
                "folder '{clean_new}' already exists"
            )));
        }
        if let Some(parent) = new_dir.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| KestrelError::Storage(format!("create parent dir: {e}")))?;
        }
        fs::rename(&old_dir, &new_dir)
            .map_err(|e| KestrelError::Storage(format!("rename folder: {e}")))?;

        // Update persisted `folder_path` metadata inside moved request `.toml` files.
        for entry in WalkDir::new(&new_dir)
            .min_depth(1)
            .follow_links(false)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if entry.path_is_symlink() || !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("toml") {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(path) {
                if let Ok(mut req) = toml::from_str::<SavedRequest>(&raw) {
                    if let Some(parent) = path.parent().and_then(|p| p.strip_prefix(&col_dir).ok())
                    {
                        let p_str = parent.to_string_lossy().replace('\\', "/");
                        req.folder_path = if p_str.is_empty() { None } else { Some(p_str) };
                        if let Ok(updated) = toml::to_string_pretty(&req) {
                            let _ = atomic_write(path, updated.as_bytes());
                        }
                    }
                }
            }
        }
        Ok(())
    }

    async fn delete_folder(&self, collection_slug: &str, folder_path: &str) -> Result<()> {
        let safe_col = slugify(collection_slug);
        let col_dir = safe_join(&self.root.join("collections"), Path::new(&safe_col))?;
        let clean = sanitize_folder_path(folder_path)?;
        let target_dir = safe_join(&col_dir, Path::new(&clean))?;
        if !target_dir.exists() {
            return Err(KestrelError::NotFound(format!(
                "folder '{clean}' not found in collection '{safe_col}'"
            )));
        }
        fs::remove_dir_all(&target_dir)
            .map_err(|e| KestrelError::Storage(format!("delete folder '{clean}': {e}")))?;
        Ok(())
    }

    async fn save_request(&self, collection_slug: &str, request: &SavedRequest) -> Result<String> {
        let safe_col = slugify(collection_slug);
        let col_dir = safe_join(&self.root.join("collections"), Path::new(&safe_col))?;
        fs::create_dir_all(&col_dir)
            .map_err(|e| KestrelError::Storage(format!("create collection dir: {e}")))?;

        let mut sanitized = request.clone();
        // Security invariant: never persist ephemeral live OAuth2 access/refresh tokens into Git-tracked .toml.
        if let Some(http) = &mut sanitized.http {
            if let AuthConfig::OAuth2AuthCodePkce {
                access_token,
                refresh_token,
                ..
            } = &mut http.auth
            {
                *access_token = None;
                *refresh_token = None;
            }
        }

        let mut target_dir = col_dir.clone();
        if let Some(folder) = &sanitized.folder_path {
            if !folder.trim().is_empty() {
                let clean_folder = sanitize_folder_path(folder)?;
                sanitized.folder_path = Some(clean_folder.clone());
                target_dir = safe_join(&col_dir, Path::new(&clean_folder))?;
                fs::create_dir_all(&target_dir)
                    .map_err(|e| KestrelError::Storage(format!("create folder dir: {e}")))?;
            } else {
                sanitized.folder_path = None;
            }
        }

        // Remove older file with the same request ID if renamed or moved within this collection.
        if let Ok(Some(old_path)) = find_request_file_by_id(&col_dir, &sanitized.id) {
            let _ = fs::remove_file(old_path);
        }

        let base_filename = format!(
            "{:02}-{}.toml",
            sanitized.sort_order.max(0),
            slugify(&sanitized.name)
        );
        let mut dest = safe_join(&target_dir, Path::new(&base_filename))?;

        // Prevent silently overwriting a different request that happens to share the same name & sort_order.
        if dest.exists() {
            let collides_with_other = fs::read_to_string(&dest)
                .ok()
                .and_then(|raw| toml::from_str::<SavedRequest>(&raw).ok())
                .map(|existing| existing.id != sanitized.id)
                .unwrap_or(true);
            if collides_with_other {
                let short_id: String = sanitized
                    .id
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric())
                    .take(8)
                    .collect();
                let suffix = if short_id.is_empty() {
                    "dup".to_string()
                } else {
                    short_id.to_ascii_lowercase()
                };
                let unique_filename = format!(
                    "{:02}-{}-{}.toml",
                    sanitized.sort_order.max(0),
                    slugify(&sanitized.name),
                    suffix
                );
                dest = safe_join(&target_dir, Path::new(&unique_filename))?;
            }
        }

        let toml_str = toml::to_string_pretty(&sanitized)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(&dest, toml_str.as_bytes())?;

        Ok(dest
            .strip_prefix(&self.root)
            .unwrap_or(&dest)
            .to_string_lossy()
            .replace('\\', "/"))
    }

    async fn move_request(
        &self,
        from_collection: &str,
        request_id: &str,
        to_collection: &str,
        to_folder: Option<String>,
    ) -> Result<String> {
        let safe_from = slugify(from_collection);
        let safe_to = slugify(to_collection);
        let from_dir = safe_join(&self.root.join("collections"), Path::new(&safe_from))?;
        let old_path = find_request_file_by_id(&from_dir, request_id)?.ok_or_else(|| {
            KestrelError::NotFound(format!(
                "request '{request_id}' not found in collection '{from_collection}'"
            ))
        })?;

        let raw = fs::read_to_string(&old_path)
            .map_err(|e| KestrelError::Storage(format!("read {}: {e}", old_path.display())))?;
        let mut req: SavedRequest = toml::from_str(&raw)
            .map_err(|e| KestrelError::Serialization(format!("parse {}: {e}", old_path.display())))?;

        req.folder_path = match to_folder {
            Some(ref f) if !f.trim().is_empty() => Some(sanitize_folder_path(f)?),
            _ => None,
        };

        let new_rel = self.save_request(&safe_to, &req).await?;
        if safe_from != safe_to {
            let _ = fs::remove_file(&old_path);
        }
        Ok(new_rel)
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
        strip_secret_values(&mut sanitized.variables);

        let filename = format!("{}.toml", slugify(&env.name));
        let dest = safe_join(&env_dir, Path::new(&filename))?;
        let raw = toml::to_string_pretty(&sanitized)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write(&dest, raw.as_bytes())
    }

    async fn delete_environment(&self, env_name: &str) -> Result<()> {
        let env_dir = self.root.join("environments");
        let filename = format!("{}.toml", slugify(env_name));
        let dest = safe_join(&env_dir, Path::new(&filename))?;
        if !dest.exists() {
            return Err(KestrelError::NotFound(format!(
                "environment '{env_name}' not found"
            )));
        }
        fs::remove_file(&dest)
            .map_err(|e| KestrelError::Storage(format!("delete environment '{env_name}': {e}")))?;

        // Clear active_environment if it pointed to the deleted environment.
        let mut manifest = self.load_manifest()?;
        if manifest.active_environment.as_deref() == Some(env_name) {
            manifest.active_environment = None;
            self.save_manifest(&manifest)?;
        }
        Ok(())
    }

    async fn set_active_environment(&self, env_name: Option<String>) -> Result<()> {
        let mut manifest = self.load_manifest()?;
        manifest.active_environment = env_name;
        self.save_manifest(&manifest)
    }
}

fn strip_secret_values(vars: &mut [Variable]) {
    for var in vars {
        if var.secret {
            var.value.clear();
        }
    }
}

fn ensure_gitkeep(dir: &Path) -> Result<()> {
    let keep = dir.join(".gitkeep");
    if !keep.exists() {
        atomic_write(&keep, b"")?;
    }
    Ok(())
}

/// Validates and normalizes a relative folder path (e.g. `"proj1 / Auth & Login"` -> `"proj1/auth-login"`).
/// Rejects traversal (`..`), hidden dot segments, NUL bytes, or empty paths.
pub fn sanitize_folder_path(raw: &str) -> Result<String> {
    let normalized = raw.replace('\\', "/");
    let mut clean_segments = Vec::new();
    for seg in normalized.split('/') {
        let trimmed = seg.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed == "." || trimmed == ".." || trimmed.starts_with('.') || trimmed.contains('\0') {
            return Err(KestrelError::PathTraversal(raw.to_string()));
        }
        let slug = slugify(trimmed);
        if slug.is_empty() {
            return Err(KestrelError::Validation(format!(
                "invalid folder segment '{trimmed}'"
            )));
        }
        clean_segments.push(slug);
    }
    if clean_segments.is_empty() {
        return Err(KestrelError::Validation(
            "folder path cannot be empty".into(),
        ));
    }
    Ok(clean_segments.join("/"))
}

fn find_request_file_by_id(col_dir: &Path, request_id: &str) -> Result<Option<PathBuf>> {
    if !col_dir.exists() {
        return Ok(None);
    }
    for entry in WalkDir::new(col_dir)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if entry.path_is_symlink() || !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("toml") {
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

fn is_symlink(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

fn reject_symlink(path: &Path) -> Result<()> {
    if is_symlink(path) {
        return Err(KestrelError::PathTraversal(format!(
            "symlink not permitted: {}",
            path.display()
        )));
    }
    Ok(())
}

/// Joins `rel` onto `base` while rejecting path traversal (`..`, absolute paths, NUL bytes)
/// AND rejecting any symlink component along the path.
pub fn safe_join(base: &Path, rel: &Path) -> Result<PathBuf> {
    if rel.is_absolute() {
        return Err(KestrelError::PathTraversal(rel.display().to_string()));
    }
    reject_symlink(base)?;
    let mut result = base.to_path_buf();
    for comp in rel.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if s.contains('\0') {
                    return Err(KestrelError::PathTraversal("null byte in path".into()));
                }
                result.push(seg);
                reject_symlink(&result)?;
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
    atomic_write_with_mode(path, contents, None)
}

/// Writes bytes atomically with restricted `0o600` Unix permissions set BEFORE writing secret data.
pub fn atomic_write_restricted(path: &Path, contents: &[u8]) -> Result<()> {
    atomic_write_with_mode(path, contents, Some(0o600))
}

fn atomic_write_with_mode(path: &Path, contents: &[u8], unix_mode: Option<u32>) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| KestrelError::Storage("missing parent directory".into()))?;
    fs::create_dir_all(parent)
        .map_err(|e| KestrelError::Storage(format!("create dir {}: {e}", parent.display())))?;
    let mut tmp = NamedTempFile::new_in(parent)
        .map_err(|e| KestrelError::Storage(format!("temp file error: {e}")))?;

    #[cfg(unix)]
    if let Some(mode) = unix_mode {
        use std::os::unix::fs::PermissionsExt;
        tmp.as_file()
            .set_permissions(fs::Permissions::from_mode(mode))
            .map_err(|e| KestrelError::Storage(format!("set temp file permissions: {e}")))?;
    }
    #[cfg(not(unix))]
    let _ = unix_mode;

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
    fn rejects_path_traversal_and_bad_folder_paths() {
        let base = Path::new("/tmp/workspace");
        assert!(safe_join(base, Path::new("../etc/passwd")).is_err());
        assert!(safe_join(base, Path::new("/etc/passwd")).is_err());
        assert!(safe_join(base, Path::new("petstore/01-health.toml")).is_ok());

        assert_eq!(sanitize_folder_path("Proj 1 / Auth & Login").unwrap(), "proj-1/auth-login");
        assert!(sanitize_folder_path("../escape").is_err());
        assert!(sanitize_folder_path(".hidden").is_err());
        assert!(sanitize_folder_path("   ").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn safe_join_rejects_symlink_escape() {
        let outer = tempfile::tempdir().unwrap();
        let workspace = tempfile::tempdir().unwrap();
        let link = workspace.path().join("evil-link");
        std::os::unix::fs::symlink(outer.path(), &link).unwrap();

        let err = safe_join(workspace.path(), Path::new("evil-link/secret.toml")).unwrap_err();
        assert!(matches!(err, KestrelError::PathTraversal(_)));
    }

    #[tokio::test]
    async fn roundtrips_workspace_strips_all_secrets_and_avoids_filename_collisions() {
        let dir = tempfile::tempdir().unwrap();
        let repo = FsWorkspaceRepository::init_workspace(dir.path(), "Test API").unwrap();

        let mut env = Environment::new("staging");
        env.variables
            .push(Variable::new("base_url", "https://staging.example.com"));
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

        // Collection-level secret must also be stripped
        let col = Collection {
            version: 1,
            id: "col-sec".into(),
            name: "Core API".into(),
            description: None,
            auth: AuthConfig::None,
            variables: vec![Variable {
                key: "col_secret".into(),
                value: "COLLECTION_SECRET_XYZ".into(),
                enabled: true,
                secret: true,
                description: None,
            }],
            scripts: Default::default(),
            requests: Vec::new(),
            folders: vec!["auth".into()],
            slug: "core".into(),
        };
        repo.save_collection(&col).await.unwrap();
        let col_toml =
            fs::read_to_string(dir.path().join("collections/core/collection.toml")).unwrap();
        assert!(!col_toml.contains("COLLECTION_SECRET_XYZ"));

        // Two requests with identical name & sort_order must NOT overwrite each other
        let req1 = SavedRequest::new_http(
            "Untitled Request",
            HttpRequestSpec {
                method: HttpMethod::Get,
                url: "{{base_url}}/one".into(),
                ..Default::default()
            },
        );
        let req2 = SavedRequest::new_http(
            "Untitled Request",
            HttpRequestSpec {
                method: HttpMethod::Post,
                url: "{{base_url}}/two".into(),
                ..Default::default()
            },
        );
        repo.save_request("core", &req1).await.unwrap();
        repo.save_request("core", &req2).await.unwrap();

        let loaded = repo.load_workspace().await.unwrap();
        assert_eq!(loaded.collections[0].requests.len(), 2);
        assert_eq!(loaded.collections[0].folders, vec!["auth".to_string()]);
    }

    #[tokio::test]
    async fn manages_nested_folders_move_request_and_collection_lifecycle() {
        let dir = tempfile::tempdir().unwrap();
        let repo = FsWorkspaceRepository::init_workspace(dir.path(), "Multi-Project").unwrap();

        repo.create_folder("proj1", "auth/oauth").await.unwrap();
        repo.create_folder("proj2", "billing").await.unwrap();

        let mut req = SavedRequest::new_http(
            "Login",
            HttpRequestSpec {
                method: HttpMethod::Post,
                url: "{{base_url}}/login".into(),
                ..Default::default()
            },
        );
        req.folder_path = Some("auth/oauth".into());
        repo.save_request("proj1", &req).await.unwrap();

        // Rename folder `auth/oauth` -> `auth/sso`
        repo.rename_folder("proj1", "auth/oauth", "auth/sso")
            .await
            .unwrap();
        let ws = repo.load_workspace().await.unwrap();
        let p1 = ws.collections.iter().find(|c| c.slug == "proj1").unwrap();
        assert!(p1.folders.contains(&"auth/sso".to_string()));
        assert_eq!(p1.requests[0].folder_path.as_deref(), Some("auth/sso"));

        // Move request across collections into `proj2/billing`
        repo.move_request("proj1", &req.id, "proj2", Some("billing".into()))
            .await
            .unwrap();
        let ws2 = repo.load_workspace().await.unwrap();
        let p1_after = ws2.collections.iter().find(|c| c.slug == "proj1").unwrap();
        let p2_after = ws2.collections.iter().find(|c| c.slug == "proj2").unwrap();
        assert!(p1_after.requests.is_empty());
        assert_eq!(p2_after.requests.len(), 1);
        assert_eq!(
            p2_after.requests[0].folder_path.as_deref(),
            Some("billing")
        );

        // Delete folder & collection
        repo.delete_folder("proj1", "auth").await.unwrap();
        repo.delete_collection("proj1").await.unwrap();
        let ws3 = repo.load_workspace().await.unwrap();
        assert!(ws3.collections.iter().all(|c| c.slug != "proj1"));
    }
}
