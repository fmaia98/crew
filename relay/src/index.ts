// Stateless, E2E-only Apple Push Notification service (APNs) relay for Switchyard.
//
// Security properties:
// - Holds ONLY the Apple Developer team's APNs signing key (Worker secrets).
// - Stores nothing and logs no tokens or payloads.
// - Pins `apns-topic` strictly to `APNS_BUNDLE_ID` so it can never push to another app.
// - Refuses plaintext payloads: every push MUST carry an opaque `e2e` ciphertext
//   and must not include a plaintext `yard` object or custom outer alert text.
// - Per-token sliding-window rate limit guards Apple APNs against runaway clients.

export interface Env {
  APNS_KEY_ID: string;
  APNS_TEAM_ID: string;
  APNS_PRIVATE_KEY: string;
  APNS_BUNDLE_ID?: string;
  /** Optional override for tests. */
  APNS_ENDPOINT?: string;
}

const DEFAULT_BUNDLE_ID = "sh.giovani.switchyard.mobile";
const APNS_PROD = "https://api.push.apple.com";
const APNS_SANDBOX = "https://api.sandbox.push.apple.com";
const JWT_REFRESH_SECS = 45 * 60;
const MAX_BODY_BYTES = 6 * 1024;
const MAX_PAYLOAD_BYTES = 4096;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX = 120;

interface CachedJwt {
  keyId: string;
  teamId: string;
  issuedAt: number;
  token: string;
}

let cachedJwt: CachedJwt | null = null;
let cachedKey: { pem: string; key: CryptoKey } | null = null;
const rateBuckets = new Map<string, number[]>();

export function resetStateForTests() {
  cachedJwt = null;
  cachedKey = null;
  rateBuckets.clear();
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlText(text: string): string {
  return base64UrlEncode(new TextEncoder().encode(text));
}

function pemToDer(pem: string): ArrayBuffer {
  const body = pem
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("-----"))
    .join("");
  if (!body) throw new Error("empty APNs private key");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function importApnsKey(pem: string): Promise<CryptoKey> {
  if (cachedKey && cachedKey.pem === pem) return cachedKey.key;
  const der = pemToDer(pem);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  cachedKey = { pem, key };
  return key;
}

export async function signApnsJwt(env: Env, nowSecs = Math.floor(Date.now() / 1000)): Promise<string> {
  if (
    cachedJwt &&
    cachedJwt.keyId === env.APNS_KEY_ID &&
    cachedJwt.teamId === env.APNS_TEAM_ID &&
    nowSecs - cachedJwt.issuedAt < JWT_REFRESH_SECS
  ) {
    return cachedJwt.token;
  }
  const key = await importApnsKey(env.APNS_PRIVATE_KEY);
  const header = base64UrlText(JSON.stringify({ alg: "ES256", kid: env.APNS_KEY_ID }));
  const claims = base64UrlText(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: nowSecs }));
  const input = `${header}.${claims}`;
  // Web Crypto ECDSA produces raw IEEE P1363 (r || s, 64 bytes), which is the JWS ES256 format.
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(input)),
  );
  const token = `${input}.${base64UrlEncode(sig)}`;
  cachedJwt = { keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID, issuedAt: nowSecs, token };
  return token;
}

function allowRate(token: string, nowMs: number, limit = RATE_LIMIT_MAX): boolean {
  const cutoff = nowMs - RATE_LIMIT_WINDOW_MS;
  const times = (rateBuckets.get(token) ?? []).filter((t) => t > cutoff);
  if (times.length >= limit) {
    rateBuckets.set(token, times);
    return false;
  }
  times.push(nowMs);
  rateBuckets.set(token, times);
  // Keep isolate memory bounded if many distinct tokens pass through.
  if (rateBuckets.size > 10_000) {
    const oldest = rateBuckets.keys().next().value;
    if (oldest) rateBuckets.delete(oldest);
  }
  return true;
}

export interface PushRequest {
  token: string;
  env: "production" | "sandbox";
  pushType: "alert" | "background";
  priority: 5 | 10;
  collapseId?: string;
  payload: Record<string, unknown>;
}

export function validatePushRequest(raw: unknown): { ok: true; req: PushRequest; payloadJson: string } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "invalid JSON body" };
  }
  const obj = raw as Record<string, unknown>;
  const token = typeof obj.token === "string" ? obj.token.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{32,256}$/.test(token)) {
    return { ok: false, error: "invalid device token" };
  }
  const env = obj.env === "sandbox" ? "sandbox" : "production";
  const pushType = obj.pushType === "background" ? "background" : obj.pushType === "alert" ? "alert" : null;
  if (!pushType) return { ok: false, error: "pushType must be alert or background" };
  const priority = obj.priority === 5 ? 5 : 10;

  let collapseId: string | undefined;
  if (typeof obj.collapseId === "string" && obj.collapseId.length > 0) {
    if (obj.collapseId.length > 64 || !/^[\x21-\x7e]+$/.test(obj.collapseId)) {
      return { ok: false, error: "invalid collapseId" };
    }
    collapseId = obj.collapseId;
  }

  const payload = obj.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "missing payload" };
  }
  const p = payload as Record<string, unknown>;
  // Strict E2E enforcement: refuse plaintext pushes so the relay never handles sensitive content.
  if (typeof p.e2e !== "string" || p.e2e.length < 80 || !/^[A-Za-z0-9_-]+$/.test(p.e2e)) {
    return { ok: false, error: "E2E encrypted payload required (`e2e` field missing or invalid)" };
  }
  if ("yard" in p) {
    return { ok: false, error: "plaintext `yard` field is forbidden on the E2E relay" };
  }
  const aps = p.aps;
  if (!aps || typeof aps !== "object" || Array.isArray(aps)) {
    return { ok: false, error: "missing aps object" };
  }
  const apsObj = aps as Record<string, unknown>;
  if (pushType === "alert") {
    if (apsObj["mutable-content"] !== 1) {
      return { ok: false, error: "E2E alerts must set aps.mutable-content = 1" };
    }
    const alert = apsObj.alert as Record<string, unknown> | undefined;
    if (alert && (alert.title !== "Switchyard" || alert.body !== "New update" || "subtitle" in alert)) {
      return { ok: false, error: "outer alert must use the generic E2E placeholder" };
    }
  } else if (apsObj["content-available"] !== 1) {
    return { ok: false, error: "background pushes must set aps.content-available = 1" };
  }

  const payloadJson = JSON.stringify(p);
  if (new TextEncoder().encode(payloadJson).length > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: "payload exceeds APNs 4096-byte limit" };
  }

  return { ok: true, req: { token, env, pushType, priority, collapseId, payload: p }, payloadJson };
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...extraHeaders },
  });
}

export async function handleRequest(
  request: Request,
  env: Env,
  fetchFn: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return jsonResponse({ ok: true, e2eOnly: true, bundleId: env.APNS_BUNDLE_ID || DEFAULT_BUNDLE_ID });
  }
  if (request.method !== "POST" || url.pathname !== "/v1/push") {
    return jsonResponse({ ok: false, error: "not found" }, 404);
  }
  if (!env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_PRIVATE_KEY) {
    return jsonResponse({ ok: false, error: "relay APNs credentials not configured" }, 503);
  }

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: "request body too large" }, 413);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "invalid JSON" }, 400);
  }

  const check = validatePushRequest(parsed);
  if (!check.ok) {
    return jsonResponse({ ok: false, error: check.error }, 400);
  }
  const { req, payloadJson } = check;

  if (!allowRate(req.token, nowMs)) {
    return jsonResponse({ ok: false, error: "rate limit exceeded" }, 429, { "retry-after": "60" });
  }

  let jwt: string;
  try {
    jwt = await signApnsJwt(env, Math.floor(nowMs / 1000));
  } catch {
    return jsonResponse({ ok: false, error: "APNs signing failed" }, 500);
  }

  const base = env.APNS_ENDPOINT?.replace(/\/$/, "") || (req.env === "sandbox" ? APNS_SANDBOX : APNS_PROD);
  const headers: Record<string, string> = {
    authorization: `bearer ${jwt}`,
    "apns-topic": env.APNS_BUNDLE_ID || DEFAULT_BUNDLE_ID,
    "apns-push-type": req.pushType,
    "apns-priority": String(req.priority),
    "content-type": "application/json",
  };
  if (req.collapseId) {
    headers["apns-collapse-id"] = req.collapseId;
  }

  const apnsResp = await fetchFn(`${base}/3/device/${req.token}`, {
    method: "POST",
    headers,
    body: payloadJson,
  });

  if (apnsResp.ok) {
    return jsonResponse({ ok: true }, 200);
  }
  const respText = await apnsResp.text().catch(() => "");
  let reason = "";
  try {
    const j = JSON.parse(respText);
    if (typeof j.reason === "string") reason = j.reason;
  } catch {}
  return jsonResponse({ ok: false, reason: reason || `HTTP ${apnsResp.status}` }, apnsResp.status);
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
