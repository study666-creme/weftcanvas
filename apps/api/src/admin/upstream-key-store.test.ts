import { describe, expect, it } from "vitest";

import { createApiApp } from "../app.js";
import type { UpstreamKeySnapshot, UpstreamKeyStore } from "./upstream-key-store.js";
import { RelayUpstreamKeyStore } from "./upstream-key-store.js";

const SECRET = "ops-secret";

const EMPTY: UpstreamKeySnapshot = {
  models: {},
  defaultConfigured: true,
  defaultHint: "wxyz",
  catalogVersion: "cat-1",
  catalogStale: false,
};

function appWith(upstreamKeys: UpstreamKeyStore | undefined, secret = SECRET) {
  return createApiApp({
    catalog: {
      getCatalog: async () => {
        throw new Error("unused");
      },
    },
    quotes: {
      createQuote: async () => {
        throw new Error("unused");
      },
    },
    ...(secret ? { opsAdminSecret: secret } : {}),
    ...(upstreamKeys ? { upstreamKeys } : {}),
  });
}

/** 记录调用，并按 provider 的语义返回脱敏状态。 */
function fakeStore() {
  const saves: unknown[] = [];
  const probes: string[] = [];
  const store: UpstreamKeyStore = {
    load: async () => EMPTY,
    save: async (patch) => {
      saves.push(patch);
      return {
        ...EMPTY,
        models: {
          "nano-banana-2": { configured: true, hint: "abcd", note: null, updatedAt: null },
        },
      };
    },
    probe: async (model) => {
      probes.push(model);
      return {
        usable: true,
        hasModel: true,
        modelCount: 3,
        status: 200,
        hint: "abcd",
        error: null,
      };
    },
  };
  return { store, saves, probes };
}

describe("upstream key proxy routes", () => {
  it("404s when no upstream key store is configured", async () => {
    const app = appWith(undefined);
    const response = await app.request("http://localhost/api/v1/admin/upstream-keys", {
      headers: { "x-canvas-ops-secret": SECRET },
    });
    expect(response.status).toBe(404);
  });

  it("404s for a wrong ops secret", async () => {
    const { store } = fakeStore();
    const app = appWith(store);
    const response = await app.request("http://localhost/api/v1/admin/upstream-keys", {
      headers: { "x-canvas-ops-secret": "wrong" },
    });
    expect(response.status).toBe(404);
  });

  it("returns the redacted snapshot on GET", async () => {
    const { store } = fakeStore();
    const app = appWith(store);
    const response = await app.request("http://localhost/api/v1/admin/upstream-keys", {
      headers: { "x-canvas-ops-secret": SECRET },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: UpstreamKeySnapshot };
    expect(body.data.defaultHint).toBe("wxyz");
    expect(body.data.models).toEqual({});
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("forwards a set and a clear in one PUT", async () => {
    const { store, saves } = fakeStore();
    const app = appWith(store);
    const response = await app.request("http://localhost/api/v1/admin/upstream-keys", {
      method: "PUT",
      headers: { "x-canvas-ops-secret": SECRET, "Content-Type": "application/json" },
      body: JSON.stringify({
        models: {
          "nano-banana-2": { key: "sk-new-key" },
          "nano-banana-pro": null,
        },
      }),
    });
    expect(response.status).toBe(200);
    expect(saves).toEqual([{ "nano-banana-2": { key: "sk-new-key" }, "nano-banana-pro": null }]);
    const body = (await response.json()) as { data: UpstreamKeySnapshot };
    // 响应里只有末四位，绝不能出现明文。
    expect(JSON.stringify(body)).not.toContain("sk-new-key");
    expect(body.data.models["nano-banana-2"].hint).toBe("abcd");
  });

  it("treats an empty string as a clear", async () => {
    const { store, saves } = fakeStore();
    const app = appWith(store);
    await app.request("http://localhost/api/v1/admin/upstream-keys", {
      method: "PUT",
      headers: { "x-canvas-ops-secret": SECRET, "Content-Type": "application/json" },
      body: JSON.stringify({ models: { "nano-banana-2": "" } }),
    });
    expect(saves).toEqual([{ "nano-banana-2": null }]);
  });

  it("rejects a non-object body", async () => {
    const { store, saves } = fakeStore();
    const app = appWith(store);
    const response = await app.request("http://localhost/api/v1/admin/upstream-keys", {
      method: "PUT",
      headers: { "x-canvas-ops-secret": SECRET, "Content-Type": "application/json" },
      body: JSON.stringify([]),
    });
    expect(response.status).toBe(422);
    expect(saves).toEqual([]);
  });

  it("probes a model without writing anything", async () => {
    const { store, probes, saves } = fakeStore();
    const app = appWith(store);
    const response = await app.request("http://localhost/api/v1/admin/upstream-keys/probe", {
      method: "POST",
      headers: { "x-canvas-ops-secret": SECRET, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "nano-banana-2" }),
    });
    expect(response.status).toBe(200);
    expect(probes).toEqual(["nano-banana-2"]);
    expect(saves).toEqual([]);
  });

  it("requires a model for the probe", async () => {
    const { store, probes } = fakeStore();
    const app = appWith(store);
    const response = await app.request("http://localhost/api/v1/admin/upstream-keys/probe", {
      method: "POST",
      headers: { "x-canvas-ops-secret": SECRET, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(422);
    expect(probes).toEqual([]);
  });
});

describe("RelayUpstreamKeyStore", () => {
  function storeWith(fetchImpl: typeof fetch) {
    return new RelayUpstreamKeyStore({
      apiBaseUrl: "https://relay.test",
      adminSecret: "relay-secret",
      fetchImpl,
    });
  }

  it("sends the admin secret server-side and never the browser secret", async () => {
    const calls: Array<{ url: string; headers: unknown }> = [];
    const store = storeWith((async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: init?.headers });
      return new Response(
        JSON.stringify({ ok: true, data: { models: {}, defaultConfigured: true } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch);

    await store.load();
    expect(calls[0].url).toBe("https://relay.test/api/admin/image-upstream-keys");
    expect(calls[0].headers).toMatchObject({ "X-Admin-Secret": "relay-secret" });
  });

  it("surfaces a provider error message instead of a bare status", async () => {
    const store = storeWith(
      (async () =>
        new Response(
          JSON.stringify({ ok: false, error: { code: "UNAUTHORIZED", message: "管理员密钥无效" } }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    );
    await expect(store.load()).rejects.toThrow("管理员密钥无效");
  });

  it("turns a network failure into a readable message", async () => {
    const store = storeWith((async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch);
    await expect(store.load()).rejects.toThrow("上游后台连接失败");
  });

  it("normalizes a probe payload", async () => {
    const store = storeWith(
      (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              usable: true,
              hasModel: false,
              modelCount: 0,
              status: 200,
              hint: "abcd",
              error: null,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    );
    expect(await store.probe("nano-banana-2")).toMatchObject({
      usable: true,
      hasModel: false,
      hint: "abcd",
    });
  });

  it("refuses a plaintext http relay origin", () => {
    expect(
      () =>
        new RelayUpstreamKeyStore({
          apiBaseUrl: "http://relay.example.com",
          adminSecret: "x",
        }),
    ).toThrow(/HTTPS/);
  });
});
