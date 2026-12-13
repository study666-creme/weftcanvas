import type { ModelHealth } from "@weftcanvas/contracts";

import type { ModelHealthProvider } from "../catalog/model-health.js";
import type { OpsJobRow, OpsStore, OpsUserRow } from "./store.js";

export const OPS_WINDOW_HOURS = 24;
/** in-flight 任务超过这个时长没更新即视为积压（与告警共用同一口径）。 */
export const OPS_STALE_INFLIGHT_MS = 30 * 60_000;
/** 用户搜索词上限：够长到能贴完整邮箱，又不至于把整段查询塞进 ILIKE。 */
const OPS_USER_QUERY_MAX_LENGTH = 120;
/** 用户列表默认/最大条数。 */
const OPS_USER_LIMIT_DEFAULT = 50;
const OPS_USER_LIMIT_MAX = 200;

export type OpsCatalogStatus = {
  version: string | null;
  quoteAvailable: boolean;
  expiresAt: string | null;
};

/**
 * 托管生成任务（Prompt Hub）的只读行：客服/运营凭画布任务号找到上游任务号，
 * 再去中继站后台核对「成功了还是失败了」，并对照回执判断该不该补积分。
 * 只暴露任务元数据与结算回执，不带上游请求体、提示词或参考素材。
 */
export type OpsHostedJobRow = {
  id: string;
  ownerId: string;
  modelId: string;
  modelLabel: string;
  modality: string;
  status: string;
  errorCode: string | null;
  upstreamJobId: string | null;
  /** 上游回执里的实扣积分（不是报价）；没有回执时为 null。 */
  chargedCredits: number | null;
  /** 上游回执是否确认退款；没有回执时为 null。 */
  refunded: boolean | null;
  createdAt: string;
  updatedAt: string;
};

export type OpsOverview = {
  generatedAt: string;
  windowHours: number;
  users: number;
  projects: number;
  media: { count: number; bytes: number };
  jobs: {
    completed: number;
    failed: number;
    inFlight: number;
    staleInFlight: number;
    oldestInFlightUpdatedAt: string | null;
  };
  catalog: OpsCatalogStatus;
  modelHealth: Array<{ modelId: string; successRate: number; sampleCount: number }>;
};

export type CanvasOpsServiceDeps = {
  store: OpsStore;
  modelHealth?: ModelHealthProvider;
  readCatalogStatus: () => Promise<OpsCatalogStatus>;
  /** 托管任务源（私有 provider 提供）；未装配时后台显示为空，不伪造数据。 */
  listHostedJobs?: (limit: number) => Promise<OpsHostedJobRow[]>;
  now?: () => number;
};

/**
 * 画布运营后台的读侧服务：只读聚合（用户/项目/素材/任务/目录新鲜度/模型成功率），
 * 不做任何写操作。数据全部来自通用表，公开树自托管者同样可用。
 */
export class CanvasOpsService {
  private readonly now: () => number;

  constructor(private readonly deps: CanvasOpsServiceDeps) {
    this.now = deps.now ?? Date.now;
  }

  async overview(): Promise<OpsOverview> {
    const now = this.now();
    const sinceIso = new Date(now - OPS_WINDOW_HOURS * 3_600_000).toISOString();
    const staleBeforeIso = new Date(now - OPS_STALE_INFLIGHT_MS).toISOString();
    const [users, projects, media, jobs, health, catalog] = await Promise.all([
      this.deps.store.countUsers(),
      this.deps.store.countProjects(),
      this.deps.store.mediaTotals(),
      this.deps.store.jobCounts(sinceIso, staleBeforeIso),
      this.deps.modelHealth?.get() ?? Promise.resolve(new Map<string, ModelHealth>()),
      this.deps.readCatalogStatus().catch(() => ({
        version: null,
        quoteAvailable: false,
        expiresAt: null,
      })),
    ]);
    return {
      generatedAt: new Date(now).toISOString(),
      windowHours: OPS_WINDOW_HOURS,
      users,
      projects,
      media,
      jobs,
      catalog,
      modelHealth: [...health.entries()]
        .map(([modelId, stats]) => ({
          modelId,
          successRate: stats.successRate,
          sampleCount: stats.sampleCount,
        }))
        .sort((a, b) => b.sampleCount - a.sampleCount)
        .slice(0, 50),
    };
  }

  recentJobs(status: "failed" | "all", limit: number): Promise<OpsJobRow[]> {
    return this.deps.store.recentJobs(status, Math.min(Math.max(1, limit || 50), 200));
  }

  /**
   * 托管任务的后台读侧入口。provider 按更新时间倒序给最近 200 条，这里再按状态
   * 过滤后夹紧条数——「失败」筛选不会因为先取 20 条而漏掉更早的失败任务。
   */
  async hostedJobs(status: "failed" | "all", limit: number): Promise<OpsHostedJobRow[]> {
    const source = this.deps.listHostedJobs;
    if (!source) return [];
    const bounded = Math.min(Math.max(1, limit || 50), 200);
    const rows = await source(200);
    return rows.filter((row) => status === "all" || row.status === "failed").slice(0, bounded);
  }

  /**
   * 后台「用户」页的读侧入口：搜索词裁剪、条数夹紧、窗口口径固定在服务层，
   * store 只负责查询本身。
   */
  users(query: string, limit: number): Promise<{ total: number; users: OpsUserRow[] }> {
    const sinceIso = new Date(this.now() - OPS_WINDOW_HOURS * 3_600_000).toISOString();
    const bounded = Math.min(Math.max(1, limit || OPS_USER_LIMIT_DEFAULT), OPS_USER_LIMIT_MAX);
    return this.deps.store.recentUsers({
      query: (query ?? "").trim().slice(0, OPS_USER_QUERY_MAX_LENGTH),
      sinceIso,
      limit: bounded,
    });
  }
}
