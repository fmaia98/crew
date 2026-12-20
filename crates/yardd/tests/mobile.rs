mod common;
use common::Sandbox;
use serde_json::json;

#[tokio::test]
async fn a_phone_connection_updates_other_clients_and_survives_restart() {
    let sandbox = Sandbox::new("mobile");
    let daemon = sandbox.start_with(&[
        ("YARD_TESTFLIGHT_URL", "https://testflight.apple.com/join/AbCd1234"),
        ("YARD_ALLOW_ORIGIN", "https://yard.example.ts.net,http://100.64.0.1:47717"),
    ]);
    let mut desktop = daemon.client().await;
    let snapshot = desktop.wait_for("snapshot", |m| m["op"] == "snapshot").await;
    assert_eq!(snapshot["mobile"]["configured"], false);
    assert_eq!(snapshot["mobile"]["testFlightUrl"], "https://testflight.apple.com/join/AbCd1234");
    // Only an address a phone can open is offered for its QR code.
    assert_eq!(snapshot["mobile"]["origins"], json!(["https://yard.example.ts.net"]));

    let mut phone = daemon.client().await;
    phone.send(json!({ "op": "mobile.connected", "device": "Test iPhone" })).await;
    let status = desktop.wait_for("phone connected", |m| m["op"] == "mobile.status").await;
    assert_eq!(status["mobile"]["configured"], true);
    assert_eq!(status["mobile"]["live"], json!(["Test iPhone"]));
    assert_eq!(status["mobile"]["devices"][0]["name"], "Test iPhone");
    // Saying so again on the same socket is the same phone, not a second one.
    phone.send(json!({ "op": "mobile.connected", "device": "Test iPhone" })).await;

    drop(phone);
    let status = desktop.wait_for("phone gone", |m| m["op"] == "mobile.status" && m["mobile"]["live"] == json!([])).await;
    assert!(status["mobile"]["devices"][0]["lastSeen"].as_u64().unwrap() > 0);
    assert_eq!(status["mobile"]["devices"].as_array().unwrap().len(), 1);
    drop(desktop);
    daemon.stop();

    let daemon = sandbox.start();
    let snapshot = daemon.client().await.wait_for("restored snapshot", |m| m["op"] == "snapshot").await;
    assert_eq!(snapshot["mobile"]["configured"], true);
    assert_eq!(snapshot["mobile"]["devices"][0]["name"], "Test iPhone");
    assert_eq!(snapshot["mobile"]["live"], json!([]));
}

#[tokio::test]
async fn push_registration_is_private_revocable_and_survives_reconnects() {
    use ring::{rand::SystemRandom, signature::{EcdsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING}};
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    let sandbox = Sandbox::new("push-register");
    let key = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new()).unwrap();
    let path = sandbox.root.join("AuthKey_TESTKEY123.p8");
    fs::write(&path, pem::encode(&pem::Pem::new("PRIVATE KEY", key.as_ref()))).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    fs::write(sandbox.data().join("apns.json"), json!({"teamId":"TESTTEAM12","keyPath":path}).to_string()).unwrap();
    let daemon = sandbox.start();
    let mut phone = daemon.client().await;
    let snapshot = phone.wait_for("snapshot", |m| m["op"] == "snapshot").await;
    assert_eq!(snapshot["mobile"]["push"], true);
    let install = "aa405522-8164-47b8-9760-7833d7f2040f";
    let token = "ab".repeat(32);
    let register = json!({"op":"mobile.push","registration":install,"token":token});
    phone.send(register.clone()).await;
    let error = phone.wait_for("phones only", |m| m["op"] == "error").await;
    assert!(!error.to_string().contains(&token));
    phone.send(json!({"op":"mobile.connected","device":"TEST-Phone"})).await;
    phone.send(register.clone()).await;
    let ack = phone.wait_for("subscribed", |m| m["op"]=="mobile.push" && m["enabled"]==true).await;
    assert!(!ack.to_string().contains(&token));
    let file = sandbox.data().join("push-devices.json");
    assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
    assert!(fs::read_to_string(&file).unwrap().contains(&token));
    let mut desktop = daemon.client().await;
    let visible = desktop.wait_for("snapshot", |m| m["op"]=="snapshot").await.to_string();
    assert!(!visible.contains(&token) && !visible.contains(install) && !visible.contains("keyPath"));
    assert!(!fs::read_to_string(sandbox.data().join("mobile.json")).unwrap().contains(&token));
    drop(phone);
    drop(desktop);
    daemon.stop();

    let daemon = sandbox.start();
    let mut phone = daemon.client().await;
    phone.send(json!({"op":"mobile.connected","device":"TEST-Phone"})).await;
    phone.send(json!({"op":"mobile.push","registration":install,"token":"bad"})).await;
    phone.wait_for("invalid token refused", |m| m["op"]=="error" && m["for"]=="mobile.push").await;
    assert!(fs::read_to_string(&file).unwrap().contains(&token));
    let mut rotate = register;
    rotate["token"] = json!("cd".repeat(32));
    phone.send(rotate).await;
    phone.wait_for("rotated", |m| m["op"]=="mobile.push" && m["enabled"]==true).await;
    assert!(!fs::read_to_string(&file).unwrap().contains(&token));
    phone.send(json!({"op":"mobile.push","registration":install,"token":null})).await;
    phone.wait_for("removed", |m| m["op"]=="mobile.push" && m["enabled"]==false).await;
    assert!(!fs::read_to_string(file).unwrap().contains(install));
}
