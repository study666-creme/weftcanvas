import { create } from "zustand";

import {
  fetchSiteChanges,
  type SiteChangeEntry,
  type SiteChangesPayload,
} from "../lib/site-changes-client";

/**
 * 站内变动的会话内缓存 + 未读状态。
 *
 * - 轮询：mount 时拉一次，之后每 5 分钟一次，窗口重新获得焦点时补一次；
 *   接口很轻（服务端只是比快照），但没必要做成秒级。
 * - 未读：只存"上次点开面板看到的最后一条"，按时间点比较，不按条数存
 *   id 列表——公告过期/变更重排都不会产生幽灵未读。
 */

const SEEN_AT_KEY = "weftcanvas:site-changes:seen-at";
const POLL_INTERVAL_MS = 5 * 60 * 1000;

type SiteChangesState = {
  entries: SiteChangeEntry[];
  status: "idle" | "loading" | "ready" | "error";
  payload: SiteChangesPayload | null;
  error: string | null;
  seenAt: string;
  unread: number;
  refresh: () => Promise<void>;
  markAllSeen: () => void;
};

function readSeenAt(): string {
  try {
    return localStorage.getItem(SEEN_AT_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeSeenAt(value: string) {
  try {
    localStorage.setItem(SEEN_AT_KEY, value);
  } catch {
    // 隐私模式/存储禁用时忽略：未读角标可能在本次会话内不准，不影响功能。
  }
}

function countUnread(entries: SiteChangeEntry[], seenAt: string): number {
  const seen = Date.parse(seenAt);
  return entries.filter((entry) => Number.isNaN(seen) || Date.parse(entry.at) > seen).length;
}

let inflight: Promise<void> | null = null;

export const useSiteChangesStore = create<SiteChangesState>((set, get) => ({
  entries: [],
  status: "idle",
  payload: null,
  error: null,
  seenAt: typeof window === "undefined" ? "" : readSeenAt(),
  unread: 0,

  refresh: async () => {
    // 并发调用（顶栏 + 面板同时挂载）合并成一次请求。
    if (inflight) return inflight;
    set({ status: get().entries.length ? get().status : "loading", error: null });
    inflight = (async () => {
      try {
        const payload = await fetchSiteChanges();
        const seenAt = get().seenAt;
        set({
          entries: payload.entries,
          payload,
          status: "ready",
          error: null,
          unread: countUnread(payload.entries, seenAt),
        });
      } catch (cause) {
        set({
          status: get().entries.length ? get().status : "error",
          error: cause instanceof Error ? cause.message : "站内变动读取失败",
        });
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  },

  markAllSeen: () => {
    const entries = get().entries;
    const latest = entries.reduce(
      (max, entry) => (Date.parse(entry.at) > Date.parse(max) ? entry.at : max),
      entries[0]?.at ?? new Date().toISOString(),
    );
    writeSeenAt(latest);
    set({ seenAt: latest, unread: 0 });
  },
}));

let pollerStarted = false;

/** 顶栏挂载时调用一次：拉取 + 轮询 + 焦点补拉。返回清理函数。 */
export function startSiteChangesPolling(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const store = useSiteChangesStore.getState();
  void store.refresh();
  if (pollerStarted) return () => undefined;
  pollerStarted = true;

  const timer = window.setInterval(() => {
    if (document.visibilityState === "hidden") return;
    void useSiteChangesStore.getState().refresh();
  }, POLL_INTERVAL_MS);
  const onFocus = () => void useSiteChangesStore.getState().refresh();
  window.addEventListener("focus", onFocus);

  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", onFocus);
    pollerStarted = false;
  };
}
