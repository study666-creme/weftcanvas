import { Bell, Megaphone, Package, RefreshCw, Tag, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useSiteChangesStore } from "../state/site-changes-store";
import type { SiteChangeEntry, SiteChangeKind } from "../lib/site-changes-client";
import "./site-changes-panel.css";

/**
 * 画布「站内变动」面板：与 API 站的站内变动同一定位——模型上下架、价格调整、
 * 站点公告都收在同一条时间线里，运营改完目录/公告后这里自动同步（不需要
 * 手填），用户点开顶栏铃铛即可看到"最近变了什么"。
 *
 * 交互取舍：
 *  · 常驻顶栏按钮 + 未读角标，点开即已读（1.2s 后落库，够看清"新"点）；
 *  · 按日期分组、按类型筛选，最新在上；置顶公告永远第一；
 *  · 只读，不提供"订阅/推送"开关——公告弹层仍负责需要强提醒的内容。
 */

type Filter = "all" | SiteChangeKind;

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "model", label: "模型" },
  { value: "price", label: "价格" },
  { value: "notice", label: "公告" },
];

export const SiteChangesPanel = memo(function SiteChangesPanel({
  open,
  onClose,
  triggerEl,
}: {
  open: boolean;
  onClose: () => void;
  /** 触发按钮本身：点它不算"点外面"，否则同一击会开了又关。 */
  triggerEl: HTMLButtonElement | null;
}) {
  const entries = useSiteChangesStore((state) => state.entries);
  const status = useSiteChangesStore((state) => state.status);
  const error = useSiteChangesStore((state) => state.error);
  const refresh = useSiteChangesStore((state) => state.refresh);
  const markAllSeen = useSiteChangesStore((state) => state.markAllSeen);
  const [filter, setFilter] = useState<Filter>("all");
  const [highlightIds, setHighlightIds] = useState<Set<string>>(() => new Set());
  const panelRef = useRef<HTMLElement | null>(null);
  // 每次「打开」只抓一次未读快照；随后 markAllSeen 改了 seenAt 也不能把
  // 列表里的「新」点抹掉（直接依赖 seenAt 会在落已读后立刻清空）。
  const capturedRef = useRef(false);

  useEffect(() => {
    if (!open) {
      capturedRef.current = false;
      return;
    }
    if (capturedRef.current) return;
    capturedRef.current = true;
    const seen = Date.parse(useSiteChangesStore.getState().seenAt);
    const fresh = useSiteChangesStore
      .getState()
      .entries.filter((entry) => Number.isNaN(seen) || Date.parse(entry.at) > seen);
    setHighlightIds(new Set(fresh.map((entry) => entry.id)));
    // 延迟落"已读"：角标立刻消失，但列表里的「新」点留一秒，让用户看清。
    const timer = window.setTimeout(() => markAllSeen(), 1200);
    return () => window.clearTimeout(timer);
  }, [open, entries.length, markAllSeen]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (triggerEl?.contains(target)) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, onClose, triggerEl]);

  const filtered = useMemo(
    () => (filter === "all" ? entries : entries.filter((entry) => entry.kind === filter)),
    [entries, filter],
  );

  const groups = useMemo(() => groupByDay(filtered), [filtered]);

  if (!open) return null;
  return createPortal(
    <section
      ref={(node) => {
        panelRef.current = node;
      }}
      className="wc-site-changes"
      role="dialog"
      aria-label="站内变动"
      data-wc-preserve-drawers
      data-wc-block-canvas-shortcuts
    >
      <header className="wc-site-changes-header">
        <span className="wc-site-changes-mark" aria-hidden="true">
          <Bell />
        </span>
        <div className="wc-site-changes-heading">
          <strong>站内变动</strong>
          <small>模型上下架、价格调整与公告，自动同步</small>
        </div>
        <button
          type="button"
          className="wc-site-changes-close"
          aria-label="关闭站内变动"
          title="关闭"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
      </header>

      <div className="wc-site-changes-tabs" role="tablist" aria-label="变动类型">
        {FILTERS.map((item) => {
          const count =
            item.value === "all"
              ? entries.length
              : entries.filter((entry) => entry.kind === item.value).length;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={filter === item.value}
              className={filter === item.value ? "is-active" : ""}
              onClick={() => setFilter(item.value)}
            >
              {item.label}
              {count ? <small>{count}</small> : null}
            </button>
          );
        })}
      </div>

      <div className="wc-site-changes-list">
        {status === "loading" && !entries.length ? (
          <p className="wc-site-changes-hint">正在读取变动…</p>
        ) : status === "error" && !entries.length ? (
          <p className="wc-site-changes-hint is-error">{error ?? "站内变动读取失败"}</p>
        ) : !groups.length ? (
          <p className="wc-site-changes-hint">
            暂无{filter === "all" ? "" : FILTERS.find((item) => item.value === filter)?.label}
            变动
          </p>
        ) : (
          groups.map((group) => (
            <section className="wc-site-changes-group" key={group.key}>
              <h4>{group.label}</h4>
              {group.entries.map((entry) => (
                <ChangeRow key={entry.id} entry={entry} isNew={highlightIds.has(entry.id)} />
              ))}
            </section>
          ))
        )}
      </div>

      <footer className="wc-site-changes-footer">
        <span>数据随模型目录与公告实时更新</span>
        <button
          type="button"
          className="wc-site-changes-refresh"
          aria-label="刷新站内变动"
          title="刷新"
          onClick={() => void refresh()}
        >
          <RefreshCw aria-hidden="true" />
        </button>
      </footer>
    </section>,
    document.body,
  );
});

function ChangeRow({ entry, isNew }: { entry: SiteChangeEntry; isNew: boolean }) {
  return (
    <article className="wc-site-change" data-kind={entry.kind}>
      <span className="wc-site-change-icon" aria-hidden="true">
        {entry.kind === "price" ? <Tag /> : entry.kind === "notice" ? <Megaphone /> : <Package />}
      </span>
      <div className="wc-site-change-copy">
        <div className="wc-site-change-title">
          {entry.badge ? <em className="wc-site-change-badge">{entry.badge}</em> : null}
          <strong title={entry.title}>{entry.title}</strong>
          {isNew ? <i className="wc-site-change-new" aria-label="新变动" /> : null}
        </div>
        {entry.detail ? <p title={entry.detail}>{entry.detail}</p> : null}
      </div>
      <time dateTime={entry.at}>{formatTime(entry.at)}</time>
    </article>
  );
}

function groupByDay(entries: SiteChangeEntry[]) {
  const groups = new Map<string, { key: string; label: string; entries: SiteChangeEntry[] }>();
  for (const entry of entries) {
    const date = new Date(entry.at);
    const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const bucket = groups.get(key) ?? { key, label: dayLabel(date), entries: [] };
    bucket.entries.push(entry);
    groups.set(key, bucket);
  }
  return [...groups.values()];
}

function dayLabel(date: Date) {
  const now = new Date();
  const today = startOfDay(now);
  const target = startOfDay(date);
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86_400_000);
  if (diffDays === 0) return "今天";
  if (diffDays === 1) return "昨天";
  if (diffDays < 7) return `${diffDays} 天前`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (startOfDay(date).getTime() === startOfDay(now).getTime())
    return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  return `${date.getMonth() + 1}/${date.getDate()}`;
}
