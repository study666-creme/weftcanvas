/**
 * 画布「站内变动」客户端。
 *
 * 服务端每次响应前都会先把当前模型目录与上一份快照做 diff，所以这里拿到的
 * 永远是最新时间线（模型上下架 / 调价自动生成，公告读时合并）。前端只做
 * 缓存、未读计算和筛选，不自己推断变更。
 */

export type SiteChangeKind = "model" | "price" | "notice";

export type SiteChangeEntry = {
  id: string;
  kind: SiteChangeKind;
  title: string;
  detail: string;
  at: string;
  badge?: string;
  modelId?: string;
  level?: "info" | "important";
  pinned?: boolean;
};

export type SiteChangesPayload = {
  entries: SiteChangeEntry[];
  catalogVersion: string;
  pricingVersion: string;
  capturedAt: string;
};

const ENDPOINT = "/api/v1/site-changes";

function normalizeEntry(value: unknown): SiteChangeEntry | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.title !== "string") return null;
  const kind = record.kind;
  if (kind !== "model" && kind !== "price" && kind !== "notice") return null;
  const at = typeof record.at === "string" ? record.at : "";
  if (!at || Number.isNaN(Date.parse(at))) return null;
  return {
    id: record.id,
    kind,
    title: record.title,
    detail: typeof record.detail === "string" ? record.detail : "",
    at,
    ...(typeof record.badge === "string" ? { badge: record.badge } : {}),
    ...(typeof record.modelId === "string" ? { modelId: record.modelId } : {}),
    ...(record.level === "info" || record.level === "important" ? { level: record.level } : {}),
    ...(record.pinned === true ? { pinned: true } : {}),
  };
}

export async function fetchSiteChanges(signal?: AbortSignal): Promise<SiteChangesPayload> {
  const response = await fetch(ENDPOINT, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`站内变动读取失败 (${response.status})`);
  const body: unknown = await response.json();
  const data =
    body && typeof body === "object" && "data" in body
      ? (body as { data?: Record<string, unknown> }).data
      : null;
  const rawEntries = data && Array.isArray(data.entries) ? data.entries : [];
  const entries = rawEntries
    .map(normalizeEntry)
    .filter((entry): entry is SiteChangeEntry => entry !== null)
    .slice(0, 200);
  return {
    entries,
    catalogVersion: typeof data?.catalogVersion === "string" ? data.catalogVersion : "",
    pricingVersion: typeof data?.pricingVersion === "string" ? data.pricingVersion : "",
    capturedAt: typeof data?.capturedAt === "string" ? data.capturedAt : "",
  };
}
