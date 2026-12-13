/**
 * 上游模型令牌（key）的**代理**读写。
 *
 * 画布自己不持有任何模型上游令牌：真正调用上游的是 API 站（provider）。香蕉这类
 * 模型想在后台单独换一把更贵更稳的令牌，就必须由 provider 保存和使用，画布只是
 * 让运营在 `/admin/ops` 里直接填。
 *
 * 因此这里是一条**服务端**转发：浏览器 → 画布 API → provider 后台。密钥只在画布
 * 服务进程里，永远不下发浏览器；浏览器发的仍然是画布自己的运营密钥。
 *
 * 设计约束：
 * - provider 后台没配密钥 / 不是托管链路 → 整个面 404（与其它运营端点一致）；
 * - 明文只进不出：读取只回「是否配置 + 末四位」；
 * - provider 不可达时如实报错，绝不假装保存成功（配置是运营以为生效了才危险）。
 */

export type UpstreamKeyStatus = {
  configured: boolean;
  /** 令牌末尾四位；用于确认「配的是哪一把」。 */
  hint: string | null;
  note: string | null;
  updatedAt: string | null;
};

export type UpstreamKeySnapshot = {
  models: Record<string, UpstreamKeyStatus>;
  /** 全站默认令牌是否可用（不可用时所有模型都跑不起来）。 */
  defaultConfigured: boolean;
  defaultHint: string | null;
  catalogVersion: string | null;
  catalogStale: boolean | null;
};

export type UpstreamKeyProbeResult = {
  usable: boolean;
  hasModel: boolean;
  modelCount: number;
  status: number;
  hint: string | null;
  error: string | null;
};

/** 运营提交的一行改动；`null`/空串表示取消覆盖并回落到全站默认。 */
export type UpstreamKeyPatch = Record<string, { key: string; note?: string } | null>;

export interface UpstreamKeyStore {
  load(): Promise<UpstreamKeySnapshot>;
  save(patch: UpstreamKeyPatch): Promise<UpstreamKeySnapshot>;
  probe(model: string): Promise<UpstreamKeyProbeResult>;
}

export type RelayUpstreamKeyStoreOptions = {
  /** 上游 API 站根地址（与生成链路同一个）。 */
  apiBaseUrl: string;
  /** 上游后台运营密钥；未配置时整个功能不可用。 */
  adminSecret: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

function errorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const error = record.error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === "string") return message;
  }
  const message = record.message;
  return typeof message === "string" ? message : null;
}

function asStatus(value: unknown): UpstreamKeyStatus {
  if (!value || typeof value !== "object") {
    return { configured: false, hint: null, note: null, updatedAt: null };
  }
  const record = value as Record<string, unknown>;
  return {
    configured: record.configured === true,
    hint: typeof record.hint === "string" ? record.hint : null,
    note: typeof record.note === "string" ? record.note : null,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : null,
  };
}

export class RelayUpstreamKeyStore implements UpstreamKeyStore {
  private readonly origin: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: RelayUpstreamKeyStoreOptions) {
    const base = new URL(options.apiBaseUrl);
    if (base.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(base.hostname)) {
      throw new Error("Upstream admin URL must use HTTPS");
    }
    this.origin = base.origin;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  private async request(path: string, init: { method: string; body?: unknown }): Promise<unknown> {
    // Hono 不把 `/` 当根路由，拼尾斜杠会 404——只有子路径才拼。
    const url = `${this.origin}/api/admin/image-upstream-keys${path === "/" ? "" : path}`;
    const response = await this.fetchImpl(url, {
      method: init.method,
      headers: {
        "X-Admin-Secret": this.options.adminSecret,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(this.timeoutMs),
    }).catch((error: unknown) => {
      // 网络层失败必须变成可读错误：运维看到的是「上游后台连不上」，不是 500。
      throw new Error(
        `上游后台连接失败：${error instanceof Error ? error.message : String(error)}`,
      );
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      data?: unknown;
    } | null;
    if (!response.ok || payload?.ok === false) {
      const detail = errorMessage(payload) ?? `HTTP ${response.status}`;
      const failure = new Error(`上游后台返回：${detail}`);
      (failure as Error & { status?: number }).status = response.status;
      throw failure;
    }
    return payload?.data;
  }

  async load(): Promise<UpstreamKeySnapshot> {
    const data = (await this.request("/", { method: "GET" })) as Record<string, unknown> | null;
    return this.normalize(data);
  }

  async save(patch: UpstreamKeyPatch): Promise<UpstreamKeySnapshot> {
    const data = (await this.request("/", { method: "PUT", body: { models: patch } })) as Record<
      string,
      unknown
    > | null;
    return this.normalize(data);
  }

  async probe(model: string): Promise<UpstreamKeyProbeResult> {
    const data = (await this.request("/probe", { method: "POST", body: { model } })) as Record<
      string,
      unknown
    > | null;
    const record = data ?? {};
    return {
      usable: record.usable === true,
      hasModel: record.hasModel === true,
      modelCount: typeof record.modelCount === "number" ? record.modelCount : 0,
      status: typeof record.status === "number" ? record.status : 0,
      hint: typeof record.hint === "string" ? record.hint : null,
      error: typeof record.error === "string" ? record.error : null,
    };
  }

  private normalize(data: Record<string, unknown> | null): UpstreamKeySnapshot {
    const record = data ?? {};
    const models: Record<string, UpstreamKeyStatus> = {};
    const rawModels =
      record.models && typeof record.models === "object"
        ? (record.models as Record<string, unknown>)
        : {};
    for (const [id, value] of Object.entries(rawModels)) models[id] = asStatus(value);
    return {
      models,
      defaultConfigured: record.defaultConfigured === true,
      defaultHint: typeof record.defaultHint === "string" ? record.defaultHint : null,
      catalogVersion: typeof record.catalogVersion === "string" ? record.catalogVersion : null,
      catalogStale: typeof record.catalogStale === "boolean" ? record.catalogStale : null,
    };
  }
}
