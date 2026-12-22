import { beforeEach, describe, expect, test } from "bun:test";
import { handleRequest, resetStateForTests, signApnsJwt, validatePushRequest, type Env } from "./index";

async function generateTestEnv(): Promise<{ env: Env; pubKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  let bin = "";
  for (let i = 0; i < pkcs8.length; i++) bin += String.fromCharCode(pkcs8[i]);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----\n`;
  return {
    env: {
      APNS_KEY_ID: "KID1234567",
      APNS_TEAM_ID: "827UMZ89C2",
      APNS_PRIVATE_KEY: pem,
      APNS_BUNDLE_ID: "sh.giovani.switchyard.mobile",
    },
    pubKey: pair.publicKey,
  };
}

function validE2eBody(overrides: Record<string, unknown> = {}) {
  return {
    token: "ab".repeat(32),
    env: "production",
    pushType: "alert",
    priority: 10,
    collapseId: "e2e-0123456789abcdef01234567",
    payload: {
      aps: {
        "mutable-content": 1,
        alert: { title: "Switchyard", body: "New update" },
        sound: "default",
        badge: 1,
      },
      e2e: "A".repeat(120),
    },
    ...overrides,
  };
}

beforeEach(() => resetStateForTests());

describe("validatePushRequest (E2E enforcement)", () => {
  test("accepts valid E2E alert and background dismiss envelopes", () => {
    expect(validatePushRequest(validE2eBody()).ok).toBe(true);
    const bg = validE2eBody({
      pushType: "background",
      priority: 5,
      collapseId: undefined,
      payload: {
        aps: { "content-available": 1, badge: 0 },
        e2e: "B".repeat(100),
      },
    });
    expect(validatePushRequest(bg).ok).toBe(true);
  });

  test("rejects plaintext payloads or custom outer alert text", () => {
    const noE2e = validE2eBody({
      payload: { aps: { "mutable-content": 1, alert: { title: "Switchyard", body: "New update" } } },
    });
    expect(validatePushRequest(noE2e).ok).toBe(false);

    const withYard = validE2eBody({
      payload: {
        aps: { "mutable-content": 1, alert: { title: "Switchyard", body: "New update" } },
        e2e: "A".repeat(120),
        yard: { sessionId: "s1" },
      },
    });
    expect(validatePushRequest(withYard).ok).toBe(false);

    const customOuter = validE2eBody({
      payload: {
        aps: { "mutable-content": 1, alert: { title: "Leaked PR title", body: "New update" } },
        e2e: "A".repeat(120),
      },
    });
    expect(validatePushRequest(customOuter).ok).toBe(false);
  });
});

describe("handleRequest", () => {
  test("signs a verifiable ES256 JWT and forwards opaque E2E payload to APNs", async () => {
    const { env, pubKey } = await generateTestEnv();
    const jwt = await signApnsJwt(env, 1_700_000_000);
    const [h, c, s] = jwt.split(".");
    const sigBin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    const sigBytes = Uint8Array.from(sigBin, (ch) => ch.charCodeAt(0));
    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pubKey,
      sigBytes,
      new TextEncoder().encode(`${h}.${c}`),
    );
    expect(verified).toBe(true);

    let forwarded: { url: string; headers: Record<string, string>; body: string } | null = null;
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      forwarded = {
        url: String(input),
        headers: init?.headers as Record<string, string>,
        body: String(init?.body ?? ""),
      };
      return new Response("", { status: 200 });
    }) as typeof fetch;

    const req = new Request("https://push.test/v1/push", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validE2eBody()),
    });
    const resp = await handleRequest(req, env, mockFetch, 1_700_000_000_000);
    expect(resp.status).toBe(200);
    expect(forwarded!.url).toBe(`https://api.push.apple.com/3/device/${"ab".repeat(32)}`);
    expect(forwarded!.headers["apns-topic"]).toBe("sh.giovani.switchyard.mobile");
    expect(forwarded!.headers["apns-push-type"]).toBe("alert");
    expect(forwarded!.headers["apns-collapse-id"]).toBe("e2e-0123456789abcdef01234567");
    expect(forwarded!.headers.authorization.startsWith("bearer ")).toBe(true);
  });

  test("forwards APNs 410 Unregistered so yardd prunes stale tokens", async () => {
    const { env } = await generateTestEnv();
    const mockFetch = (async () => new Response(JSON.stringify({ reason: "Unregistered" }), { status: 410 })) as typeof fetch;
    const req = new Request("https://push.test/v1/push", {
      method: "POST",
      body: JSON.stringify(validE2eBody({ env: "sandbox" })),
    });
    const resp = await handleRequest(req, env, mockFetch, 1_700_000_000_000);
    expect(resp.status).toBe(410);
    expect(await resp.json()).toEqual({ ok: false, reason: "Unregistered" });
  });
});
