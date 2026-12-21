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

// Existing registrations remain private until this phone requests names.
#[derive(Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
enum Device {
    Private(String),
    Named { token: String },
}

impl Device {
    fn token(&self) -> &str {
        match self { Self::Private(t) | Self::Named { token: t } => t }
    }
}

type Devices = HashMap<String, Device>;

pub fn line(text: &str, limit: usize) -> String {
    text.split_whitespace().flat_map(|word| word.chars().chain([' ']))
        .filter(|c| !c.is_control()).take(limit).collect::<String>().trim_end().to_owned()
}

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
    title: &'static str,
    body: &'static str,
    source: String,
}

impl Notice {
    fn payload(&self, id: &str, device: &Device) -> Value {
        let show = matches!(device, Device::Named { .. });
        let mut alert = json!({"title":self.title, "body":self.body});
        if show && !self.source.is_empty() {
            alert["title"] = json!(self.source);
            alert["subtitle"] = json!(self.title);
        }
        json!({
            "aps":{"alert":alert,"sound":"default","thread-id":format!("{id}:{}", self.session)},
            "registration":id, "sessionHash":self.session
        })
    }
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
                devices.retain(|_, old| old.token() != t);
                let device = if msg["showNames"] == true {
                    Device::Named { token: t.clone() }
                } else { Device::Private(t.clone()) };
                devices.insert(id.into(), device);
            }
        })?;
        Ok(token.is_some())
    }

    pub fn observe(&self, sid: &str, event: &Value, source: impl FnOnce() -> String) {
        let (title, body) = match event["type"].as_str() {
            Some("approval_request") if event["kind"] == "question" =>
                ("Question for you", "Answer the question to continue."),
            Some("approval_request") if event["kind"] == "command" =>
                ("Command approval needed", "Review the command and allow or deny it."),
            Some("approval_request") if event["kind"] == "edit" =>
                ("Edit approval needed", "Review the changes and allow or deny them."),
            Some("approval_request") => ("Approval needed", "Review the request and allow or deny it."),
            Some("turn_completed") if event["status"] == "completed" =>
                ("Reply ready", "Result ready. No approval pending."),
            Some("turn_completed") if event["status"] == "failed" =>
                ("Task failed", "Open the conversation to review the error and retry."),
            Some("fatal") => ("Session stopped", "Check the error before continuing."),
            _ => return,
        };
        let devices = self.registry.devices.lock().unwrap().clone();
        if devices.is_empty() { return; }
        // A remote session id can include a host name. Match on the phone.
        let session = STANDARD.encode(digest::digest(&digest::SHA256, sid.as_bytes()));
        let source = if devices.values().any(|d| matches!(d, Device::Named { .. })) {
            line(&source(), 70)
        } else { String::new() };
        if self.queue.try_send(Notice { devices, session, title, body, source }).is_err() {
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
            for (id, device) in &notice.devices {
                let token = device.token();
                for attempt in 0..2 {
                    if registry.devices.lock().unwrap().get(id) != Some(device) { break; }
                    let now = (now_nanos() / 1_000_000_000) as u64;
                    let Ok(jwt) = self.bearer(now) else { eprintln!("yardd: push signing failed"); break };
                    let payload = notice.payload(id, device);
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
                        if registry.update(|devices| devices.retain(|k,v| k != id || v.token() != token)).is_err() {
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

    #[test]
    fn question_alert_asks_for_an_answer_instead_of_approval() {
        let (queue, mut notices) = mpsc::channel(1);
        let registry = Arc::new(Registry { file: PathBuf::new(), devices: Mutex::new(
            serde_json::from_value(json!({"phone":"ab".repeat(32)})).unwrap()
        ) });
        let push = Push { registry, queue };
        push.observe("private-host~session", &json!({"type":"approval_request","kind":"question","title":"private question"}), || "private title".into());
        let notice = notices.try_recv().unwrap();
        assert_eq!(notice.session, "44s2qt9VHtT1pHhVg2EXWzaCGjHU61UaQtsE8+DUfe4=");
        assert_eq!(notice.body, "Answer the question to continue.");
    }

    #[test]
    fn names_are_per_device_and_never_include_replies_or_commands() {
        let (queue, mut rx) = mpsc::channel(3);
        let devices: Devices = serde_json::from_value(json!({
            "private":"ab".repeat(32), "rich":{"token":"cd".repeat(32)}
        })).unwrap();
        let registry = Arc::new(Registry { file: PathBuf::new(), devices: Mutex::new(devices.clone()) });
        let push = Push { registry, queue };
        for event in [json!({"type":"assistant_message","text":"secret reply"}),
                      json!({"type":"turn_completed","status":"completed","text":"secret reply"}),
                      json!({"type":"approval_request","detail":"secret command"}),
                      json!({"type":"turn_completed","status":"failed"})] {
            push.observe("remote~chat", &event, || "Engineer".into());
        }
        for title in ["Reply ready", "Approval needed", "Task failed"] {
            let n = rx.try_recv().unwrap();
            let private = n.payload("private", &devices["private"]);
            let rich = n.payload("rich", &devices["rich"]);
            assert_eq!(private["aps"]["alert"]["title"], title);
            assert!(!private.to_string().contains("Engineer") && !private.to_string().contains("secret"));
            assert_eq!(rich["aps"]["alert"]["title"], "Engineer");
            assert_eq!(rich["aps"]["alert"]["subtitle"], title);
            assert_eq!(rich["aps"]["alert"]["body"], private["aps"]["alert"]["body"]);
            assert!(!rich.to_string().contains("secret") && !rich.to_string().contains("remote~chat"));
            assert_eq!(rich["sessionHash"], private["sessionHash"]);
            assert_ne!(rich["aps"]["thread-id"], private["aps"]["thread-id"]);
        }
    }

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
                let expired = payload["aps"]["alert"]["body"] == "Result ready. No approval pending.";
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
        push.observe(sid, &json!({"type":"turn_completed","status":"interrupted"}), || "private title".into());
        push.observe(sid, &json!({"type":"assistant_message","text":"secret reply"}), || "private title".into());
        push.observe(sid, &json!({"type":"approval_request","command":"secret command"}), || "private title".into());
        push.observe(sid, &json!({"type":"turn_completed","status":"completed"}), || "private title".into());
        push.observe(sid, &json!({"type":"fatal"}), || "private title".into());
        drop(push);
        tokio::time::timeout(Duration::from_secs(8), provider.run(&url, registry.clone(), rx)).await.unwrap();
        server.abort();
        for body in ["Review the request and allow or deny it.", "Result ready. No approval pending."] {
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
