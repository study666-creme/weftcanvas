import { useEffect, useState } from "react";
import { ListChecks, Check, Trash2 } from "lucide-react";
import {
  batchAssetName,
  changeAssetBatch,
  listAssetLibraryCategories,
  isProjectAssetInboxCategory,
  type AssetLibraryCategory,
} from "../lib/asset-library-store";
import { requestConfirmation } from "../lib/confirmation";
import { useToastStore } from "../state/toast-store";
import "../asset-batch.css";

type Entry = { id: string; name: string; updatedAt: number };
type Options<T extends Entry> = {
  visible: T[];
  filter: string;
  scope?: string;
  categories?: AssetLibraryCategory[];
  refresh: () => void | Promise<void>;
  remove?: (items: T[]) => Promise<number>;
};

export function useAssetBatch<T extends Entry>({
  visible,
  filter,
  scope,
  categories,
  refresh,
  remove,
}: Options<T>) {
  const [active, enable] = useState(false);
  const [marked, mark] = useState<{ key: string; ids: Set<string> }>({ key: "", ids: new Set() });
  const [prefix, rename] = useState("");
  const [folder, move] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, load] = useState<AssetLibraryCategory[]>([]);
  const [error, report] = useState("");
  useEffect(() => {
    enable(false);
    rename("");
    move("");
  }, [scope]);
  const key = JSON.stringify([filter, scope]);
  const ids = marked.key === key ? marked.ids : new Set<string>();
  const selected = visible.filter((item) => ids.has(item.id));
  const count = selected.length;
  const all = !!count && count === visible.length;
  const folders = (categories ?? loaded).filter(
    (item) => !scope || !isProjectAssetInboxCategory(item.id),
  );
  useEffect(() => {
    mark({ key, ids: new Set() });
    report("");
  }, [key]);
  useEffect(() => {
    if (!active || categories || scope) return;
    let live = true;
    void listAssetLibraryCategories()
      .then((items) => {
        if (live) load(items);
      })
      .catch(() => {
        if (live) report("文件夹读取失败");
      });
    return () => {
      live = false;
    };
  }, [active, categories, scope]);
  function finish() {
    mark({ key, ids: new Set() });
    enable(false);
    rename("");
    move("");
    report("");
  }
  async function apply(deleting: boolean) {
    if (!count || busy) return;
    setBusy(true);
    report("");
    try {
      if (deleting) {
        const yes = await requestConfirmation({
          title: "批量删除资产",
          description: "确认删除选中的 " + count + " 项资产？",
          detail: remove
            ? "将释放未被引用的素材占用，已放入画布的节点不受影响。此操作不可撤销。"
            : "只从当前资产库移除，已放入画布的节点不受影响。此操作不可撤销。",
          tone: "danger",
          confirmLabel: "确认删除",
        });
        if (!yes) return;
      }
      const failed =
        deleting && remove
          ? await remove(selected)
          : await changeAssetBatch(
              selected,
              {
                prefix,
                categoryId: folder === "none" ? null : folder || undefined,
                remove: deleting,
              },
              scope,
            ).then(() => 0);
      await refresh();
      if (failed) {
        report("已删除 " + (count - failed) + " 项，另有 " + failed + " 项未完成，请刷新后核对");
        return;
      }
      finish();
      useToastStore
        .getState()
        .show((deleting ? "已删除 " : "已更新 ") + count + " 项资产", "success");
    } catch (cause) {
      report(cause instanceof Error ? cause.message : "批量操作未完成，请重新核对");
    } finally {
      setBusy(false);
    }
  }
  const trigger = (
    <button
      type="button"
      className="wc-batch-trigger"
      aria-pressed={active}
      disabled={busy || (!active && !visible.length)}
      onClick={() => (active ? finish() : enable(true))}
    >
      <ListChecks aria-hidden />
      {active ? "退出批量" : "批量编辑"}
    </button>
  );
  const toolbar = active ? (
    <div className="wc-batch-bar" role="group" aria-label="批量编辑资产">
      <button
        type="button"
        disabled={busy || !visible.length}
        onClick={() => mark({ key, ids: new Set(all ? [] : visible.map((item) => item.id)) })}
      >
        {all ? "取消全选" : "全选当前结果"}
      </button>
      <span role="status">
        已选 {count} / {visible.length}
      </span>
      <input
        disabled={busy}
        aria-label="批量改名前缀"
        placeholder="名称前缀 + 序号"
        maxLength={56}
        value={prefix}
        onChange={(e) => rename(e.target.value)}
      />
      <select
        disabled={busy}
        value={folder}
        aria-label="批量移动到"
        onChange={(e) => move(e.target.value)}
      >
        <option value="">不移动</option>
        <option value="none">未分类</option>
        {folders.map((item) => (
          <option value={item.id} key={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="is-save"
        disabled={busy || !count || (!folder && !prefix.trim())}
        onClick={() => void apply(false)}
      >
        应用更改
      </button>
      <button
        type="button"
        className="is-remove"
        disabled={busy || !count}
        onClick={() => void apply(true)}
      >
        <Trash2 />
        批量删除
      </button>
      {count > 0 && prefix.trim() && (
        <small>
          预览 · {batchAssetName(prefix, 0, count)}
          {count > 1 ? " … " + batchAssetName(prefix, count - 1, count) : ""}
        </small>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  ) : null;
  function checkbox(item: T) {
    if (!active) return null;
    const checked = ids.has(item.id);
    return (
      <button
        type="button"
        className="wc-batch-mark"
        aria-label={"选择资产 " + item.name}
        aria-pressed={checked}
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation();
          const next = new Set(ids);
          if (checked) next.delete(item.id);
          else next.add(item.id);
          mark({ key, ids: next });
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <span>{checked && <Check />}</span>
      </button>
    );
  }
  return { active, trigger, toolbar, checkbox };
}
