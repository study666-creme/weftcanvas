import { useAssetBatch } from "../asset-batch";
import { useMemo, useState } from "react";
import {
  Copy,
  FolderOpen,
  Library,
  LoaderCircle,
  Quote,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";

import type { AssetLibraryItem, AssetLibraryKind } from "../../lib/asset-library-store";
import { ASSET_SOURCE_LABEL } from "../../lib/asset-source-labels";
import { formatRelativeTime, mediaKindOf, type HomeWork } from "../../lib/home-data";
import { useToastStore } from "../../state/toast-store";
import { HomeMediaThumb } from "./home-media-thumb";
import { LibraryArt } from "./library-art";

type AssetFilter = "all" | AssetLibraryKind;

const FILTERS: { value: AssetFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "image", label: "图片" },
  { value: "video", label: "视频" },
  { value: "audio", label: "音频" },
  { value: "card", label: "卡片" },
  { value: "prompt", label: "提示词" },
];

export function assetToWork(item: AssetLibraryItem): HomeWork | null {
  if (!item.media) return null;
  const kind = mediaKindOf(item.media);
  if (!kind) return null;
  return {
    key: item.media.id,
    kind,
    media: item.media,
    prompt: item.prompt.trim(),
    model: null,
    createdAt: item.createdAt,
    origin: { type: "library", assetId: item.id },
  };
}

/**
 * 主页与画布抽屉共用同一批量工具及本地资产库。
 */
export function HomeAssetsSection({
  assets,
  error,
  deletingId,
  onOpenWork,
  onDelete,
  onRefresh,
  onRemoveBatch,
  onUsePrompt,
  onOpenCanvas,
}: {
  assets: AssetLibraryItem[] | null;
  error: boolean;
  deletingId?: string | null;
  onOpenWork: (work: HomeWork, list: HomeWork[]) => void;
  /** 删除一条资产：移除记录并释放它占的本地/服务端空间。 */
  onDelete?: (item: AssetLibraryItem) => void;
  onRefresh: () => void;
  onRemoveBatch: (items: AssetLibraryItem[]) => Promise<number>;
  onUsePrompt: (prompt: string) => void;
  onOpenCanvas: () => void;
}) {
  const [filter, setFilter] = useState<AssetFilter>("all");
  const [query, setQuery] = useState("");
  const counts = useMemo(() => {
    const result: Partial<Record<AssetFilter, number>> = { all: assets?.length ?? 0 };
    for (const item of assets ?? []) result[item.kind] = (result[item.kind] ?? 0) + 1;
    return result;
  }, [assets]);
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("zh-CN");
    return (assets ?? []).filter(
      (item) =>
        (filter === "all" || item.kind === filter) &&
        (!needle || `${item.name} ${item.prompt}`.toLocaleLowerCase("zh-CN").includes(needle)),
    );
  }, [assets, filter, query]);
  const batch = useAssetBatch({
    visible,
    filter: JSON.stringify([filter, query]),
    refresh: onRefresh,
    remove: onRemoveBatch,
  });
  const mediaWorks = useMemo(() => visible.flatMap((item) => assetToWork(item) ?? []), [visible]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      useToastStore.getState().show("提示词已复制", "success");
    } catch {
      useToastStore.getState().show("无法访问剪贴板，请手动选择复制", "error");
    }
  };

  return (
    <section className="wc-home-section wc-home-page" aria-labelledby="wc-home-assets-title">
      <header className="wc-home-page-head">
        <div>
          <h1 id="wc-home-assets-title">资产库</h1>
          <p>
            保存在这个浏览器里的素材、卡片与提示词
            {assets?.length ? ` · 共 ${assets.length} 项` : ""}
          </p>
        </div>
        <div className="wc-home-page-actions">
          {batch.trigger}
          <button type="button" className="wc-home-button" onClick={onOpenCanvas}>
            <FolderOpen aria-hidden="true" />
            <span>在画布中整理</span>
          </button>
        </div>
      </header>

      <div className="wc-home-toolbar">
        <div className="wc-home-segmented is-text" role="tablist" aria-label="资产类型">
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              className={filter === value ? "is-active" : undefined}
              onClick={() => setFilter(value)}
            >
              {label}
              {counts[value] ? <span className="wc-home-count">{counts[value]}</span> : null}
            </button>
          ))}
        </div>
        <label className="wc-home-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder="搜索名称或提示词"
            aria-label="搜索资产"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>

      {batch.toolbar}
      {assets === null ? (
        <div className="wc-home-works">
          {Array.from({ length: 8 }, (_, index) => (
            <span key={index} className="wc-home-work is-skeleton" aria-hidden="true">
              <span className="wc-home-work-media" />
              <span className="wc-home-work-caption">
                <span className="wc-home-skeleton-line" />
              </span>
            </span>
          ))}
        </div>
      ) : visible.length ? (
        <div className="wc-home-works" role="list" aria-label="资产列表">
          {visible.map((item) => {
            const work = assetToWork(item);
            const deleting = deletingId === item.id;
            if (work) {
              return (
                <div
                  role="listitem"
                  key={item.id}
                  className={batch.active ? "wc-batch-item" : undefined}
                >
                  {batch.checkbox(item)}
                  <div className="wc-home-work-shell">
                    <button
                      type="button"
                      className={`wc-home-work is-${work.kind}`}
                      aria-label={`预览资产：${item.name}`}
                      disabled={batch.active}
                      onClick={() => onOpenWork(work, mediaWorks)}
                    >
                      <span className="wc-home-work-media">
                        <HomeMediaThumb media={work.media} kind={work.kind} alt={item.name} />
                      </span>
                      <span className="wc-home-work-caption">
                        <span className="wc-home-work-title" title={item.name}>
                          {item.name}
                        </span>
                        <span className="wc-home-work-meta">
                          <span>{ASSET_SOURCE_LABEL[item.source]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatRelativeTime(item.updatedAt)}</span>
                        </span>
                      </span>
                    </button>
                    {onDelete && !batch.active ? (
                      <button
                        type="button"
                        className="wc-home-work-delete"
                        aria-label={`删除资产：${item.name}`}
                        title="删除资产并释放占用"
                        aria-busy={deleting || undefined}
                        disabled={deleting}
                        onClick={() => onDelete(item)}
                      >
                        {deleting ? (
                          <LoaderCircle className="is-spinning" aria-hidden="true" />
                        ) : (
                          <Trash2 aria-hidden="true" />
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            }
            return (
              <div
                role="listitem"
                key={item.id}
                className={batch.active ? "wc-batch-item" : undefined}
              >
                {batch.checkbox(item)}
                <article className="wc-home-work is-text">
                  <span className="wc-home-work-media wc-home-prompt-card">
                    <Quote aria-hidden="true" />
                    <span>{item.prompt || item.name}</span>
                  </span>
                  <span className="wc-home-work-caption">
                    <span className="wc-home-work-title" title={item.name}>
                      {item.name}
                    </span>
                    <span className="wc-home-work-actions">
                      <button
                        type="button"
                        className="wc-home-icon-button"
                        aria-label={`复制提示词 ${item.name}`}
                        title="复制提示词"
                        disabled={batch.active || !item.prompt}
                        onClick={() => void copy(item.prompt)}
                      >
                        <Copy aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="wc-home-icon-button"
                        aria-label={`用提示词创作 ${item.name}`}
                        title="填入生成框"
                        disabled={batch.active || !item.prompt}
                        onClick={() => onUsePrompt(item.prompt)}
                      >
                        <Sparkles aria-hidden="true" />
                      </button>
                      {onDelete && !batch.active ? (
                        <button
                          type="button"
                          className="wc-home-icon-button is-danger"
                          aria-label={`删除资产：${item.name}`}
                          title="删除资产"
                          aria-busy={deleting || undefined}
                          disabled={deleting}
                          onClick={() => onDelete(item)}
                        >
                          {deleting ? (
                            <LoaderCircle className="is-spinning" aria-hidden="true" />
                          ) : (
                            <Trash2 aria-hidden="true" />
                          )}
                        </button>
                      ) : null}
                    </span>
                  </span>
                </article>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="wc-home-empty">
          {error || assets.length ? <Library aria-hidden="true" /> : <LibraryArt kind="assets" />}
          <strong>
            {error ? "资产库暂时无法读取" : assets.length ? "没有符合条件的资产" : "资产库还是空的"}
          </strong>
          <p>
            {error
              ? "浏览器可能禁用了本地存储（例如无痕模式），请检查站点数据权限。"
              : assets.length
                ? "换个类型或关键词试试。"
                : "上传素材、收藏卡片，下一次创作时可以直接使用。"}
          </p>
          {!error && !assets.length && (
            <button className="wc-home-button is-primary" type="button" onClick={onOpenCanvas}>
              <FolderOpen aria-hidden="true" />
              去画布添加素材
            </button>
          )}
        </div>
      )}
    </section>
  );
}
