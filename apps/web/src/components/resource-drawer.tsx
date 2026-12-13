import { useAssetBatch } from "./asset-batch";
import type { CanvasMedia } from "@weftcanvas/contracts";
import {
  Check,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Library,
  LoaderCircle,
  Music2,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";

import {
  hasCanvasAssetDrag,
  isLibraryOriginMedia,
  startCanvasAssetDrag,
} from "../lib/canvas-asset-drag";
import { beginAssetDragGhost } from "../lib/asset-drag-ghost";
import { filesFromDataTransfer, hasFilePayload } from "../lib/dropped-files";
import {
  createAssetLibraryCategory,
  ensureMediaAsset,
  listAssetLibraryCategories,
  listAssetLibraryItems,
  removeAssetLibraryCategory,
  removeAssetLibraryItem,
  renameAssetLibraryCategory,
  savePromptAssetItem,
  setAssetLibraryItemCategory,
  updateAssetLibraryItem,
  type AssetLibraryCategory,
  type AssetLibraryItem,
  type AssetLibraryKind,
} from "../lib/asset-library-store";
import { listLocalMedia, readMedia, storeMedia } from "../lib/media-store";
import { requestConfirmation } from "../lib/confirmation";
import { useCanvasStore } from "../state/canvas-store";
import { useIdentityStore } from "../state/identity-store";
import { useToastStore } from "../state/toast-store";
import { useUiShellStore } from "../state/ui-shell-store";
import { useMediaThumbUrl, useMediaUrl } from "../hooks/use-media-url";
import { useDismissOnOutsideClick } from "../hooks/use-dismiss-on-outside-click";
import { CardHoverPreview, type CardHoverPreviewSource } from "./card-hover-preview";
import { CanvasSelect } from "./canvas-select";
import {
  AccountCardsPanel,
  accountCardsTabAvailable,
  useAccountCardsWarmth,
} from "./account-cards-panel";

// 画布可插入对象的类型已抽到中立模块；此处转出口保持既有 import 路径可用。
export type { InsertableAsset } from "../lib/insertable-asset";
import type { InsertableAsset } from "../lib/insertable-asset";

type CategoryFilter = "all" | "uncategorized" | string;
type KindFilter = "all" | AssetLibraryKind;
type ResourceContextTarget =
  | { type: "library" }
  | { type: "category"; category: AssetLibraryCategory }
  | { type: "asset"; item: AssetLibraryItem };
type ResourceContextMenuState = ResourceContextTarget & { clientX: number; clientY: number };

export const ResourceDrawer = memo(function ResourceDrawer({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (asset: InsertableAsset) => void;
}) {
  const tab = useUiShellStore((state) => state.resourceTab);
  const setTab = useUiShellStore((state) => state.setResourceTab);
  const [categories, setCategories] = useState<AssetLibraryCategory[]>([]);
  const [assets, setAssets] = useState<AssetLibraryItem[]>([]);
  const authenticated = useIdentityStore((state) => state.status === "authenticated");
  const identityScope = useIdentityStore((state) => state.session?.user.id ?? null);
  const showToast = useToastStore((state) => state.show);
  const drawerRef = useDismissOnOutsideClick<HTMLElement>(open, onClose);
  const assetRefreshInFlight = useRef<Promise<void> | null>(null);
  const assetRefreshQueued = useRef(false);
  const lastAssetMediaSignature = useRef<string | null>(null);

  const refreshAssets = useCallback(() => {
    assetRefreshQueued.current = true;
    if (assetRefreshInFlight.current) return assetRefreshInFlight.current;
    const request = (async () => {
      do {
        assetRefreshQueued.current = false;
        const [storedAssets, storedCategories, localMedia] = await Promise.all([
          listAssetLibraryItems(),
          listAssetLibraryCategories(),
          listLocalMedia(),
        ]);
        const knownMedia = new Set(
          storedAssets.flatMap((item) => [
            ...(item.media ? [item.media.id] : []),
            ...(item.gallery ?? []).map((media) => media.id),
            ...(item.sourceId ? [item.sourceId] : []),
          ]),
        );
        const candidates = new Map<
          string,
          {
            media: CanvasMedia;
            kind: Exclude<AssetLibraryKind, "card" | "prompt">;
            source: "local" | "canvas";
          }
        >();
        const canvasNodes = useCanvasStore.getState().nodes;
        localMedia.forEach(({ media }) => {
          const kind = mediaKind(media);
          if (kind && !knownMedia.has(media.id))
            candidates.set(media.id, { media, kind, source: "local" });
        });
        canvasNodes.forEach((node) => {
          const media = node.data.media;
          const kind = media ? mediaKind(media) : null;
          // 从资产库拖进画布的东西，落点节点不该反过来再被"自动收录"一次；
          // 画廊图（多图卡片）同样按已入库处理，否则每拖一次就多几张。
          if (
            media &&
            kind &&
            !knownMedia.has(media.id) &&
            !isLibraryOriginMedia(media.id) &&
            !candidates.has(media.id)
          ) {
            candidates.set(media.id, { media, kind, source: "canvas" });
          }
        });
        for (const candidate of candidates.values()) {
          await ensureMediaAsset(candidate.media, candidate.kind, candidate.source);
        }
        setAssets(await listAssetLibraryItems());
        setCategories(storedCategories);
        lastAssetMediaSignature.current = canvasMediaSignature(canvasNodes);
      } while (assetRefreshQueued.current);
    })();
    assetRefreshInFlight.current = request;
    const clearRequest = () => {
      if (assetRefreshInFlight.current === request) assetRefreshInFlight.current = null;
    };
    void request.then(clearRequest, clearRequest);
    return request;
  }, []);

  useEffect(() => {
    if (!open) return;
    if (lastAssetMediaSignature.current === canvasMediaSignature()) return;
    void refreshAssets().catch((cause) => {
      showToast(errorMessage(cause, "资产库读取失败"), "error");
    });
  }, [open, refreshAssets, showToast]);

  // 卡片库的缓存清理与空闲预热由面板模块自持（开源 stub 为 no-op）。
  useAccountCardsWarmth(identityScope);

  // 2026-11-03：关闭不再瞬间卸载。保留 150ms 退场（wc-resource-drawer-out），
  // 与 190ms 入场对称；lite 档 CSS 自动跳过动画，但卸载时序一致。
  const [renderOpen, setRenderOpen] = useState(open);
  useEffect(() => {
    if (open) {
      setRenderOpen(true);
      return;
    }
    if (!renderOpen) return;
    const timer = window.setTimeout(() => setRenderOpen(false), 150);
    return () => window.clearTimeout(timer);
  }, [open, renderOpen]);

  if (!renderOpen) return null;

  return (
    <section
      ref={drawerRef}
      data-closing={open ? undefined : "true"}
      className={
        "wc-resource-drawer " +
        (tab === "cards" && accountCardsTabAvailable && !authenticated ? "is-connection-gate" : "")
      }
      role="dialog"
      aria-label="资源库"
      aria-modal="false"
    >
      <header className="wc-resource-header">
        <span className="wc-resource-mark" aria-hidden="true">
          <Library />
        </span>
        <strong>资源库</strong>
        <div className="wc-resource-tabs" role="tablist" aria-label="资源类型">
          {accountCardsTabAvailable ? (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "cards"}
              className={tab === "cards" ? "is-active" : ""}
              onClick={() => setTab("cards")}
            >
              卡片库
            </button>
          ) : null}
          <button
            type="button"
            role="tab"
            aria-selected={tab === "assets"}
            className={tab === "assets" ? "is-active" : ""}
            onClick={() => setTab("assets")}
          >
            资产库
          </button>
        </div>
        <button
          type="button"
          className="wc-resource-close"
          aria-label="收起资源库"
          title="收起"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
      </header>
      {tab === "cards" && accountCardsTabAvailable ? (
        <AccountCardsPanel
          key={identityScope ?? "anonymous"}
          categories={categories}
          assets={assets}
          authenticated={authenticated && Boolean(identityScope)}
          cacheScope={identityScope}
          onAssetSaved={refreshAssets}
          onInsertAsset={onInsert}
          onClose={onClose}
        />
      ) : (
        <AssetLibraryPanel
          categories={categories}
          assets={assets}
          onRefresh={refreshAssets}
          onInsert={async (item) => {
            if (item.media?.source === "local" && !(await readMedia(item.media.id))) {
              showToast("资产文件已不在本机", "error");
              return;
            }
            const insertable = toInsertableAsset(item);
            if (!insertable) {
              showToast("资产内容暂时不可用", "error");
              return;
            }
            onInsert(insertable);
            onClose();
            showToast("已加入画布", "success");
          }}
        />
      )}
    </section>
  );
});

function AssetLibraryPanel({
  categories,
  assets,
  onRefresh,
  onInsert,
}: {
  categories: AssetLibraryCategory[];
  assets: AssetLibraryItem[];
  onRefresh: () => Promise<void>;
  onInsert: (item: AssetLibraryItem) => Promise<void>;
}) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");
  const [categoryDraft, setCategoryDraft] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [assetBusyId, setAssetBusyId] = useState<string | null>(null);
  const [promptComposerOpen, setPromptComposerOpen] = useState(false);
  const [promptDraft, setPromptDraft] = useState("");
  const [promptSaving, setPromptSaving] = useState(false);
  const [editingItemPromptId, setEditingItemPromptId] = useState<string | null>(null);
  const [itemPromptDraft, setItemPromptDraft] = useState("");
  const [contextMenu, setContextMenu] = useState<ResourceContextMenuState | null>(null);
  // 悬停缩略图时贴着鼠标浮出大图快览；图片与视频都支持，移出网格即收起。
  const [hoverPreview, setHoverPreview] = useState<CardHoverPreviewSource | null>(null);
  // 拖入 / 粘贴本地媒体直接存入资产库（当前分类）。
  const [dropActive, setDropActive] = useState(false);
  const dropDepth = useRef(0);
  const panelRef = useRef<HTMLDivElement>(null);
  // 卡片缩略图 URL 的旁路缓存：拖拽小卡要一张 44px 图，但拖拽发生在
  // dragstart（不能读 hook 状态），由 AssetPreview 顺手把已解析的 URL 写进来。
  const previewUrls = useRef(new Map<string, string>());
  const categoryInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const showToast = useToastStore((state) => state.show);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let uncategorized = 0;
    assets.forEach((item) => {
      if (item.categoryId) counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
      else uncategorized += 1;
    });
    return { counts, uncategorized };
  }, [assets]);

  const filtered = useMemo(
    () =>
      assets.filter((item) => {
        if (categoryFilter === "uncategorized" && item.categoryId) return false;
        if (
          categoryFilter !== "all" &&
          categoryFilter !== "uncategorized" &&
          item.categoryId !== categoryFilter
        )
          return false;
        if (kindFilter !== "all" && item.kind !== kindFilter) return false;
        const needle = query.trim().toLocaleLowerCase();
        if (needle && !`${item.name}\n${item.prompt}`.toLocaleLowerCase().includes(needle))
          return false;
        return true;
      }),
    [assets, categoryFilter, kindFilter, query],
  );

  const batch = useAssetBatch({
    visible: filtered,
    filter: JSON.stringify([categoryFilter, kindFilter, query]),
    categories,
    refresh: onRefresh,
  });
  const submitCategory = async (event: FormEvent) => {
    event.preventDefault();
    if (categoryBusy) return;
    const editing = Boolean(editingCategoryId);
    setCategoryBusy(true);
    try {
      if (editingCategoryId) await renameAssetLibraryCategory(editingCategoryId, categoryDraft);
      else await createAssetLibraryCategory(categoryDraft);
      setCategoryDraft("");
      setEditingCategoryId(null);
      await onRefresh();
      showToast(editing ? "文件夹已重命名" : "文件夹已创建", "success");
    } catch (cause) {
      showToast(errorMessage(cause, "文件夹保存失败"), "error");
    } finally {
      setCategoryBusy(false);
    }
  };

  const beginCreateCategory = () => {
    setContextMenu(null);
    setEditingCategoryId(null);
    setCategoryDraft("");
    window.requestAnimationFrame(() => categoryInputRef.current?.focus());
  };

  const beginRenameCategory = (category: AssetLibraryCategory) => {
    setContextMenu(null);
    setEditingCategoryId(category.id);
    setCategoryDraft(category.name);
    window.requestAnimationFrame(() => {
      categoryInputRef.current?.focus();
      categoryInputRef.current?.select();
    });
  };

  const deleteCategory = async (category: AssetLibraryCategory) => {
    if (categoryBusy) return;
    setContextMenu(null);
    const accepted = await requestConfirmation({
      title: "删除文件夹",
      description: `删除文件夹“${category.name}”？`,
      detail: "文件夹里的资产不会被删除，会移动到「未分类」。",
      confirmLabel: "删除",
      tone: "danger",
    });
    if (!accepted) return;
    setCategoryBusy(true);
    try {
      await removeAssetLibraryCategory(category.id);
      if (categoryFilter === category.id) setCategoryFilter("uncategorized");
      if (editingCategoryId === category.id) {
        setEditingCategoryId(null);
        setCategoryDraft("");
      }
      await onRefresh();
      showToast(`已删除文件夹“${category.name}”，其中资产已移至未分类`, "success");
    } catch (cause) {
      showToast(errorMessage(cause, "文件夹删除失败"), "error");
    } finally {
      setCategoryBusy(false);
    }
  };

  const moveAsset = async (item: AssetLibraryItem, categoryId: string | null) => {
    if (assetBusyId) return;
    setContextMenu(null);
    if (item.categoryId === categoryId) return;
    setAssetBusyId(item.id);
    try {
      await setAssetLibraryItemCategory(item.id, categoryId);
      await onRefresh();
      const categoryName =
        categories.find((category) => category.id === categoryId)?.name ?? "未分类";
      showToast(`已将“${item.name}”移至${categoryName}`, "success");
    } catch (cause) {
      showToast(errorMessage(cause, "分类更新失败"), "error");
    } finally {
      setAssetBusyId(null);
    }
  };

  // 删除资产：仅移除资产库记录（不触碰画布项目里的媒体），不可恢复所以先确认。
  const deleteAsset = async (item: AssetLibraryItem) => {
    if (assetBusyId) return;
    setContextMenu(null);
    const accepted = await requestConfirmation({
      title: "删除资产",
      description: `将移除资产“${item.name}”，该操作不可恢复。`,
      detail: "已经放进画布的节点不会受到影响。",
      confirmLabel: "删除",
      tone: "danger",
    });
    if (!accepted) return;
    setAssetBusyId(item.id);
    try {
      await removeAssetLibraryItem(item.id);
      await onRefresh();
      showToast(`已删除“${item.name}”`, "success");
    } catch (cause) {
      showToast(errorMessage(cause, "资产删除失败"), "error");
    } finally {
      setAssetBusyId(null);
    }
  };

  const openContextMenu = (event: ReactMouseEvent, target: ResourceContextTarget) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ ...target, clientX: event.clientX, clientY: event.clientY });
  };

  const openContextMenuFromKeyboard = (
    event: ReactKeyboardEvent,
    target: ResourceContextTarget,
  ) => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setContextMenu({ ...target, clientX: rect.left + 18, clientY: rect.top + 18 });
  };

  const uploadFiles = async (files: FileList | File[] | null) => {
    if (!files?.length || uploading) return;
    setUploading(true);
    let completed = 0;
    try {
      for (const file of Array.from(files)) {
        const kind = fileKind(file);
        if (!kind) continue;
        const media = await storeMedia(file, kind);
        const item = await ensureMediaAsset(media, kind, "local");
        if (categoryFilter !== "all" && categoryFilter !== "uncategorized") {
          await setAssetLibraryItemCategory(item.id, categoryFilter);
        }
        completed += 1;
      }
      await onRefresh();
      showToast(
        completed ? `${completed} 个资产已加入` : "没有可用的媒体文件",
        completed ? "success" : "error",
      );
    } catch (cause) {
      showToast(errorMessage(cause, "资产导入失败"), "error");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const activeCategoryId =
    categoryFilter !== "all" && categoryFilter !== "uncategorized" ? categoryFilter : null;

  // 2026-11-21：抽屉只接受两类"存入"手势——真正的文件拖入，以及从画布
  // 明确带过来的媒体。资产库自己的卡片拖起来（hasCanvasAssetDrag）在这里
  // 一律按「取消拖拽」处理：不亮绿框、不弹"松开即可存入"，松手也不会多出
  // 一张重复的资产。以前正是这一步把"拖一下看看"变成了"又存了一份"。
  const isInternalAssetDrag = (dataTransfer: DataTransfer) => hasCanvasAssetDrag(dataTransfer);

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (isInternalAssetDrag(event.dataTransfer)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "none";
      if (dropActive) setDropActive(false);
      return;
    }
    if (!hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    dropDepth.current += 1;
    setDropActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (isInternalAssetDrag(event.dataTransfer)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "none";
      return;
    }
    if (!hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = () => {
    dropDepth.current = Math.max(0, dropDepth.current - 1);
    if (!dropDepth.current) setDropActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    dropDepth.current = 0;
    setDropActive(false);
    // 自己拖自己：松手 = 取消，不做任何持久化。
    if (isInternalAssetDrag(event.dataTransfer)) {
      event.preventDefault();
      return;
    }
    if (!hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    void uploadFiles(filesFromDataTransfer(event.dataTransfer));
  };

  // 粘贴媒体文件存入资产库；输入框里的普通文本粘贴不受影响。
  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, [contenteditable='true']")) return;
    const media = filesFromDataTransfer(event.clipboardData).filter((file) =>
      /^(image|video|audio)\//.test(file.type),
    );
    if (!media.length) return;
    event.preventDefault();
    event.stopPropagation();
    void uploadFiles(media);
  };

  // 点面板空白处聚焦面板，Ctrl+V 才会落到这里（画布粘贴会跳过抽屉内部）。
  const focusPanel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, button, a, article, [contenteditable='true']"))
      return;
    panelRef.current?.focus({ preventScroll: true });
  };

  const savePromptAsset = async () => {
    const prompt = promptDraft.trim();
    if (!prompt || promptSaving) return;
    setPromptSaving(true);
    try {
      await savePromptAssetItem({ prompt, categoryId: activeCategoryId });
      await onRefresh();
      setPromptDraft("");
      setPromptComposerOpen(false);
      showToast("提示词已存入资产库", "success");
    } catch (cause) {
      showToast(errorMessage(cause, "提示词保存失败"), "error");
    } finally {
      setPromptSaving(false);
    }
  };

  const beginEditItemPrompt = (item: AssetLibraryItem) => {
    setEditingItemPromptId(item.id);
    setItemPromptDraft(item.prompt ?? "");
  };

  const saveItemPrompt = async (item: AssetLibraryItem) => {
    setAssetBusyId(item.id);
    try {
      await updateAssetLibraryItem(item.id, { prompt: itemPromptDraft });
      await onRefresh();
      setEditingItemPromptId(null);
      showToast(itemPromptDraft.trim() ? "提示词已保存" : "提示词已清空", "success");
    } catch (cause) {
      showToast(errorMessage(cause, "提示词保存失败"), "error");
    } finally {
      setAssetBusyId(null);
    }
  };

  return (
    <div
      ref={panelRef}
      className={`wc-asset-library-panel${dropActive ? " is-drop-active" : ""}`}
      tabIndex={-1}
      onPointerDown={focusPanel}
      onPaste={handlePaste}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <aside
        className="wc-asset-categories"
        aria-label="资产分类"
        onContextMenu={(event) => openContextMenu(event, { type: "library" })}
      >
        <button
          type="button"
          className={categoryFilter === "all" ? "is-active" : ""}
          onClick={() => setCategoryFilter("all")}
        >
          <FolderOpen aria-hidden="true" />
          <span>全部</span>
          <small>{assets.length}</small>
        </button>
        <button
          type="button"
          className={categoryFilter === "uncategorized" ? "is-active" : ""}
          onClick={() => setCategoryFilter("uncategorized")}
        >
          <Folder aria-hidden="true" />
          <span>未分类</span>
          <small>{categoryCounts.uncategorized}</small>
        </button>
        <div className="wc-asset-category-list">
          {categories.map((category) => (
            <div
              className="wc-asset-category-row"
              key={category.id}
              onContextMenu={(event) => openContextMenu(event, { type: "category", category })}
            >
              <button
                type="button"
                className={categoryFilter === category.id ? "is-active" : ""}
                onClick={() => setCategoryFilter(category.id)}
                onKeyDown={(event) =>
                  openContextMenuFromKeyboard(event, { type: "category", category })
                }
              >
                <Folder aria-hidden="true" />
                <span>{category.name}</span>
                <small>{categoryCounts.counts.get(category.id) ?? 0}</small>
              </button>
            </div>
          ))}
        </div>
        <form className="wc-asset-category-form" onSubmit={(event) => void submitCategory(event)}>
          <input
            ref={categoryInputRef}
            aria-label={editingCategoryId ? "重命名文件夹" : "新建文件夹"}
            placeholder={editingCategoryId ? "文件夹名称" : "新建文件夹"}
            value={categoryDraft}
            onChange={(event) => setCategoryDraft(event.target.value)}
            maxLength={24}
          />
          <button
            type="submit"
            aria-label={editingCategoryId ? "保存文件夹名称" : "添加文件夹"}
            title={editingCategoryId ? "保存" : "添加"}
            disabled={!categoryDraft.trim() || categoryBusy}
          >
            {categoryBusy ? (
              <LoaderCircle className="is-spinning" aria-hidden="true" />
            ) : editingCategoryId ? (
              <Pencil aria-hidden="true" />
            ) : (
              <Plus aria-hidden="true" />
            )}
          </button>
        </form>
      </aside>

      <div className="wc-asset-library-content">
        <div className="wc-resource-toolbar">
          <label className="wc-resource-search">
            <Search aria-hidden="true" />
            <input
              aria-label="搜索资产"
              placeholder="搜索资产"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className="wc-asset-kind-filter" role="group" aria-label="资产类型">
            {(["all", "image", "video", "audio", "prompt"] as const).map((kind) => (
              <button
                type="button"
                key={kind}
                className={kindFilter === kind ? "is-active" : ""}
                aria-pressed={kindFilter === kind}
                onClick={() => setKindFilter(kind)}
              >
                {kindLabel(kind)}
              </button>
            ))}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*,audio/*"
            multiple
            hidden
            onChange={(event) => void uploadFiles(event.target.files)}
          />
          <button
            type="button"
            className="wc-resource-upload"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? (
              <LoaderCircle className="is-spinning" aria-hidden="true" />
            ) : (
              <Upload aria-hidden="true" />
            )}
            导入
          </button>
          <button
            type="button"
            className="wc-asset-prompt-new"
            disabled={batch.active}
            aria-expanded={promptComposerOpen}
            onClick={() => setPromptComposerOpen((value) => !value)}
          >
            <FileText aria-hidden="true" />
            新建提示词
          </button>
          {batch.trigger}
        </div>

        {batch.toolbar}
        {!batch.active && promptComposerOpen ? (
          <div className="wc-asset-prompt-composer">
            <textarea
              aria-label="新建提示词"
              placeholder="粘贴或输入提示词，保存后就能像图片一样拖进画布"
              value={promptDraft}
              onChange={(event) => setPromptDraft(event.target.value)}
              rows={3}
              maxLength={4_000}
            />
            <div className="wc-asset-prompt-actions">
              <button
                type="button"
                onClick={() => {
                  setPromptComposerOpen(false);
                  setPromptDraft("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="is-primary"
                disabled={!promptDraft.trim() || promptSaving}
                onClick={() => void savePromptAsset()}
              >
                {promptSaving ? (
                  <LoaderCircle className="is-spinning" aria-hidden="true" />
                ) : (
                  <Plus aria-hidden="true" />
                )}
                保存提示词
              </button>
            </div>
          </div>
        ) : null}

        <div className="wc-asset-grid" onMouseLeave={() => setHoverPreview(null)}>
          {!filtered.length ? (
            <div className="wc-resource-empty">暂无资产</div>
          ) : (
            filtered.map((item) => {
              const editing = editingItemPromptId === item.id;
              return (
                <article
                  className={`wc-asset-item${batch.active ? " wc-batch-item" : ""}${assetBusyId === item.id ? " is-busy" : ""}${editing ? " is-editing" : ""}`}
                  key={item.id}
                  tabIndex={batch.active ? -1 : 0}
                  draggable={!batch.active}
                  aria-label={batch.active ? item.name : `${item.name} 资产，可拖到画布使用`}
                  onDragStart={(event) => {
                    const thumb = previewUrls.current.get(item.id) ?? null;
                    const dragKind = (item.media ? mediaKind(item.media) : null) ?? "prompt";
                    beginAssetDragGhost({
                      title: item.name,
                      thumbnailUrl: thumb,
                      kind: dragKind,
                      dataTransfer: event.dataTransfer,
                      clientX: event.clientX,
                      clientY: event.clientY,
                    });
                    startCanvasAssetDrag(event.dataTransfer, {
                      title: item.name,
                      origin: "asset-library",
                      mediaIds: [
                        ...(item.media ? [item.media.id] : []),
                        ...(item.gallery ?? []).map((media) => media.id),
                      ],
                      load: async () => {
                        if (item.media?.source === "local" && !(await readMedia(item.media.id))) {
                          showToast("资产文件已不在本机", "error");
                          return null;
                        }
                        return toInsertableAsset(item);
                      },
                    });
                  }}
                  onDragEnd={() => {
                    dropDepth.current = 0;
                    setDropActive(false);
                  }}
                  onContextMenu={(event) => openContextMenu(event, { type: "asset", item })}
                  onKeyDown={(event) => openContextMenuFromKeyboard(event, { type: "asset", item })}
                >
                  {batch.checkbox(item)}
                  <AssetPreview
                    item={item}
                    onUrl={(url) => previewUrls.current.set(item.id, url)}
                    onHoverStart={(url, kind) =>
                      setHoverPreview({
                        key: item.id,
                        title: item.name,
                        thumbnailUrl: url,
                        mediaKind: kind,
                        resolveImages: async () => [url],
                      })
                    }
                    onHoverEnd={() =>
                      setHoverPreview((current) => (current?.key === item.id ? null : current))
                    }
                  />
                  <div className="wc-asset-item-body">
                    {editing ? (
                      <div className="wc-asset-prompt-edit">
                        <textarea
                          aria-label={`${item.name} 的提示词`}
                          placeholder="给这个资产写一条提示词"
                          value={itemPromptDraft}
                          onChange={(event) => setItemPromptDraft(event.target.value)}
                          rows={3}
                          maxLength={4_000}
                        />
                        <div className="wc-asset-prompt-actions">
                          <button type="button" onClick={() => setEditingItemPromptId(null)}>
                            取消
                          </button>
                          <button
                            type="button"
                            className="is-primary"
                            onClick={() => void saveItemPrompt(item)}
                          >
                            保存
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="wc-asset-item-copy">
                        <strong title={item.name}>{item.name}</strong>
                        <span className="wc-asset-item-kind">{kindLabel(item.kind)}</span>
                        {item.prompt ? (
                          <span className="wc-asset-item-prompt" title={item.prompt}>
                            {item.prompt}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>
                  {editing ? null : (
                    <div className="wc-asset-item-footer">
                      <CanvasSelect
                        ariaLabel={item.name + " 的分类"}
                        value={item.categoryId || ""}
                        options={[
                          { value: "", label: "未分类" },
                          ...categories.map((category) => ({
                            value: category.id,
                            label: category.name,
                          })),
                        ]}
                        onChange={(next) =>
                          void setAssetLibraryItemCategory(item.id, next || null)
                            .then(onRefresh)
                            .catch((cause) =>
                              showToast(errorMessage(cause, "分类更新失败"), "error"),
                            )
                        }
                        className="wc-asset-category-select"
                        variant="compact"
                        menuMinWidth={180}
                      />
                      <div className="wc-asset-item-actions">
                        <button
                          type="button"
                          className="wc-asset-action"
                          aria-label={`将 ${item.name} 加入画布`}
                          title="加入画布"
                          onClick={() => void onInsert(item)}
                        >
                          <Plus aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="wc-asset-action"
                          aria-label={`${item.prompt ? "编辑" : "添加"} ${item.name} 的提示词`}
                          title={item.prompt ? "编辑提示词" : "添加提示词"}
                          onClick={() => beginEditItemPrompt(item)}
                        >
                          <Pencil aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="wc-asset-action is-danger"
                          aria-label={`删除 ${item.name}`}
                          title="删除资产"
                          disabled={assetBusyId === item.id}
                          onClick={() => void deleteAsset(item)}
                        >
                          <Trash2 aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>
      {contextMenu ? (
        <ResourceContextMenu
          menu={contextMenu}
          categories={categories}
          onClose={() => setContextMenu(null)}
          onCreateCategory={beginCreateCategory}
          onRenameCategory={beginRenameCategory}
          onDeleteCategory={(category) => void deleteCategory(category)}
          onInsert={(item) => {
            setContextMenu(null);
            void onInsert(item);
          }}
          onMoveAsset={(item, categoryId) => void moveAsset(item, categoryId)}
        />
      ) : null}
      <CardHoverPreview source={hoverPreview} />
      {dropActive ? (
        <div className="wc-asset-drop-hint" role="status" aria-live="polite">
          <Upload aria-hidden="true" />
          <span>松开即可存入资产库</span>
        </div>
      ) : null}
    </div>
  );
}

function ResourceContextMenu({
  menu,
  categories,
  onClose,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onInsert,
  onMoveAsset,
}: {
  menu: ResourceContextMenuState;
  categories: AssetLibraryCategory[];
  onClose: () => void;
  onCreateCategory: () => void;
  onRenameCategory: (category: AssetLibraryCategory) => void;
  onDeleteCategory: (category: AssetLibraryCategory) => void;
  onInsert: (item: AssetLibraryItem) => void;
  onMoveAsset: (item: AssetLibraryItem, categoryId: string | null) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<CSSProperties>({
    left: clamp(menu.clientX, 12, window.innerWidth - 232),
    top: clamp(menu.clientY, 12, window.innerHeight - 160),
  });

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const next = {
      left: clamp(menu.clientX, 12, window.innerWidth - element.offsetWidth - 12),
      top: clamp(menu.clientY, 12, window.innerHeight - element.offsetHeight - 12),
    };
    setPosition((current) =>
      current.left === next.left && current.top === next.top ? current : next,
    );
  }, [categories.length, menu.clientX, menu.clientY, menu.type]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() =>
      menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus(),
    );
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      onClose();
    };
    const dismissWithKeyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", dismissOutside);
    window.addEventListener("keydown", dismissWithKeyboard);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", dismissOutside);
      window.removeEventListener("keydown", dismissWithKeyboard);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  const label =
    menu.type === "asset"
      ? `${menu.item.name} 资产操作`
      : menu.type === "category"
        ? `${menu.category.name} 文件夹操作`
        : "资产库操作";

  return createPortal(
    <div
      ref={menuRef}
      className="wc-context-menu wc-resource-context-menu"
      role="menu"
      aria-label={label}
      data-wc-preserve-drawers
      data-wc-block-canvas-shortcuts
      style={position}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {menu.type === "asset" ? (
        <>
          <button role="menuitem" type="button" onClick={() => onInsert(menu.item)}>
            <Plus aria-hidden="true" />
            加入画布
          </button>
          <span className="wc-context-menu-divider" aria-hidden="true" />
          <span className="wc-resource-context-heading">移动到文件夹</span>
          <button
            role="menuitemradio"
            type="button"
            aria-checked={!menu.item.categoryId}
            className={!menu.item.categoryId ? "is-current" : undefined}
            onClick={() => onMoveAsset(menu.item, null)}
          >
            <FolderOpen aria-hidden="true" />
            <span>未分类</span>
            {!menu.item.categoryId ? <Check aria-hidden="true" /> : null}
          </button>
          {categories.map((category) => {
            const current = menu.item.categoryId === category.id;
            return (
              <button
                role="menuitemradio"
                type="button"
                aria-checked={current}
                className={current ? "is-current" : undefined}
                key={category.id}
                onClick={() => onMoveAsset(menu.item, category.id)}
              >
                <Folder aria-hidden="true" />
                <span>{category.name}</span>
                {current ? <Check aria-hidden="true" /> : null}
              </button>
            );
          })}
        </>
      ) : (
        <>
          <button role="menuitem" type="button" onClick={onCreateCategory}>
            <FolderPlus aria-hidden="true" />
            新建文件夹
          </button>
          {menu.type === "category" ? (
            <>
              <button role="menuitem" type="button" onClick={() => onRenameCategory(menu.category)}>
                <Pencil aria-hidden="true" />
                重命名
              </button>
              <span className="wc-context-menu-divider" aria-hidden="true" />
              <button
                role="menuitem"
                type="button"
                className="is-danger"
                onClick={() => onDeleteCategory(menu.category)}
              >
                <Trash2 aria-hidden="true" />
                删除文件夹
              </button>
              <span className="wc-resource-context-note">文件夹内资产将移至未分类</span>
            </>
          ) : null}
        </>
      )}
    </div>,
    document.body,
  );
}

function AssetPreview({
  item,
  onHoverStart,
  onHoverEnd,
  onUrl,
}: {
  item: AssetLibraryItem;
  /** 悬停缩略图时把可预览的媒资交给上层浮出大图快览（音频/提示词不触发）。 */
  onHoverStart?: (url: string, kind: "image" | "video") => void;
  onHoverEnd?: () => void;
  /** 缩略图地址就绪后回传给外层，供拖拽小卡复用（不额外发请求）。 */
  onUrl?: (url: string) => void;
}) {
  const galleryCount = item.gallery?.length ?? 0;
  const isImage =
    item.kind === "image" ||
    (item.kind === "card" && Boolean(item.media?.mimeType.startsWith("image/")));
  const isVideo = item.kind === "video" && Boolean(item.media?.mimeType.startsWith("video/"));
  // 卡片网格里 100 张 2K 原图同时进 <img> 是"拖一下鼠标就发黏"的主因：
  // 图片走 thumb 变体（本地缩略管线 / 服务端 variant=thumb），只有视频才
  // 拿原图（缩略端点不产视频封面，播放器也要原字节）。
  const thumbnail = useMediaThumbUrl(isVideo ? null : item.media);
  const playback = useMediaUrl(isVideo ? item.media : null);
  const url = isVideo ? playback.url : thumbnail.url;
  const missing = isVideo ? playback.missing : thumbnail.missing;
  const lastReportedUrl = useRef<string | null>(null);
  useEffect(() => {
    if (url && lastReportedUrl.current !== url) {
      lastReportedUrl.current = url;
      onUrl?.(url);
    }
  }, [url, onUrl]);
  const canPreview = Boolean(url) && !missing && (isImage || isVideo);
  const hoverProps =
    canPreview && url
      ? {
          onMouseEnter: () => onHoverStart?.(url, isVideo ? "video" : "image"),
          onMouseLeave: () => onHoverEnd?.(),
        }
      : {};
  if (item.kind === "prompt")
    return (
      <div className="wc-asset-preview wc-asset-preview--prompt">
        <FileText aria-hidden="true" />
      </div>
    );
  if (item.kind === "card" && !url)
    return (
      <div className="wc-asset-preview wc-asset-preview--placeholder">
        <FileText aria-hidden="true" />
      </div>
    );
  if (isImage) {
    return (
      <div className="wc-asset-preview" {...hoverProps}>
        {url && !missing ? (
          <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />
        ) : (
          <ImageIcon aria-hidden="true" />
        )}
        {galleryCount > 0 ? (
          <span
            className="wc-asset-gallery-badge"
            title={`共 ${galleryCount + 1} 张图片`}
          >{`+${galleryCount}`}</span>
        ) : null}
      </div>
    );
  }
  if (isVideo)
    return (
      <div className="wc-asset-preview" {...hoverProps}>
        {url && !missing ? (
          <>
            <video src={url} muted preload="none" playsInline />
            <span className="wc-asset-video-badge" aria-hidden="true">
              <Play aria-hidden="true" />
            </span>
          </>
        ) : (
          <Film aria-hidden="true" />
        )}
      </div>
    );
  return (
    <div className="wc-asset-preview wc-asset-preview--placeholder">
      <Music2 aria-hidden="true" />
    </div>
  );
}

function mediaKind(media: CanvasMedia): Exclude<AssetLibraryKind, "card" | "prompt"> | null {
  if (media.mimeType.startsWith("image/")) return "image";
  if (media.mimeType.startsWith("video/")) return "video";
  if (media.mimeType.startsWith("audio/")) return "audio";
  return null;
}

function canvasMediaSignature(nodes = useCanvasStore.getState().nodes) {
  return nodes
    .flatMap((node) => (node.data.media ? [node.data.media.id] : []))
    .sort()
    .join("\n");
}

function fileKind(file: File): "image" | "video" | "audio" | null {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  return null;
}

function toInsertableAsset(item: AssetLibraryItem): InsertableAsset | null {
  if (item.kind === "card") {
    if (item.media)
      return { kind: "image", body: item.prompt, media: item.media, extraMedia: item.gallery };
    if (item.prompt) return { kind: "text", body: item.prompt, media: null, extraMedia: [] };
    return null;
  }
  if (item.kind === "prompt")
    return item.prompt ? { kind: "text", body: item.prompt, media: null, extraMedia: [] } : null;
  if (!item.media) return null;
  return { kind: item.kind, body: item.prompt, media: item.media, extraMedia: item.gallery };
}

function kindLabel(kind: KindFilter) {
  return (
    {
      all: "全部",
      card: "卡片",
      image: "图片",
      video: "视频",
      audio: "音频",
      prompt: "提示词",
    } as const
  )[kind];
}

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
