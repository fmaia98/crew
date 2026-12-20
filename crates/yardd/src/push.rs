//! Optional production APNs sender on the hub the phone connects to. No
//! device tokens in the shared mobile status or in session logs.
use std::{
    collections::HashMap,
    fs, io::Write, os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf}, sync::{Arc, Mutex}, time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use ring::{digest, rand::SystemRandom, signature::{EcdsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING}};
use serde_json::{json, Value};
use tokio::sync::mpsc;

const APPLE: &str = "https://api.push.apple.com";
const TOPIC: &str = "sh.giovani.switchyard.mobile";

type Devices = HashMap<String, String>;

pub struct Push {
    registry: Arc<Registry>,
    queue: mpsc::Sender<Notice>,
}

struct Registry {
    file: PathBuf,
    devices: Mutex<Devices>,
}

struct Notice {
    devices: Devices,
    session: String,
    body: &'static str,
}

impl Registry {
    fn update(&self, change: impl FnOnce(&mut Devices)) -> Result<()> {
        let mut devices = self.devices.lock().unwrap();
        let mut next = devices.clone();
        change(&mut next);
        if *devices == next { return Ok(()); }
        ensure!(next.len() <= 32, "too many devices");
        // A stale or failed write must never expose a phone token.
        let tmp = self.file.with_extension(format!("{}.tmp", now_nanos()));
        let mut f = fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&tmp)?;
        f.write_all(&serde_json::to_vec(&next)?)?;
        f.sync_all()?;
        fs::rename(tmp, &self.file)?;
        *devices = next;
        Ok(())
    }
}

impl Push {
    pub fn load(data: &Path) -> Option<Self> {
        let config = data.join("apns.json");
        if !config.exists() { return None; }
        match Self::start(data, &config) {
            Ok(push) => Some(push),
            Err(_) => {
                eprintln!("yardd: push unavailable, check apns.json, private key permissions and push-devices.json");
                None
            }
        }
    }

    fn start(data: &Path, config: &Path) -> Result<Self> {
        let cfg: Value = serde_json::from_slice(&fs::read(config)?)?;
        let provider = Provider::new(cfg["teamId"].as_str().context("team")?, Path::new(cfg["keyPath"].as_str().context("key")?))?;
        let file = data.join("push-devices.json");
        let devices: Devices = if file.exists() { serde_json::from_slice(&fs::read(&file)?)? } else { HashMap::new() };
        let registry = Arc::new(Registry { file, devices: Mutex::new(devices) });
        let (queue, rx) = mpsc::channel(64);
        tokio::spawn(provider.run(APPLE, registry.clone(), rx));
        Ok(Self { registry, queue })
    }

    pub fn register(&self, msg: &Value) -> Result<bool> {
        let id = msg["registration"].as_str().context("registration")?;
        ensure!(id.len() == 36 && id.bytes().enumerate().all(|(i,b)| {
            if matches!(i, 8|13|18|23) { b == b'-' } else { b.is_ascii_hexdigit() }
        }), "bad registration");
        let token = match msg.get("token") {
            Some(Value::Null) => None,
            Some(Value::String(t)) if (32..=512).contains(&t.len()) && t.len() % 2 == 0
                && t.bytes().all(|b| b.is_ascii_hexdigit()) => Some(t.to_ascii_lowercase()),
            _ => anyhow::bail!("invalid token"),
        };
        self.registry.update(|devices| {
            devices.remove(id);
            if let Some(t) = &token {
                devices.retain(|_, old| old != t);
                devices.insert(id.into(), t.clone());
            }
        })?;
        Ok(token.is_some())
    }

    pub fn observe(&self, sid: &str, event: &Value) {
        let body = match event["type"].as_str() {
            Some("approval_request") => "A session needs your approval.",
            Some("turn_completed") if event["status"] == "completed" => "A turn finished.",
            Some("turn_completed") if event["status"] == "failed" => "A turn failed.",
            Some("fatal") => "A session stopped with an error.",
            _ => return,
        };
        let devices = self.registry.devices.lock().unwrap().clone();
        if devices.is_empty() { return; }
        // A remote session id can include a host name. Match on the phone.
        let session = STANDARD.encode(digest::digest(&digest::SHA256, sid.as_bytes()));
        if self.queue.try_send(Notice { devices, session, body }).is_err() {
            eprintln!("yardd: push queue full");
        }
    }
}

struct Provider {
    client: reqwest::Client,
    key: EcdsaKeyPair,
    kid: String,
    team: String,
    cached: Option<(u64, String)>,
}

fn now_nanos() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos()
}

impl Provider {
    fn new(team: &str, path: &Path) -> Result<Self> {
        let kid = path.file_stem().and_then(|s| s.to_str()).and_then(|s| s.strip_prefix("AuthKey_")).context("key id")?;
        for id in [team, kid] {
            ensure!(id.len() == 10 && id.bytes().all(|b| b.is_ascii_alphanumeric()), "invalid identifier");
        }
        ensure!(path.is_absolute() && path.metadata()?.permissions().mode() & 0o077 == 0, "key must be private");
        use rustls::pki_types::{pem::PemObject, PrivatePkcs8KeyDer};
        let der = PrivatePkcs8KeyDer::from_pem_file(path)?;
        let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, der.secret_pkcs8_der(), &SystemRandom::new())
            .map_err(|_| anyhow::anyhow!("invalid key"))?;
        crate::slack::crypto();
        let client = reqwest::Client::builder().http2_prior_knowledge().redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10)).build()?;
        Ok(Self { client, key, kid: kid.into(), team: team.into(), cached: None })
    }

    // Apple rate-limits provider token changes and expires tokens after an hour.
    fn bearer(&mut self, now: u64) -> Result<String> {
        if let Some((issued, jwt)) = &self.cached {
            if (*issued..*issued + 45 * 60).contains(&now) { return Ok(jwt.clone()); }
        }
        let header = URL_SAFE_NO_PAD.encode(json!({"alg":"ES256","kid":self.kid}).to_string());
        let claims = URL_SAFE_NO_PAD.encode(json!({"iss":self.team,"iat":now}).to_string());
        let unsigned = format!("{header}.{claims}");
        let signature = self.key.sign(&SystemRandom::new(), unsigned.as_bytes()).map_err(|_| anyhow::anyhow!("cannot sign"))?;
        let jwt = format!("{unsigned}.{}", URL_SAFE_NO_PAD.encode(signature));
        self.cached = Some((now, jwt.clone()));
        Ok(jwt)
    }

    async fn run(mut self, origin: &str, registry: Arc<Registry>, mut rx: mpsc::Receiver<Notice>) {
        while let Some(notice) = rx.recv().await {
            for (id, token) in notice.devices {
                for attempt in 0..2 {
                    if registry.devices.lock().unwrap().get(&id) != Some(&token) { break; }
                    let now = (now_nanos() / 1_000_000_000) as u64;
                    let Ok(jwt) = self.bearer(now) else { eprintln!("yardd: push signing failed"); break };
                    let payload = json!({
                        "aps":{"alert":{"title":"Crew","body":notice.body},"sound":"default"},
                        "registration":id, "sessionHash":notice.session
                    });
                    let result = self.client.post(format!("{origin}/3/device/{token}"))
                        .bearer_auth(jwt).header("apns-topic", TOPIC).header("apns-push-type","alert")
                        .header("apns-priority","10").header("apns-expiration",now+3600)
                        .header("content-type","application/json").body(payload.to_string()).send().await;
                    // reqwest errors include the URL (and therefore the token).
                    let Ok(response) = result else { eprintln!("yardd: push connection failed"); break };
                    let status = response.status().as_u16();
                    if status == 200 { break; }
                    if (status == 429 || status >= 500) && attempt == 0 {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        continue;
                    }
                    let body = response.bytes().await.unwrap_or_default();
                    let error = serde_json::from_slice::<Value>(&body).unwrap_or_default();
                    if status == 410 || (status == 400 && error["reason"] == "BadDeviceToken") {
                        // A replacement token may have arrived during the request.
                        if registry.update(|devices| devices.retain(|k,v| k != &id || v != &token)).is_err() {
                            eprintln!("yardd: cannot forget invalid push token");
                        }
                    } else {
                        eprintln!("yardd: Apple rejected push ({status})");
                    }
                    break;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{http::{HeaderMap, StatusCode, Version}, routing::post, Json, Router};
    use ring::signature::{KeyPair, UnparsedPublicKey, ECDSA_P256_SHA256_FIXED};

    #[tokio::test]
    async fn push_signs_http2_alerts_without_chat_content_and_retires_invalid_devices() {
        let dir = std::env::temp_dir().join(format!("crew-push-{}", now_nanos()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("AuthKey_TESTKEY123.p8");
        let key = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new()).unwrap();
        fs::write(&path, pem::encode(&pem::Pem::new("PRIVATE KEY", key.as_ref()))).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(Provider::new("TESTTEAM12", &path).is_err());
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let mut provider = Provider::new("TESTTEAM12", &path).unwrap();
        let public = provider.key.public_key().as_ref().to_vec();
        let first = provider.bearer(100).unwrap();
        assert_eq!(provider.bearer(200).unwrap(), first);
        assert_ne!(provider.bearer(3000).unwrap(), first);

        let token = "ab".repeat(32);
        let (tx, mut replies) = mpsc::unbounded_channel();
        let router = Router::new().route(&format!("/3/device/{token}"), post(
            move |v: Version, h: HeaderMap, Json(payload): Json<Value>| async move {
                let expired = payload["aps"]["alert"]["body"] == "A turn finished.";
                tx.send((v,h,payload)).unwrap();
                if expired { StatusCode::GONE } else { StatusCode::OK }
            }
        ));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let (queue, rx) = mpsc::channel(8);
        let registry = Arc::new(Registry { file: dir.join("devices.json"), devices: Mutex::default() });
        let push = Push { registry: registry.clone(), queue };
        let id = "aa405522-8164-47b8-9760-7833d7f2040f";
        push.register(&json!({"registration":id,"token":token})).unwrap();
        let sid = "private-host~session";
        push.observe(sid, &json!({"type":"turn_completed","status":"interrupted"}));
        push.observe(sid, &json!({"type":"assistant_message","text":"secret reply"}));
        push.observe(sid, &json!({"type":"approval_request","command":"secret command"}));
        push.observe(sid, &json!({"type":"turn_completed","status":"completed"}));
        push.observe(sid, &json!({"type":"fatal"}));
        drop(push);
        tokio::time::timeout(Duration::from_secs(8), provider.run(&url, registry.clone(), rx)).await.unwrap();
        server.abort();
        for body in ["A session needs your approval.", "A turn finished."] {
            let (version, headers, payload) = replies.try_recv().unwrap();
            assert_eq!(version, Version::HTTP_2);
            assert_eq!(headers["apns-topic"], TOPIC);
            assert_eq!(headers["apns-push-type"], "alert");
            let jwt = headers["authorization"].to_str().unwrap().strip_prefix("Bearer ").unwrap();
            let (signed, sig) = jwt.rsplit_once('.').unwrap();
            UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, &public)
                .verify(signed.as_bytes(), &URL_SAFE_NO_PAD.decode(sig).unwrap()).unwrap();
            let (header, claims) = signed.split_once('.').unwrap();
            let decode = |text| serde_json::from_slice::<Value>(&URL_SAFE_NO_PAD.decode(text).unwrap()).unwrap();
            assert_eq!(decode(header), json!({"alg":"ES256","kid":"TESTKEY123"}));
            assert_eq!(decode(claims)["iss"], "TESTTEAM12");
            assert_eq!(payload["aps"]["alert"]["body"], body);
            assert_eq!(payload["registration"], id);
            assert!(!payload.to_string().contains("secret") && !payload.to_string().contains("private-host"));
        }
        assert!(replies.try_recv().is_err());
        assert!(registry.devices.lock().unwrap().is_empty());
        for file in [path, registry.file.clone()] { fs::remove_file(file).unwrap(); }
        fs::remove_dir(dir).unwrap();
    }
}
