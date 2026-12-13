import {
  Compass,
  ExternalLink,
  FolderKanban,
  History,
  Home,
  Image as ImageIcon,
  Library,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Video,
  Wand2,
  Workflow,
  type LucideIcon,
} from "lucide-react";

import { formatBytes } from "../../lib/home-data";
import { HOME_EXTRA_NAV } from "./home-extra-nav";
import { prefetchCanvas } from "./home-project-actions";
import type { StorageEstimate } from "./use-home-library";

export type HomeTab = "home" | "explore" | "projects" | "history" | "assets" | "skills";

export const HOME_TABS: { id: HomeTab; label: string; icon: LucideIcon }[] = [
  { id: "home", label: "首页", icon: Home },
  { id: "explore", label: "灵感广场", icon: Compass },
  { id: "projects", label: "我的项目", icon: FolderKanban },
  { id: "history", label: "创作历史", icon: History },
  { id: "assets", label: "资产库", icon: Library },
  { id: "skills", label: "技能", icon: Wand2 },
];

const GENERATE_LINKS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/generate/image", label: "图片生成", icon: ImageIcon },
  { href: "/generate/video", label: "视频生成", icon: Video },
  { href: "/generate/audio", label: "音频生成", icon: Music2 },
];

export function HomeSidebar({
  tab,
  onTab,
  collapsed,
  onToggleCollapsed,
  counts,
  storage,
  hidden,
  tourAnchors,
  onCreateProject,
  onOpenCanvas,
}: {
  tab: HomeTab;
  onTab: (tab: HomeTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  counts: Partial<Record<HomeTab, number>>;
  storage: StorageEstimate;
  hidden: boolean;
  /** 是否在生成入口上挂新手教程锚点（窄屏抽屉模式下改挂到首页快速开始）。 */
  tourAnchors: boolean;
  onCreateProject: () => void;
  onOpenCanvas: () => void;
}) {
  const usage = storage ? Math.min(1, storage.usage / storage.quota) : 0;

  return (
    <aside className="wc-home-sidebar" aria-label="主页侧栏" inert={hidden}>
      <div className="wc-home-sidebar-head">
        <a className="wc-home-brand" href="/" aria-label="纬线主页">
          <span className="wc-home-brand-mark">
            <img src="/weftcanvas-logo-ui.webp" alt="" aria-hidden="true" width={28} height={28} />
          </span>
          <span className="wc-home-brand-copy">
            <strong>纬线</strong>
          </span>
        </a>
        <span className="wc-home-head-actions">
          <button
            type="button"
            className="wc-home-icon-button wc-home-collapse"
            aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
            title={collapsed ? "展开侧栏" : "收起侧栏"}
            onClick={onToggleCollapsed}
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden="true" />
            ) : (
              <PanelLeftClose aria-hidden="true" />
            )}
          </button>
        </span>
      </div>

      <div className="wc-home-sidebar-actions">
        <button
          type="button"
          className="wc-home-new"
          aria-label="新建画布"
          onClick={onCreateProject}
          onPointerEnter={prefetchCanvas}
          title="新建画布"
        >
          <Plus aria-hidden="true" />
          <span>新建画布</span>
        </button>
      </div>

      <div className="wc-home-sidebar-scroll">
        <nav className="wc-home-nav" aria-label="主页分区">
          {HOME_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={tab === id ? "is-active" : undefined}
              aria-current={tab === id ? "page" : undefined}
              aria-label={label}
              title={collapsed ? label : undefined}
              data-section={id}
              onClick={() => onTab(id)}
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
              {counts[id] ? <span className="wc-home-nav-count">{counts[id]}</span> : null}
            </button>
          ))}
        </nav>

        <div className="wc-home-nav-group" role="group" aria-labelledby="wc-home-generate-label">
          <span className="wc-home-nav-label" id="wc-home-generate-label">
            快速生成
          </span>
          <nav className="wc-home-nav" aria-label="生成入口">
            {GENERATE_LINKS.map(({ href, label, icon: Icon }) => (
              // 新手教程第一步（去简易工作台）的锚点：三个生成入口都挂上，
              // 教程环套第一个命中的「图片生成」。
              <a
                key={href}
                href={href}
                onPointerEnter={() => {
                  void import("../direct-generation-page").catch(() => undefined);
                }}
                aria-label={label}
                data-wc-tour={tourAnchors ? "goto-workbench" : undefined}
                title={collapsed ? label : undefined}
              >
                <Icon aria-hidden="true" />
                <span>{label}</span>
              </a>
            ))}
            <a
              aria-label="创作画布"
              href="/canvas"
              title={collapsed ? "创作画布" : undefined}
              onPointerEnter={prefetchCanvas}
              onClick={(event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                onOpenCanvas();
              }}
            >
              <Workflow aria-hidden="true" />
              <span>创作画布</span>
            </a>
            {HOME_EXTRA_NAV.map(({ href, label, title }) => (
              <a
                key={href}
                href={href}
                target="_blank"
                rel="noreferrer"
                title={title}
                aria-label={label}
              >
                <ExternalLink aria-hidden="true" />
                <span>{label}</span>
              </a>
            ))}
          </nav>
        </div>
      </div>

      <div className="wc-home-sidebar-foot">
        {storage ? (
          <div
            className="wc-home-storage"
            title={`本机已用 ${formatBytes(storage.usage)}，可用上限约 ${formatBytes(storage.quota)}`}
          >
            <div className="wc-home-storage-row">
              <span>本地存储</span>
              <span className="is-numeric">{formatBytes(storage.usage)}</span>
            </div>
            <span
              className="wc-home-meter"
              role="meter"
              aria-label="本地存储用量"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(usage * 100)}
            >
              <i style={{ transform: `scaleX(${Math.max(usage, 0.01)})` }} />
            </span>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
