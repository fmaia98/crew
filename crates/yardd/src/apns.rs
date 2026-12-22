//! Apple Push Notification service (APNs) client with true end-to-end
//! encryption (X25519 + HKDF-SHA256 + AES-256-GCM) and two delivery modes:
//!
//! 1. **Direct APNs** (`apns.p8` + `apns.json` or `YARD_APNS_KEY_ID` /
//!    `YARD_APNS_TEAM_ID`): signs ES256 JWTs locally and talks outbound over
//!    HTTP/2 to `api.push.apple.com` / `api.sandbox.push.apple.com`.
//! 2. **Stateless Push Relay** (`YARD_APNS_RELAY_URL`, `apns.json`'s
//!    `relayUrl`, or `DEFAULT_RELAY_URL`): forwards opaque E2E-encrypted push
//!    envelopes to the Switchyard Cloudflare Worker relay, which holds the
//!    team's APNs `.p8` key. Plaintext is NEVER sent to a relay — devices
//!    without an X25519 public key are skipped on relay delivery.
//!
//! When a device has registered an X25519 public key, payloads are E2E
//! encrypted in BOTH modes so neither the relay nor Apple ever sees session
//! titles, commands, answers, errors, or action tokens.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM},
    agreement::{agree_ephemeral, EphemeralPrivateKey, UnparsedPublicKey, X25519},
    hkdf::{KeyType, Salt, HKDF_SHA256},
    rand::{SecureRandom, SystemRandom},
    signature::{EcdsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const DEFAULT_BUNDLE_ID: &str = "sh.giovani.switchyard.mobile";
const APNS_PROD: &str = "https://api.push.apple.com";
const APNS_SANDBOX: &str = "https://api.sandbox.push.apple.com";
/// Built-in stateless push relay URL once deployed (e.g. `https://push.switchyard.sh`).
/// Empty until deployed; `YARD_APNS_RELAY_URL` or `apns.json` overrides (`none` disables).
const DEFAULT_RELAY_URL: &str = "";
/// Apple requires JWTs to be reused for at least 20m and rejects > 60m.
const JWT_REFRESH_SECS: u64 = 45 * 60;
const MAX_DEVICES: usize = 16;

/// Wire version & HKDF/AEAD domain separation tag shared with `PushCrypto.swift`.
pub const E2E_VERSION: u8 = 1;
pub const E2E_INFO: &[u8] = b"switchyard-apns-e2e-v1";

struct KeyLen32;
impl KeyType for KeyLen32 {
    fn len(&self) -> usize {
        32
    }
}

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
    /// 32-byte X25519 public key (base64url no-pad) generated on-device in Keychain.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub public_key: Option<String>,
    pub updated_at: u64,
}

fn default_env() -> String {
    "production".to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileConfig {
    #[serde(default)]
    key_id: Option<String>,
    #[serde(default)]
    team_id: Option<String>,
    #[serde(default)]
    bundle_id: Option<String>,
    #[serde(default)]
    key_path: Option<String>,
    #[serde(default)]
    relay_url: Option<String>,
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

enum Delivery {
    Direct(Arc<Signer>),
    Relay { url: String, bundle_id: String },
    None,
}

pub struct Apns {
    data: PathBuf,
    delivery: Delivery,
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
        let delivery = match load_delivery(&data) {
            Ok(d) => d,
            Err(e) => {
                eprintln!("yardd: APNs config error (push disabled): {e:#}");
                Delivery::None
            }
        };
        let devices = load_devices(&data);
        Self {
            data,
            delivery,
            endpoint_override,
            http: OnceLock::new(),
            devices: Mutex::new(devices),
            last_error: Mutex::new(None),
        }
    }

    pub fn is_configured(&self) -> bool {
        !matches!(self.delivery, Delivery::None)
    }

    pub fn has_devices(&self) -> bool {
        let devices = self.devices.lock().unwrap();
        match &self.delivery {
            // Relay enforces E2E encryption: at least one device must have a public key.
            Delivery::Relay { .. } => devices.iter().any(|d| d.public_key.is_some()),
            _ => !devices.is_empty(),
        }
    }

    pub fn can_push(&self) -> bool {
        self.is_configured() && self.has_devices()
    }

    pub fn status(&self) -> Value {
        let devices = self.devices.lock().unwrap();
        let last_error = self.last_error.lock().unwrap().clone();
        let (mode, bundle_id, relay_url) = match &self.delivery {
            Delivery::Direct(s) => ("direct", s.bundle_id.as_str(), None),
            Delivery::Relay { url, bundle_id } => ("relay", bundle_id.as_str(), Some(url.as_str())),
            Delivery::None => ("none", DEFAULT_BUNDLE_ID, None),
        };
        let list: Vec<Value> = devices
            .iter()
            .map(|d| {
                json!({
                    "deviceId": d.device_id,
                    "deviceName": d.device_name,
                    "env": d.env,
                    "e2e": d.public_key.is_some(),
                    "updatedAt": d.updated_at,
                })
            })
            .collect();
        json!({
            "configured": self.is_configured(),
            "mode": mode,
            "e2e": devices.iter().any(|d| d.public_key.is_some()),
            "relayUrl": relay_url,
            "bundleId": bundle_id,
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
        let public_key = match device.public_key.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(pk) => Some(normalize_public_key(pk)?),
            None => None,
        };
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
            public_key,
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

    fn direct_base_url(&self, env: &str) -> &str {
        if let Some(ref custom) = self.endpoint_override {
            return custom.as_str();
        }
        if env == "sandbox" { APNS_SANDBOX } else { APNS_PROD }
    }

    /// Send an alert push notification to every eligible iOS device.
    /// When a device has a registered X25519 public key, the notification
    /// content + action token are E2E-encrypted before leaving `yardd`.
    pub async fn send_alert(
        &self,
        collapse_id: &str,
        payload: &Value,
        interruption_level: &str,
    ) -> usize {
        if matches!(self.delivery, Delivery::None) {
            return 0;
        }
        let devices = self.devices.lock().unwrap().clone();
        if devices.is_empty() {
            return 0;
        }
        let priority: u8 = if interruption_level == "passive" { 5 } else { 10 };
        let mut sent = 0;

        for device in devices {
            let (wire_payload, wire_collapse) = match device.public_key.as_deref() {
                Some(pk) => match build_e2e_alert_envelope(payload, pk, interruption_level) {
                    Ok(env_payload) => (env_payload, opaque_collapse_id(collapse_id)),
                    Err(e) => {
                        eprintln!("yardd: E2E encrypt failed for {}: {e:#}", device.device_name);
                        continue;
                    }
                },
                None => {
                    // Never send plaintext through a relay.
                    if matches!(self.delivery, Delivery::Relay { .. }) {
                        eprintln!(
                            "yardd: skipping {} for relay push (no E2E public key registered yet)",
                            device.device_name
                        );
                        continue;
                    }
                    (payload.clone(), clip_collapse_id(collapse_id))
                }
            };

            if self
                .dispatch_one(&device, "alert", priority, &wire_collapse, &wire_payload)
                .await
            {
                sent += 1;
            }
        }
        sent
    }

    /// Send a silent background push to clear resolved notifications on iOS
    /// Notification Center and keep the app badge accurate.
    pub async fn send_dismiss(&self, collapse_ids: &[String], badge: usize) {
        if matches!(self.delivery, Delivery::None) {
            return;
        }
        let devices = self.devices.lock().unwrap().clone();
        if devices.is_empty() {
            return;
        }
        let clear_inner = json!({
            "op": "dismiss",
            "collapseIds": collapse_ids,
        });
        for device in devices {
            let wire_payload = match device.public_key.as_deref() {
                Some(pk) => match seal_json(pk, &clear_inner) {
                    Ok(sealed) => json!({
                        "aps": {
                            "content-available": 1,
                            "badge": badge,
                        },
                        "e2e": sealed,
                    }),
                    Err(_) => continue,
                },
                None => {
                    if matches!(self.delivery, Delivery::Relay { .. }) {
                        continue;
                    }
                    json!({
                        "aps": {
                            "content-available": 1,
                            "badge": badge,
                        },
                        "yard": clear_inner,
                    })
                }
            };
            let _ = self
                .dispatch_one(&device, "background", 5, "", &wire_payload)
                .await;
        }
    }

    async fn dispatch_one(
        &self,
        device: &PushDevice,
        push_type: &str,
        priority: u8,
        collapse_id: &str,
        payload: &Value,
    ) -> bool {
        match &self.delivery {
            Delivery::None => false,
            Delivery::Direct(signer) => {
                let now_secs = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let jwt = match signer.jwt(now_secs) {
                    Ok(t) => t,
                    Err(e) => {
                        *self.last_error.lock().unwrap() = Some(format!("{e:#}"));
                        eprintln!("yardd: APNs JWT error: {e:#}");
                        return false;
                    }
                };
                let url = format!("{}/3/device/{}", self.direct_base_url(&device.env), device.token);
                let topic = device.bundle_id.as_deref().unwrap_or(&signer.bundle_id);
                let mut req = self
                    .http()
                    .post(&url)
                    .header("authorization", format!("bearer {jwt}"))
                    .header("apns-topic", topic)
                    .header("apns-push-type", push_type)
                    .header("apns-priority", priority.to_string())
                    .header("content-type", "application/json")
                    .body(payload.to_string());
                if !collapse_id.is_empty() {
                    req = req.header("apns-collapse-id", collapse_id);
                }
                self.handle_response(device, req.send().await).await
            }
            Delivery::Relay { url, .. } => {
                let endpoint = format!("{}/v1/push", url.trim_end_matches('/'));
                let mut body = json!({
                    "token": device.token,
                    "env": device.env,
                    "pushType": push_type,
                    "priority": priority,
                    "payload": payload,
                });
                if !collapse_id.is_empty() {
                    body["collapseId"] = json!(collapse_id);
                }
                let req = self
                    .http()
                    .post(&endpoint)
                    .header("content-type", "application/json")
                    .body(body.to_string());
                self.handle_response(device, req.send().await).await
            }
        }
    }

    async fn handle_response(
        &self,
        device: &PushDevice,
        res: std::result::Result<reqwest::Response, reqwest::Error>,
    ) -> bool {
        match res {
            Ok(resp) if resp.status().is_success() => {
                *self.last_error.lock().unwrap() = None;
                true
            }
            Ok(resp) => {
                let status = resp.status();
                let text = resp.text().await.unwrap_or_default();
                let reason = serde_json::from_str::<Value>(&text)
                    .ok()
                    .and_then(|v| {
                        v["reason"]
                            .as_str()
                            .or_else(|| v["error"].as_str())
                            .map(str::to_string)
                    })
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
                false
            }
            Err(e) => {
                let err = format!("APNs network error: {e}");
                eprintln!("yardd: {err}");
                *self.last_error.lock().unwrap() = Some(err);
                false
            }
        }
    }
}

/// Convert a full APNs alert payload into an E2E-encrypted outer APNs envelope:
/// - Inner plaintext carries `title`, `subtitle`, `body`, `category`,
///   `threadId`, `interruptionLevel`, and `yard`.
/// - Outer APNs envelope has ONLY `mutable-content: 1`, generic fallback alert,
///   `sound`, `badge`, and the base64url `e2e` ciphertext.
pub fn build_e2e_alert_envelope(
    full_payload: &Value,
    peer_pub_b64: &str,
    interruption_level: &str,
) -> Result<Value> {
    let alert = &full_payload["aps"]["alert"];
    let mut secret = json!({
        "title": alert["title"].as_str().unwrap_or("Switchyard"),
        "category": full_payload["aps"]["category"].as_str().unwrap_or("YARD_INFO"),
        "interruptionLevel": interruption_level,
        "yard": full_payload["yard"],
    });
    if let Some(sub) = alert["subtitle"].as_str() {
        secret["subtitle"] = json!(sub);
    }
    if let Some(body) = alert["body"].as_str() {
        secret["body"] = json!(body);
    }
    if let Some(tid) = full_payload["aps"]["thread-id"].as_str() {
        secret["threadId"] = json!(tid);
    }
    let sealed = seal_json(peer_pub_b64, &secret)?;
    let badge = full_payload["aps"]["badge"].as_u64().unwrap_or(0);
    Ok(json!({
        "aps": {
            "mutable-content": 1,
            "alert": {
                "title": "Switchyard",
                "body": "New update",
            },
            "sound": "default",
            "badge": badge,
        },
        "e2e": sealed,
    }))
}

/// Encrypt a JSON value to a device's 32-byte X25519 public key (base64url no-pad).
pub fn seal_json(peer_pub_b64: &str, value: &Value) -> Result<String> {
    let peer_pub = decode_public_key(peer_pub_b64)?;
    let rng = SystemRandom::new();
    let eph = EphemeralPrivateKey::generate(&X25519, &rng)
        .map_err(|_| anyhow!("X25519 keygen failed"))?;
    let eph_pub_bytes = eph
        .compute_public_key()
        .map_err(|_| anyhow!("X25519 public key failed"))?;
    let mut eph_pub = [0u8; 32];
    eph_pub.copy_from_slice(eph_pub_bytes.as_ref());
    let mut nonce = [0u8; 12];
    rng.fill(&mut nonce)
        .map_err(|_| anyhow!("random nonce failed"))?;

    let plaintext = serde_json::to_vec(value)?;
    let peer = UnparsedPublicKey::new(&X25519, &peer_pub);
    let sealed = agree_ephemeral(eph, &peer, |shared| {
        seal_with_shared(shared, &eph_pub, &peer_pub, nonce, &plaintext)
    })
    .map_err(|_| anyhow!("X25519 agreement failed"))??;

    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(sealed))
}

/// Pure cryptographic core: HKDF-SHA256(salt = eph_pub || peer_pub, ikm = shared,
/// info = "switchyard-apns-e2e-v1") -> 32-byte AES-256-GCM key, then seals with
/// AAD = "switchyard-apns-e2e-v1". Wire: `0x01 || eph_pub(32) || nonce(12) || ct || tag(16)`.
pub fn seal_with_shared(
    shared: &[u8],
    eph_pub: &[u8; 32],
    peer_pub: &[u8; 32],
    nonce: [u8; 12],
    plaintext: &[u8],
) -> Result<Vec<u8>> {
    let aes_key = derive_e2e_key(shared, eph_pub, peer_pub);
    let unbound = UnboundKey::new(&AES_256_GCM, &aes_key)
        .map_err(|_| anyhow!("AES-256-GCM key init failed"))?;
    let key = LessSafeKey::new(unbound);
    let mut in_out = plaintext.to_vec();
    key.seal_in_place_append_tag(
        Nonce::assume_unique_for_key(nonce),
        Aad::from(E2E_INFO),
        &mut in_out,
    )
    .map_err(|_| anyhow!("AES-256-GCM seal failed"))?;

    let mut wire = Vec::with_capacity(1 + 32 + 12 + in_out.len());
    wire.push(E2E_VERSION);
    wire.extend_from_slice(eph_pub);
    wire.extend_from_slice(&nonce);
    wire.extend_from_slice(&in_out);
    Ok(wire)
}

fn derive_e2e_key(shared: &[u8], eph_pub: &[u8; 32], peer_pub: &[u8; 32]) -> [u8; 32] {
    let mut salt_bytes = [0u8; 64];
    salt_bytes[..32].copy_from_slice(eph_pub);
    salt_bytes[32..].copy_from_slice(peer_pub);
    let salt = Salt::new(HKDF_SHA256, &salt_bytes);
    let prk = salt.extract(shared);
    let mut aes_key = [0u8; 32];
    prk.expand(&[E2E_INFO], KeyLen32)
        .expect("HKDF expand 32 bytes")
        .fill(&mut aes_key)
        .expect("HKDF fill 32 bytes");
    aes_key
}

fn load_delivery(data: &Path) -> Result<Delivery> {
    let env_key_id = env_nonempty("YARD_APNS_KEY_ID");
    let env_team_id = env_nonempty("YARD_APNS_TEAM_ID");
    let env_bundle_id = env_nonempty("YARD_APNS_BUNDLE_ID");
    let env_key_path = env_nonempty("YARD_APNS_KEY_PATH");
    let env_relay = std::env::var("YARD_APNS_RELAY_URL").ok().map(|s| s.trim().to_string());

    let file_cfg: Option<FileConfig> = match std::fs::read(data.join("apns.json")) {
        Ok(bytes) => Some(serde_json::from_slice(&bytes).context("invalid apns.json")?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e).context("reading apns.json"),
    };

    let bundle_id = env_bundle_id
        .or_else(|| file_cfg.as_ref().and_then(|f| f.bundle_id.clone()))
        .unwrap_or_else(|| DEFAULT_BUNDLE_ID.to_string());

    // 1. Direct APNs takes precedence when a local `.p8` key + IDs are configured.
    let key_id = env_key_id.or_else(|| file_cfg.as_ref().and_then(|f| f.key_id.clone()).filter(|s| !s.is_empty()));
    let team_id = env_team_id.or_else(|| file_cfg.as_ref().and_then(|f| f.team_id.clone()).filter(|s| !s.is_empty()));
    match (key_id, team_id) {
        (Some(kid), Some(tid)) => {
            let key_path = env_key_path
                .or_else(|| file_cfg.as_ref().and_then(|f| f.key_path.clone()))
                .map(|p| resolve_key_path(data, &p))
                .unwrap_or_else(|| data.join("apns.p8"));
            let pem = std::fs::read_to_string(&key_path)
                .with_context(|| format!("could not read APNs key at {}", key_path.display()))?;
            let der = parse_pkcs8_pem(&pem)?;
            let rng = SystemRandom::new();
            let key_pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der, &rng)
                .map_err(|_| anyhow!("invalid PKCS#8 P-256 key in {}", key_path.display()))?;
            return Ok(Delivery::Direct(Arc::new(Signer {
                key_id: kid,
                team_id: tid,
                bundle_id,
                key_pair,
                rng,
                cached_jwt: Mutex::new(None),
            })));
        }
        (Some(_), None) | (None, Some(_)) => {
            bail!("both YARD_APNS_KEY_ID and YARD_APNS_TEAM_ID must be set for direct APNs");
        }
        (None, None) => {}
    }

    // 2. Stateless E2E push relay (env override -> apns.json -> built-in default).
    let raw_relay = env_relay
        .or_else(|| file_cfg.and_then(|f| f.relay_url))
        .or_else(|| (!DEFAULT_RELAY_URL.is_empty()).then(|| DEFAULT_RELAY_URL.to_string()));
    if let Some(url) = raw_relay {
        let trimmed = url.trim().trim_end_matches('/');
        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("none") {
            return Ok(Delivery::None);
        }
        if !(trimmed.starts_with("https://") || trimmed.starts_with("http://127.0.0.1") || trimmed.starts_with("http://localhost")) {
            bail!("YARD_APNS_RELAY_URL must be an https:// URL");
        }
        return Ok(Delivery::Relay {
            url: trimmed.to_string(),
            bundle_id,
        });
    }

    Ok(Delivery::None)
}

fn env_nonempty(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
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

fn decode_public_key(raw: &str) -> Result<[u8; 32]> {
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(raw.trim())
        .or_else(|_| base64::engine::general_purpose::STANDARD.decode(raw.trim()))
        .context("invalid E2E public key base64")?;
    if bytes.len() != 32 {
        bail!("E2E public key must be 32 bytes (X25519), got {}", bytes.len());
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

fn normalize_public_key(raw: &str) -> Result<String> {
    let bytes = decode_public_key(raw)?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

/// Opaque hash for `apns-collapse-id` when E2E-encrypted so neither the relay
/// nor Apple sees raw session or approval IDs.
fn opaque_collapse_id(id: &str) -> String {
    if id.is_empty() {
        return String::new();
    }
    let hash = ring::digest::digest(&ring::digest::SHA256, id.as_bytes());
    let hex: String = hash.as_ref()[..12].iter().map(|b| format!("{b:02x}")).collect();
    format!("e2e-{hex}")
}

/// APNs requires `apns-collapse-id` to be <= 64 bytes.
fn clip_collapse_id(id: &str) -> String {
    let ascii: String = id.chars().filter(|c| c.is_ascii() && !c.is_ascii_control()).collect();
    if ascii.len() <= 64 {
        return ascii;
    }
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

    fn open_with_shared(
        shared: &[u8],
        peer_pub: &[u8; 32],
        wire_b64: &str,
    ) -> Result<Vec<u8>> {
        let raw = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(wire_b64)?;
        assert!(raw.len() > 1 + 32 + 12 + 16);
        assert_eq!(raw[0], E2E_VERSION);
        let mut eph_pub = [0u8; 32];
        eph_pub.copy_from_slice(&raw[1..33]);
        let mut nonce = [0u8; 12];
        nonce.copy_from_slice(&raw[33..45]);
        let aes_key = derive_e2e_key(shared, &eph_pub, peer_pub);
        let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &aes_key).unwrap());
        let mut buf = raw[45..].to_vec();
        let plain = key
            .open_in_place(Nonce::assume_unique_for_key(nonce), Aad::from(E2E_INFO), &mut buf)
            .map_err(|_| anyhow!("AES-256-GCM open failed"))?;
        Ok(plain.to_vec())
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
    fn e2e_envelope_hides_all_sensitive_fields_and_round_trips() {
        let shared = [0x42u8; 32];
        let eph_pub = [0x11u8; 32];
        let peer_pub = [0x22u8; 32];
        let nonce = [0x33u8; 12];
        let plaintext = br#"{"title":"Secret PR","body":"git push --force","yard":{"actionToken":"tok123"}}"#;
        let wire = seal_with_shared(&shared, &eph_pub, &peer_pub, nonce, plaintext).unwrap();
        let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&wire);
        assert!(!b64.contains("Secret"));
        assert!(!b64.contains("tok123"));
        let opened = open_with_shared(&shared, &peer_pub, &b64).unwrap();
        assert_eq!(opened, plaintext);

        // Test build_e2e_alert_envelope hides plaintext in the outer JSON.
        let rng = SystemRandom::new();
        let dev_priv = EphemeralPrivateKey::generate(&X25519, &rng).unwrap();
        let dev_pub = dev_priv.compute_public_key().unwrap();
        let dev_pub_b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(dev_pub.as_ref());
        let full = json!({
            "aps": {
                "alert": { "title": "Fix prod auth", "subtitle": "Needs approval", "body": "rm -rf /tmp/x" },
                "category": "YARD_APPROVAL",
                "thread-id": "s99",
                "badge": 2,
            },
            "yard": { "sessionId": "s99", "actionToken": "supersecret" },
        });
        let env = build_e2e_alert_envelope(&full, &dev_pub_b64, "time-sensitive").unwrap();
        let serialized = env.to_string();
        assert!(!serialized.contains("Fix prod auth"));
        assert!(!serialized.contains("rm -rf"));
        assert!(!serialized.contains("supersecret"));
        assert!(!serialized.contains("s99"));
        assert_eq!(env["aps"]["mutable-content"], 1);
        assert_eq!(env["aps"]["badge"], 2);
        assert!(env["e2e"].as_str().is_some_and(|s| s.len() > 80));
    }

    #[test]
    fn cross_language_fixed_vector_matches_swift_cryptokit() {
        // Deterministic RFC 7748 X25519 test vector keys so NotificationsTests.swift
        // verifies byte-for-byte interoperability with Swift CryptoKit:
        // eph_priv  = 77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a
        // eph_pub   = 8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a
        // peer_priv = 5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb
        // peer_pub  = de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f
        // shared    = 4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742
        let hex32 = |s: &str| -> [u8; 32] {
            let mut out = [0u8; 32];
            for i in 0..32 {
                out[i] = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).unwrap();
            }
            out
        };
        let eph_pub = hex32("8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a");
        let peer_pub = hex32("de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f");
        let shared = hex32("4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742");
        let nonce = [1u8, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
        let plaintext = br#"{"title":"Switchyard E2E","body":"Allow git push?"}"#;
        let wire = seal_with_shared(&shared, &eph_pub, &peer_pub, nonce, plaintext).unwrap();
        let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&wire);
        // Verified round-trip here and pinned verbatim in NotificationsTests.swift.
        let opened = open_with_shared(&shared, &peer_pub, &b64).unwrap();
        assert_eq!(opened, plaintext);
        assert_eq!(
            b64,
            "AYUg8AmJMKdUdIt93LQ-91oNvzoNJjga9OukqY6qm05qAQIDBAUGBwgJCgsM5ve24dQYbVmciGuzZIATejEL5d6UZnWAanQwXjz6fdaQWmlZ1AhrPZqD9uNOXSXsIVCWkXFVJDNQ2lrlGJ_aPE2qNQ"
        );
    }

    #[test]
    fn normalizes_and_validates_device_tokens_and_public_keys() {
        let hex = "ab".repeat(32);
        assert_eq!(normalize_token(&format!("<{} >", hex.to_uppercase())).unwrap(), hex);
        assert!(normalize_token("not-hex").is_err());
        assert!(normalize_token("abcd").is_err());

        let pk = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode([7u8; 32]);
        assert_eq!(normalize_public_key(&pk).unwrap(), pk);
        assert!(normalize_public_key("too-short").is_err());
    }

    #[test]
    fn clips_and_hashes_collapse_ids_within_apns_limit() {
        let long = format!("approval:{}", "x".repeat(90));
        let clipped = clip_collapse_id(&long);
        assert!(clipped.len() <= 64);
        assert_eq!(clipped, clip_collapse_id(&long));

        let opaque = opaque_collapse_id("approval:secret-req-123");
        assert!(opaque.starts_with("e2e-"));
        assert!(!opaque.contains("secret"));
        assert_eq!(opaque.len(), 28);
    }

    #[test]
    fn registers_deduplicates_and_unregisters_devices() {
        let dir = std::env::temp_dir().join(format!("yard-apns-test-{}", crate::state::now_ms()));
        let apns = Apns::load(dir.clone());
        let tok1 = "11".repeat(32);
        let tok2 = "22".repeat(32);
        let pk = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode([9u8; 32]);
        apns.register(PushDevice {
            device_id: "d1".into(),
            device_name: "Giovani's iPhone".into(),
            token: tok1,
            env: "production".into(),
            bundle_id: None,
            public_key: Some(pk.clone()),
            updated_at: 0,
        })
        .unwrap();
        apns.register(PushDevice {
            device_id: "d1".into(),
            device_name: "Giovani's iPhone".into(),
            token: tok2,
            env: "production".into(),
            bundle_id: None,
            public_key: Some(pk),
            updated_at: 0,
        })
        .unwrap();
        assert_eq!(apns.status()["deviceCount"], 1);
        assert_eq!(apns.status()["e2e"], true);
        assert!(apns.unregister("d1").unwrap());
        assert_eq!(apns.status()["deviceCount"], 0);
        let _ = std::fs::remove_dir_all(dir);
    }
}
