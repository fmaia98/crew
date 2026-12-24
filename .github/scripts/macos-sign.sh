#!/bin/bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app="target/release/bundle/macos/Crew.app"
bin="$app/Contents/Resources/yard/bin"
sha="$(git rev-parse --short HEAD)"
tmp="${RUNNER_TEMP:-$(mktemp -d)}"

make_dmg() {
  stage="$tmp/dmg"
  rm -rf "$stage"
  mkdir -p "$stage"
  cp -R "$app" "$stage/"
  ln -s /Applications "$stage/Applications"
  for attempt in 1 2 3 4 5; do
    hdiutil create -volname Crew -srcfolder "$stage" -ov -format UDZO "$1" && return 0
    echo "hdiutil create failed (attempt $attempt), retrying"
    sleep $((attempt * 5))
  done
  return 1
}

if [ -z "${MACOS_CERTIFICATE:-}" ]; then
  echo "::warning::MACOS_CERTIFICATE is not set: ad-hoc signature, not notarized"
  codesign --force --deep --sign - "$app"
  make_dmg "Crew-$sha-unsigned.dmg"
  exit 0
fi

for v in MACOS_CERTIFICATE_PASSWORD MACOS_NOTARY_APPLE_ID MACOS_NOTARY_PASSWORD MACOS_TEAM_ID; do
  if [ -z "${!v:-}" ]; then
    echo "::error::$v is not set"
    exit 1
  fi
done

keychain="$tmp/signing.keychain-db"
kc_pass="$(uuidgen)"
trap 'security delete-keychain "$keychain" 2>/dev/null || true; rm -f "$tmp/cert.p12"' EXIT
security create-keychain -p "$kc_pass" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$kc_pass" "$keychain"
printf %s "$MACOS_CERTIFICATE" | base64 --decode > "$tmp/cert.p12"
security import "$tmp/cert.p12" -k "$keychain" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
rm -f "$tmp/cert.p12"
security set-key-partition-list -S apple-tool:,apple: -s -k "$kc_pass" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')

identity="$(security find-identity -v -p codesigning "$keychain" \
  | awk -F'"' '/Developer ID Application/ { print $2; exit }')"
if [ -z "$identity" ]; then
  echo "::error::The certificate holds no Developer ID Application identity"
  security find-identity -v -p codesigning "$keychain"
  exit 1
fi
echo "Signing as: $identity"

sign() { codesign --force --timestamp --options runtime --sign "$identity" "$@"; }

sign "$bin/yardd"
sign --entitlements "$here/bun-entitlements.plist" "$bin/yard-claude"
sign --entitlements "$here/app-entitlements.plist" "$app"
codesign --verify --deep --strict --verbose=2 "$app"

notarize() {
  out="$tmp/notary.json"
  xcrun notarytool submit "$1" \
    --apple-id "$MACOS_NOTARY_APPLE_ID" --password "$MACOS_NOTARY_PASSWORD" \
    --team-id "$MACOS_TEAM_ID" --wait --timeout 45m --output-format json | tee "$out"
  status="$(plutil -extract status raw -o - "$out")"
  if [ "$status" != Accepted ]; then
    id="$(plutil -extract id raw -o - "$out")"
    echo "::error::Notarization of $1 ended as $status"
    xcrun notarytool log "$id" \
      --apple-id "$MACOS_NOTARY_APPLE_ID" --password "$MACOS_NOTARY_PASSWORD" \
      --team-id "$MACOS_TEAM_ID" || true
    exit 1
  fi
}

ditto -c -k --keepParent "$app" "$tmp/Crew.zip"
notarize "$tmp/Crew.zip"
xcrun stapler staple "$app"

if [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' apps/desktop/src-tauri/tauri.conf.json)"
  COPYFILE_DISABLE=1 tar -czf Crew.app.tar.gz -C "$(dirname "$app")" Crew.app
  (cd apps/desktop && bunx tauri signer sign --app-version "$version" ../../Crew.app.tar.gz)
else
  echo "::warning::TAURI_SIGNING_PRIVATE_KEY is not set: no update package"
fi

dmg="Crew-$sha.dmg"
make_dmg "$dmg"
codesign --force --timestamp --sign "$identity" "$dmg"
notarize "$dmg"
xcrun stapler staple "$dmg"

spctl --assess --type execute --verbose=2 "$app"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
