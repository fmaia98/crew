//! Direct Apple Push Notification service (APNs) client using ES256 JWTs
//! signed with the owner's `.p8` key. Talks outbound to `api.push.apple.com`
//! over HTTP/2 so yardd never needs to be exposed publicly.
//!
//! Configuration comes from env vars (`YARD_APNS_KEY_ID`, `YARD_APNS_TEAM_ID`,
//! `YARD_APNS_KEY_PATH`, `YARD_APNS_BUNDLE_ID`) or `<data_dir>/apns.json` +
//! `<data_dir>/apns.p8`. `YARD_APNS_ENDPOINT` overrides the base URL for tests.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const DEFAULT_BUNDLE_ID: &str = "sh.giovani.switchyard.mobile";
const APNS_PROD: &str = "https://api.push.apple.com";
const APNS_SANDBOX: &str = "https://api.sandbox.push.apple.com";
/// Apple requires JWTs to be reused for at least 20m and rejects > 60m.
const JWT_REFRESH_SECS: u64 = 45 * 60;
const MAX_DEVICES: usize = 16;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PushDevice {
    pub device_id: String,
    pub device_name: String,
    pub token: String,
    /// `"production"` (TestFlight / App Store) or `"sandbox"` (Xcode debug).
    #[serde(default = "default_env")]
    pub env: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bundle_id: Option<String>,
    pub updated_at: u64,
}

fn default_env() -> String {
    "production".to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileConfig {
    key_id: String,
    team_id: String,
    #[serde(default)]
    bundle_id: Option<String>,
    #[serde(default)]
    key_path: Option<String>,
}

struct Signer {
    key_id: String,
    team_id: String,
    bundle_id: String,
    key_pair: EcdsaKeyPair,
    rng: SystemRandom,
    cached_jwt: Mutex<Option<(u64, String)>>,
}

impl Signer {
    fn jwt(&self, now_secs: u64) -> Result<String> {
        let mut cache = self.cached_jwt.lock().unwrap();
        if let Some((issued_at, token)) = cache.as_ref() {
            if now_secs.saturating_sub(*issued_at) < JWT_REFRESH_SECS {
                return Ok(token.clone());
            }
        }
        let header = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(json!({ "alg": "ES256", "kid": self.key_id }).to_string());
        let claims = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(json!({ "iss": self.team_id, "iat": now_secs }).to_string());
        let signing_input = format!("{header}.{claims}");
        let sig = self
            .key_pair
            .sign(&self.rng, signing_input.as_bytes())
            .map_err(|_| anyhow!("APNs ES256 signing failed"))?;
        let sig_b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(sig.as_ref());
        let token = format!("{signing_input}.{sig_b64}");
        *cache = Some((now_secs, token.clone()));
        Ok(token)
    }
}

pub struct Apns {
    data: PathBuf,
    signer: Option<Arc<Signer>>,
    endpoint_override: Option<String>,
    http: OnceLock<reqwest::Client>,
    devices: Mutex<Vec<PushDevice>>,
    last_error: Mutex<Option<String>>,
}

impl Apns {
    pub fn load(data: PathBuf) -> Self {
        let endpoint_override = std::env::var("YARD_APNS_ENDPOINT")
            .ok()
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty());
        let signer = match load_signer(&data) {
            Ok(s) => s.map(Arc::new),
            Err(e) => {
                eprintln!("yardd: APNs config error (push disabled): {e:#}");
                None
            }
        };
        let devices = load_devices(&data);
        Self {
            data,
            signer,
            endpoint_override,
            http: OnceLock::new(),
            devices: Mutex::new(devices),
            last_error: Mutex::new(None),
        }
    }

    pub fn is_configured(&self) -> bool {
        self.signer.is_some()
    }

    pub fn has_devices(&self) -> bool {
        !self.devices.lock().unwrap().is_empty()
    }

    pub fn can_push(&self) -> bool {
        self.is_configured() && self.has_devices()
    }

    pub fn status(&self) -> Value {
        let devices = self.devices.lock().unwrap();
        let last_error = self.last_error.lock().unwrap().clone();
        let list: Vec<Value> = devices
            .iter()
            .map(|d| {
                json!({
                    "deviceId": d.device_id,
                    "deviceName": d.device_name,
                    "env": d.env,
                    "updatedAt": d.updated_at,
                })
            })
            .collect();
        json!({
            "configured": self.signer.is_some(),
            "bundleId": self.signer.as_ref().map(|s| s.bundle_id.as_str()).unwrap_or(DEFAULT_BUNDLE_ID),
            "deviceCount": list.len(),
            "devices": list,
            "lastError": last_error,
        })
    }

    pub fn register(&self, device: PushDevice) -> Result<()> {
        let token = normalize_token(&device.token)?;
        let device_id = device.device_id.trim();
        if device_id.is_empty() || device_id.len() > 128 {
            bail!("invalid `deviceId`");
        }
        let env = match device.env.as_str() {
            "sandbox" => "sandbox".to_string(),
            _ => "production".to_string(),
        };
        let name: String = device.device_name.trim().chars().take(60).collect();
        let entry = PushDevice {
            device_id: device_id.to_string(),
            device_name: if name.is_empty() { "iPhone".into() } else { name },
            token,
            env,
            bundle_id: device.bundle_id.filter(|b| !b.trim().is_empty()),
            updated_at: crate::state::now_ms(),
        };
        let mut devices = self.devices.lock().unwrap();
        devices.retain(|d| d.device_id != entry.device_id && d.token != entry.token);
        devices.insert(0, entry);
        devices.truncate(MAX_DEVICES);
        save_devices(&self.data, &devices)
    }

    pub fn unregister(&self, device_id: &str) -> Result<bool> {
        let mut devices = self.devices.lock().unwrap();
        let before = devices.len();
        devices.retain(|d| d.device_id != device_id);
        let removed = devices.len() != before;
        if removed {
            save_devices(&self.data, &devices)?;
        }
        Ok(removed)
    }

    fn prune_token(&self, token: &str) {
        let mut devices = self.devices.lock().unwrap();
        let before = devices.len();
        devices.retain(|d| d.token != token);
        if devices.len() != before {
            let _ = save_devices(&self.data, &devices);
        }
    }

    fn http(&self) -> &reqwest::Client {
        self.http.get_or_init(|| {
            let _ = rustls::crypto::ring::default_provider().install_default();
            reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .build()
                .expect("APNs HTTP client")
        })
    }

    fn base_url(&self, env: &str) -> &str {
        if let Some(ref custom) = self.endpoint_override {
            return custom.as_str();
        }
        if env == "sandbox" { APNS_SANDBOX } else { APNS_PROD }
    }

    /// Send an alert push notification to every registered iOS device.
    /// Returns the number of devices that accepted the push.
    pub async fn send_alert(
        &self,
        collapse_id: &str,
        payload: &Value,
        interruption_level: &str,
    ) -> usize {
        let Some(signer) = self.signer.as_ref() else {
            return 0;
        };
        let devices = self.devices.lock().unwrap().clone();
        if devices.is_empty() {
            return 0;
        }
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let jwt = match signer.jwt(now_secs) {
            Ok(t) => t,
            Err(e) => {
                *self.last_error.lock().unwrap() = Some(format!("{e:#}"));
                eprintln!("yardd: APNs JWT error: {e:#}");
                return 0;
            }
        };
        let priority = if interruption_level == "passive" { "5" } else { "10" };
        let collapse = clip_collapse_id(collapse_id);
        let body = payload.to_string();
        let mut sent = 0;
        for device in devices {
            let url = format!("{}/3/device/{}", self.base_url(&device.env), device.token);
            let topic = device.bundle_id.as_deref().unwrap_or(&signer.bundle_id);
            let mut req = self
                .http()
                .post(&url)
                .header("authorization", format!("bearer {jwt}"))
                .header("apns-topic", topic)
                .header("apns-push-type", "alert")
                .header("apns-priority", priority)
                .header("content-type", "application/json")
                .body(body.clone());
            if !collapse.is_empty() {
                req = req.header("apns-collapse-id", &collapse);
            }
            match req.send().await {
                Ok(resp) if resp.status().is_success() => {
                    sent += 1;
                    *self.last_error.lock().unwrap() = None;
                }
                Ok(resp) => {
                    let status = resp.status();
                    let text = resp.text().await.unwrap_or_default();
                    let reason = serde_json::from_str::<Value>(&text)
                        .ok()
                        .and_then(|v| v["reason"].as_str().map(str::to_string))
                        .unwrap_or_else(|| text.chars().take(120).collect());
                    if status.as_u16() == 410
                        || matches!(
                            reason.as_str(),
                            "BadDeviceToken" | "Unregistered" | "DeviceTokenNotForTopic"
                        )
                    {
                        eprintln!("yardd: APNs pruned stale device {} ({reason})", device.device_name);
                        self.prune_token(&device.token);
                    } else {
                        let err = format!("APNs {status}: {reason}");
                        eprintln!("yardd: {err}");
                        *self.last_error.lock().unwrap() = Some(err);
                    }
                }
                Err(e) => {
                    let err = format!("APNs network error: {e}");
                    eprintln!("yardd: {err}");
                    *self.last_error.lock().unwrap() = Some(err);
                }
            }
        }
        sent
    }

    /// Send a silent background push to clear resolved notifications on iOS
    /// Notification Center and keep the app badge accurate.
    pub async fn send_dismiss(&self, collapse_ids: &[String], badge: usize) {
        let Some(signer) = self.signer.as_ref() else {
            return;
        };
        let devices = self.devices.lock().unwrap().clone();
        if devices.is_empty() {
            return;
        }
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let Ok(jwt) = signer.jwt(now_secs) else {
            return;
        };
        let body = json!({
            "aps": {
                "content-available": 1,
                "badge": badge,
            },
            "yard": {
                "op": "dismiss",
                "collapseIds": collapse_ids,
            }
        })
        .to_string();
        for device in devices {
            let url = format!("{}/3/device/{}", self.base_url(&device.env), device.token);
            let topic = device.bundle_id.as_deref().unwrap_or(&signer.bundle_id);
            let res = self
                .http()
                .post(&url)
                .header("authorization", format!("bearer {jwt}"))
                .header("apns-topic", topic)
                .header("apns-push-type", "background")
                .header("apns-priority", "5")
                .header("content-type", "application/json")
                .body(body.clone())
                .send()
                .await;
            if let Ok(resp) = res {
                if resp.status().as_u16() == 410 {
                    self.prune_token(&device.token);
                }
            }
        }
    }
}

fn load_signer(data: &Path) -> Result<Option<Signer>> {
    let env_key_id = std::env::var("YARD_APNS_KEY_ID").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let env_team_id = std::env::var("YARD_APNS_TEAM_ID").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let env_bundle_id = std::env::var("YARD_APNS_BUNDLE_ID").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let env_key_path = std::env::var("YARD_APNS_KEY_PATH").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

    let file_cfg: Option<FileConfig> = match std::fs::read(data.join("apns.json")) {
        Ok(bytes) => Some(serde_json::from_slice(&bytes).context("invalid apns.json")?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e).context("reading apns.json"),
    };

    let (key_id, team_id, bundle_id, key_path) = match (env_key_id, env_team_id, file_cfg) {
        (Some(kid), Some(tid), file) => {
            let bundle = env_bundle_id
                .or_else(|| file.as_ref().and_then(|f| f.bundle_id.clone()))
                .unwrap_or_else(|| DEFAULT_BUNDLE_ID.to_string());
            let path = env_key_path
                .or_else(|| file.and_then(|f| f.key_path))
                .map(|p| resolve_key_path(data, &p))
                .unwrap_or_else(|| data.join("apns.p8"));
            (kid, tid, bundle, path)
        }
        (None, None, Some(file)) => {
            let bundle = env_bundle_id.or(file.bundle_id).unwrap_or_else(|| DEFAULT_BUNDLE_ID.to_string());
            let path = env_key_path
                .or(file.key_path)
                .map(|p| resolve_key_path(data, &p))
                .unwrap_or_else(|| data.join("apns.p8"));
            (file.key_id, file.team_id, bundle, path)
        }
        (None, None, None) => return Ok(None),
        _ => bail!("both YARD_APNS_KEY_ID and YARD_APNS_TEAM_ID must be set"),
    };

    let pem = std::fs::read_to_string(&key_path)
        .with_context(|| format!("could not read APNs key at {}", key_path.display()))?;
    let der = parse_pkcs8_pem(&pem)?;
    let rng = SystemRandom::new();
    let key_pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der, &rng)
        .map_err(|_| anyhow!("invalid PKCS#8 P-256 key in {}", key_path.display()))?;

    Ok(Some(Signer {
        key_id,
        team_id,
        bundle_id,
        key_pair,
        rng,
        cached_jwt: Mutex::new(None),
    }))
}

fn resolve_key_path(data: &Path, raw: &str) -> PathBuf {
    let p = PathBuf::from(raw);
    if p.is_absolute() { p } else { data.join(p) }
}

fn parse_pkcs8_pem(pem: &str) -> Result<Vec<u8>> {
    let body: String = pem
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("-----"))
        .collect();
    if body.is_empty() {
        bail!("empty PEM private key");
    }
    base64::engine::general_purpose::STANDARD
        .decode(body)
        .context("invalid base64 in PEM private key")
}

fn normalize_token(raw: &str) -> Result<String> {
    let clean: String = raw
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '<' && *c != '>')
        .collect::<String>()
        .to_ascii_lowercase();
    if clean.len() < 32 || clean.len() > 256 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        bail!("invalid APNs device token");
    }
    Ok(clean)
}

/// APNs requires `apns-collapse-id` to be <= 64 bytes.
fn clip_collapse_id(id: &str) -> String {
    let ascii: String = id.chars().filter(|c| c.is_ascii() && !c.is_ascii_control()).collect();
    if ascii.len() <= 64 {
        return ascii;
    }
    // Hash the suffix so long ids still collide only with themselves.
    let hash = ring::digest::digest(&ring::digest::SHA256, ascii.as_bytes());
    let hex: String = hash.as_ref()[..8].iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{hex}", &ascii[..47])
}

fn load_devices(data: &Path) -> Vec<PushDevice> {
    std::fs::read(data.join("push_devices.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Vec<PushDevice>>(&b).ok())
        .unwrap_or_default()
}

fn save_devices(data: &Path, devices: &[PushDevice]) -> Result<()> {
    std::fs::create_dir_all(data)?;
    let tmp = data.join("push_devices.json.tmp");
    let final_path = data.join("push_devices.json");
    std::fs::write(&tmp, serde_json::to_vec_pretty(devices)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(tmp, final_path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{EcdsaKeyPair, KeyPair, UnparsedPublicKey, ECDSA_P256_SHA256_FIXED};

    fn test_pem() -> (String, Vec<u8>) {
        let rng = SystemRandom::new();
        let doc = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        let kp = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, doc.as_ref(), &rng).unwrap();
        let pub_bytes = kp.public_key().as_ref().to_vec();
        let b64 = base64::engine::general_purpose::STANDARD.encode(doc.as_ref());
        let pem = format!("-----BEGIN PRIVATE KEY-----\n{b64}\n-----END PRIVATE KEY-----\n");
        (pem, pub_bytes)
    }

    #[test]
    fn signs_verifiable_es256_jwt_and_caches_within_window() {
        let (pem, pub_bytes) = test_pem();
        let der = parse_pkcs8_pem(&pem).unwrap();
        let rng = SystemRandom::new();
        let kp = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der, &rng).unwrap();
        let signer = Signer {
            key_id: "KID1234567".into(),
            team_id: "TEAM123456".into(),
            bundle_id: DEFAULT_BUNDLE_ID.into(),
            key_pair: kp,
            rng,
            cached_jwt: Mutex::new(None),
        };
        let t1 = signer.jwt(1_700_000_000).unwrap();
        let t2 = signer.jwt(1_700_000_100).unwrap();
        assert_eq!(t1, t2, "JWT must be cached within refresh window");
        let t3 = signer.jwt(1_700_000_000 + JWT_REFRESH_SECS + 1).unwrap();
        assert_ne!(t1, t3, "JWT must refresh after window");

        let parts: Vec<&str> = t1.split('.').collect();
        assert_eq!(parts.len(), 3);
        let hdr: Value = serde_json::from_slice(
            &base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(parts[0]).unwrap(),
        )
        .unwrap();
        assert_eq!(hdr, json!({ "alg": "ES256", "kid": "KID1234567" }));
        let claims: Value = serde_json::from_slice(
            &base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(parts[1]).unwrap(),
        )
        .unwrap();
        assert_eq!(claims, json!({ "iss": "TEAM123456", "iat": 1_700_000_000 }));
        let sig = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(parts[2]).unwrap();
        let signing_input = format!("{}.{}", parts[0], parts[1]);
        UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, &pub_bytes)
            .verify(signing_input.as_bytes(), &sig)
            .expect("ES256 signature must verify");
    }

    #[test]
    fn normalizes_and_validates_device_tokens() {
        let hex = "ab".repeat(32);
        assert_eq!(normalize_token(&format!("<{} >", hex.to_uppercase())).unwrap(), hex);
        assert!(normalize_token("not-hex").is_err());
        assert!(normalize_token("abcd").is_err());
    }

    #[test]
    fn clips_long_collapse_ids_within_apns_limit() {
        let long = format!("approval:{}", "x".repeat(90));
        let clipped = clip_collapse_id(&long);
        assert!(clipped.len() <= 64);
        assert_eq!(clipped, clip_collapse_id(&long));
    }

    #[test]
    fn registers_deduplicates_and_unregisters_devices() {
        let dir = std::env::temp_dir().join(format!("yard-apns-test-{}", crate::state::now_ms()));
        let apns = Apns::load(dir.clone());
        let tok1 = "11".repeat(32);
        let tok2 = "22".repeat(32);
        apns.register(PushDevice {
            device_id: "d1".into(),
            device_name: "Giovani's iPhone".into(),
            token: tok1.clone(),
            env: "production".into(),
            bundle_id: None,
            updated_at: 0,
        })
        .unwrap();
        apns.register(PushDevice {
            device_id: "d1".into(),
            device_name: "Giovani's iPhone".into(),
            token: tok2.clone(),
            env: "production".into(),
            bundle_id: None,
            updated_at: 0,
        })
        .unwrap();
        assert_eq!(apns.status()["deviceCount"], 1);
        assert!(apns.unregister("d1").unwrap());
        assert_eq!(apns.status()["deviceCount"], 0);
        let _ = std::fs::remove_dir_all(dir);
    }
}
