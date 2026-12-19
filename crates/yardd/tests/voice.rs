//! Settings, Voice: the spoken language and whisper model are chosen per
//! host and kept in the data folder, and a model from the catalogue is
//! fetched into the models folder (here from a local server standing in for
//! Hugging Face, `YARD_WHISPER_MODELS_URL`).

mod common;

use std::fs;

use common::*;
use serde_json::{json, Value};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

/// Serves `body` for any GET, as the model's file.
async fn model_server(body: Vec<u8>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut conn, _)) = listener.accept().await {
            let body = body.clone();
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let n = conn.read(&mut buf).await.unwrap_or(0);
                let path = String::from_utf8_lossy(&buf[..n]).split_whitespace().nth(1).unwrap_or("").to_string();
                let reply = if path == "/ggml-tiny-q5_1.bin" {
                    let mut head = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len()).into_bytes();
                    head.extend_from_slice(&body);
                    head
                } else {
                    b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_vec()
                };
                let _ = conn.write_all(&reply).await;
            });
        }
    });
    port
}

async fn status(client: &mut Client, msg: Value, r: &str) -> Value {
    let mut msg = msg;
    msg["ref"] = json!(r);
    let from = client.mark();
    client.send(msg).await;
    client.wait_after(from, r, |m| m["op"] == "voice.status" && m["ref"] == r).await
}

#[tokio::test]
async fn the_language_and_model_are_chosen_per_host_and_a_model_is_fetched() {
    let sandbox = Sandbox::new("voice");
    let whisper = sandbox.root.join("whisper");
    fs::create_dir_all(whisper.join("models")).unwrap();
    fs::write(whisper.join("models/ggml-base.en-q5_1.bin"), b"english").unwrap();
    let model = vec![7u8; 300_000];
    let port = model_server(model.clone()).await;
    let url = format!("http://127.0.0.1:{port}");
    let daemon = sandbox.start_with(&[("YARD_WHISPER_DIR", whisper.to_str().unwrap()), ("YARD_WHISPER_MODELS_URL", &url)]);
    let mut client = daemon.client().await;

    let first = status(&mut client, json!({ "op": "voice.status" }), "s1").await;
    let voice = &first["voice"];
    assert_eq!(voice["language"], "en", "{first}");
    assert_eq!(voice["fixed"], json!({ "language": false, "model": false }));
    let models = voice["models"].as_array().unwrap();
    let find = |list: &[Value], f: &str| list.iter().find(|m| m["file"] == f).cloned().unwrap_or(Value::Null);
    assert_eq!(find(models, "ggml-base.en-q5_1.bin")["installed"], true);
    assert_eq!(find(models, "ggml-base.en-q5_1.bin")["englishOnly"], true);
    assert_eq!(find(models, "ggml-large-v3-turbo-q5_0.bin")["installed"], false);

    // Portuguese: kept in the data folder, and the English-only model is
    // refused for it.
    let pt = status(&mut client, json!({ "op": "voice.configure", "language": "pt" }), "s2").await;
    assert_eq!(pt["voice"]["language"], "pt", "{pt}");
    assert!(pt.get("error").is_none(), "{pt}");
    // Even when the only installed file is English, it cannot be used for Portuguese.
    assert!(pt["voice"]["missing"].as_array().unwrap().iter().any(|v| v == "a whisper model"), "{pt}");
    let saved: Value = serde_json::from_str(&fs::read_to_string(sandbox.data().join("voice.json")).unwrap()).unwrap();
    assert_eq!(saved["language"], "pt");
    let refused = status(&mut client, json!({ "op": "voice.configure", "model": "ggml-base.en-q5_1.bin" }), "s3").await;
    assert!(refused["error"].as_str().unwrap().contains("English only"), "{refused}");
    let missing = status(&mut client, json!({ "op": "voice.configure", "model": "ggml-medium-q5_0.bin" }), "s4").await;
    assert!(missing["error"].as_str().unwrap().contains("not installed"), "{missing}");
    let bad = status(&mut client, json!({ "op": "voice.configure", "language": "português" }), "s5").await;
    assert!(bad["error"].is_string(), "{bad}");

    // Only catalogue files are fetched, and never a path.
    let outside = status(&mut client, json!({ "op": "voice.model.get", "model": "../../ggml-x.bin" }), "s6").await;
    assert!(outside["error"].is_string(), "{outside}");

    // The tiny model comes in whole and becomes the chosen one.
    let started = status(&mut client, json!({ "op": "voice.model.get", "model": "ggml-tiny-q5_1.bin" }), "s7").await;
    assert!(started.get("error").is_none(), "{started}");
    let mut n = 0;
    let done = loop {
        n += 1;
        let s = status(&mut client, json!({ "op": "voice.status" }), &format!("p{n}")).await;
        if s["voice"]["download"].is_null() {
            break s;
        }
        assert!(n < 200, "the download never finished: {s}");
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    };
    assert!(done["voice"]["downloadError"].is_null(), "{done}");
    assert_eq!(find(done["voice"]["models"].as_array().unwrap(), "ggml-tiny-q5_1.bin")["installed"], true);
    assert_eq!(fs::read(whisper.join("models/ggml-tiny-q5_1.bin")).unwrap(), model);
    assert!(!whisper.join("models/ggml-tiny-q5_1.bin.part").exists());
    let saved: Value = serde_json::from_str(&fs::read_to_string(sandbox.data().join("voice.json")).unwrap()).unwrap();
    assert_eq!(saved, json!({ "language": "pt", "model": "ggml-tiny-q5_1.bin" }));

    // A model the server does not have says why, and leaves nothing behind.
    let gone = status(&mut client, json!({ "op": "voice.model.get", "model": "ggml-small-q5_1.bin" }), "s8").await;
    assert!(gone.get("error").is_none(), "{gone}");
    let mut n = 0;
    let failed = loop {
        n += 1;
        let s = status(&mut client, json!({ "op": "voice.status" }), &format!("q{n}")).await;
        if s["voice"]["download"].is_null() {
            break s;
        }
        assert!(n < 200, "the download never ended: {s}");
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    };
    assert_eq!(failed["voice"]["downloadError"]["file"], "ggml-small-q5_1.bin", "{failed}");
    assert!(failed["voice"]["downloadError"]["error"].as_str().unwrap().contains("404"), "{failed}");
    assert!(!whisper.join("models/ggml-small-q5_1.bin.part").exists());

    daemon.stop();
}
