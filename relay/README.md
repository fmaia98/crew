# Switchyard E2E Push Relay

Stateless Cloudflare Worker that lets **every** Switchyard host (including
public TestFlight users on their own servers) deliver background iOS APNs
notifications without distributing the Apple Developer team's `.p8` key.

## Security & privacy

- **E2E-only:** Every request MUST contain an `e2e` ciphertext sealed to the
  recipient iPhone's X25519 Keychain public key (`X25519 + HKDF-SHA256 +
  AES-256-GCM`). The Worker refuses any plaintext `yard` object or custom outer
  alert text. Neither this relay nor Apple APNs ever sees session titles,
  commands, answers, errors, or action tokens.
- **Stateless:** Zero database, zero KV, zero payload logging.
- **Topic-pinned:** Always sends with `apns-topic: sh.giovani.switchyard.mobile`.
- **Rate-limited:** Caps pushes per device token per hour (`429` on burst).

## Deploy once (Cloudflare Workers free tier)

```sh
cd relay
wrangler secret put APNS_KEY_ID       # 10-char APNs Key ID
wrangler secret put APNS_TEAM_ID      # 10-char Apple Team ID (827UMZ89C2)
wrangler secret put APNS_PRIVATE_KEY  # contents of AuthKey_<KEY_ID>.p8
wrangler deploy
```

Then either:
- Set `YARD_APNS_RELAY_URL=https://<your-worker-url>` on any `yardd` host, **or**
- Set `DEFAULT_RELAY_URL` in `crates/yardd/src/apns.rs` so every Switchyard
  host gets zero-config E2E iPhone push out of the box (and self-hosters with
  their own `.p8` can still override locally).

## Test

```sh
cd relay && bun test
```
