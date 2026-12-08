use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::Argon2;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use indexmap::IndexMap;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

use crate::fs_workspace::atomic_write_restricted;
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::ports::SecretVault;

#[derive(Debug, Serialize, Deserialize)]
struct VaultEnvelope {
    version: u32,
    kdf: String,
    salt_b64: String,
    nonce_b64: String,
    ciphertext_b64: String,
}

/// Encrypted local secret vault (`AES-256-GCM` + `Argon2id` KDF).
/// Stored in `.kestrel.vault` (gitignored, `0o600` before write) so plaintext secrets never enter Git.
pub struct EncryptedFileVault {
    path: PathBuf,
    derived_key: Option<Zeroizing<[u8; 32]>>,
    salt: Option<[u8; 16]>,
    secrets: IndexMap<String, Zeroizing<String>>,
}

impl EncryptedFileVault {
    pub fn new(workspace_root: impl AsRef<Path>) -> Self {
        Self {
            path: workspace_root.as_ref().join(".kestrel.vault"),
            derived_key: None,
            salt: None,
            secrets: IndexMap::new(),
        }
    }

    pub fn exists(&self) -> bool {
        self.path.exists()
    }

    fn derive_key(passphrase: &str, salt: &[u8; 16]) -> Result<Zeroizing<[u8; 32]>> {
        let mut key = Zeroizing::new([0u8; 32]);
        Argon2::default()
            .hash_password_into(passphrase.as_bytes(), salt, &mut *key)
            .map_err(|e| KestrelError::VaultCrypto(format!("key derivation failed: {e}")))?;
        Ok(key)
    }

    fn persist(&self) -> Result<()> {
        let key = self.derived_key.as_ref().ok_or(KestrelError::VaultLocked)?;
        let salt = self.salt.ok_or(KestrelError::VaultLocked)?;

        let cipher = Aes256Gcm::new_from_slice(&key[..])
            .map_err(|e| KestrelError::VaultCrypto(e.to_string()))?;

        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let serializable: IndexMap<&str, &str> = self
            .secrets
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        let plaintext = Zeroizing::new(
            serde_json::to_vec(&serializable)
                .map_err(|e| KestrelError::Serialization(e.to_string()))?,
        );
        let ciphertext = cipher
            .encrypt(nonce, plaintext.as_ref())
            .map_err(|_| KestrelError::VaultCrypto("encryption failed".into()))?;

        let envelope = VaultEnvelope {
            version: 1,
            kdf: "argon2id".to_string(),
            salt_b64: B64.encode(salt),
            nonce_b64: B64.encode(nonce_bytes),
            ciphertext_b64: B64.encode(ciphertext),
        };
        let bytes = serde_json::to_vec_pretty(&envelope)
            .map_err(|e| KestrelError::Serialization(e.to_string()))?;
        atomic_write_restricted(&self.path, &bytes)?;

        Ok(())
    }
}

impl SecretVault for EncryptedFileVault {
    fn is_unlocked(&self) -> bool {
        self.derived_key.is_some()
    }

    fn unlock(&mut self, passphrase: &str) -> Result<()> {
        if passphrase.is_empty() {
            return Err(KestrelError::Validation(
                "vault passphrase cannot be empty".into(),
            ));
        }

        if !self.path.exists() {
            let mut salt = [0u8; 16];
            rand::thread_rng().fill_bytes(&mut salt);
            let key = Self::derive_key(passphrase, &salt)?;
            self.derived_key = Some(key);
            self.salt = Some(salt);
            self.secrets.clear();
            self.persist()?;
            return Ok(());
        }

        let raw = fs::read_to_string(&self.path)
            .map_err(|e| KestrelError::Storage(format!("read vault: {e}")))?;
        let env: VaultEnvelope = serde_json::from_str(&raw)
            .map_err(|e| KestrelError::VaultCrypto(format!("corrupt vault envelope: {e}")))?;

        if env.version != 1 {
            return Err(KestrelError::VaultCrypto(format!(
                "unsupported vault version {}",
                env.version
            )));
        }
        if env.kdf != "argon2id" {
            return Err(KestrelError::VaultCrypto(format!(
                "unsupported vault kdf '{}'",
                env.kdf
            )));
        }

        let salt_vec = B64
            .decode(&env.salt_b64)
            .map_err(|e| KestrelError::VaultCrypto(format!("invalid salt: {e}")))?;
        let salt: [u8; 16] = salt_vec
            .try_into()
            .map_err(|_| KestrelError::VaultCrypto("invalid salt length".into()))?;

        let nonce_vec = B64
            .decode(&env.nonce_b64)
            .map_err(|e| KestrelError::VaultCrypto(format!("invalid nonce: {e}")))?;
        let nonce_arr: [u8; 12] = nonce_vec
            .try_into()
            .map_err(|_| KestrelError::VaultCrypto("invalid nonce length".into()))?;

        let ciphertext = B64
            .decode(&env.ciphertext_b64)
            .map_err(|e| KestrelError::VaultCrypto(format!("invalid ciphertext: {e}")))?;

        let key = Self::derive_key(passphrase, &salt)?;
        let cipher = Aes256Gcm::new_from_slice(&key[..])
            .map_err(|e| KestrelError::VaultCrypto(e.to_string()))?;

        let plaintext = Zeroizing::new(
            cipher
                .decrypt(Nonce::from_slice(&nonce_arr), ciphertext.as_ref())
                .map_err(|_| {
                    KestrelError::VaultCrypto(
                        "decryption failed (wrong passphrase or tampered vault)".into(),
                    )
                })?,
        );

        let raw_secrets: IndexMap<String, String> = serde_json::from_slice(&plaintext)
            .map_err(|e| KestrelError::VaultCrypto(format!("invalid vault payload: {e}")))?;
        let secrets: IndexMap<String, Zeroizing<String>> = raw_secrets
            .into_iter()
            .map(|(k, v)| (k, Zeroizing::new(v)))
            .collect();

        self.derived_key = Some(key);
        self.salt = Some(salt);
        self.secrets = secrets;
        Ok(())
    }

    fn lock(&mut self) {
        self.derived_key = None;
        self.salt = None;
        self.secrets.clear();
    }

    fn list_keys(&self) -> Result<Vec<String>> {
        if !self.is_unlocked() {
            return Err(KestrelError::VaultLocked);
        }
        Ok(self.secrets.keys().cloned().collect())
    }

    fn get_all(&self) -> Result<IndexMap<String, String>> {
        if !self.is_unlocked() {
            return Err(KestrelError::VaultLocked);
        }
        Ok(self
            .secrets
            .iter()
            .map(|(k, v)| (k.clone(), v.as_str().to_string()))
            .collect())
    }

    fn set_secret(&mut self, key: &str, value: &str) -> Result<()> {
        if !self.is_unlocked() {
            return Err(KestrelError::VaultLocked);
        }
        if key.trim().is_empty() {
            return Err(KestrelError::Validation("secret key cannot be empty".into()));
        }
        self.secrets
            .insert(key.trim().to_string(), Zeroizing::new(value.to_string()));
        self.persist()
    }

    fn delete_secret(&mut self, key: &str) -> Result<()> {
        if !self.is_unlocked() {
            return Err(KestrelError::VaultLocked);
        }
        self.secrets.shift_remove(key);
        self.persist()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypts_persists_and_rejects_wrong_passphrase() {
        let dir = tempfile::tempdir().unwrap();
        let mut vault = EncryptedFileVault::new(dir.path());
        vault.unlock("correct-horse-battery-staple").unwrap();
        vault.set_secret("STRIPE_KEY", "sk_live_1234567890").unwrap();
        vault.lock();

        let disk_contents = fs::read_to_string(dir.path().join(".kestrel.vault")).unwrap();
        assert!(!disk_contents.contains("sk_live_1234567890"));

        let mut vault2 = EncryptedFileVault::new(dir.path());
        assert!(vault2.unlock("wrong-password").is_err());

        vault2.unlock("correct-horse-battery-staple").unwrap();
        let all = vault2.get_all().unwrap();
        assert_eq!(
            all.get("STRIPE_KEY").map(String::as_str),
            Some("sk_live_1234567890")
        );
    }
}
