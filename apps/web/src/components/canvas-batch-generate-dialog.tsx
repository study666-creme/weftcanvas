import { useEffect, useRef, useState } from "react";

import {
  resolveBatchGenerationPlans,
  quoteBatchGeneration,
  submitBatchGeneration,
  totalBatchQuoteCreditMicros,
  type BatchGenerationPlan,
  type BatchGenerationQuoteItem,
  type BatchGenerationSkip,
  type BatchSubmitItemState,
  type BatchSubmitReport,
} from "../lib/batch-generation";
import { formatCreditMicros } from "../lib/generation-billing";
import { useGenerationStore } from "../state/generation-store";
import { useIdentityStore } from "../state/identity-store";
import { useToastStore } from "../state/toast-store";
import type { ModelModality, PublicModel } from "@weftcanvas/contracts";

type Stage = "loading" | "confirm" | "running" | "done";

const GENERATION_MODALITIES: ModelModality[] = ["image", "video", "audio"];

const STATE_ICONS: Record<BatchSubmitItemState["status"], string> = {
  pending: "·",
  submitting: "◐",
  submitted: "✓",
  failed: "✕",
  ambiguous: "¿",
  skipped: "–",
};

/**
 * 框选一批生成节点后的「批量生成」弹窗：逐节点报价 → 整单确认（合计积分）→
 * 顺序提交 → 结果汇总。每个节点用自己的模型/参数/引用，提交走与节点面板完全
 * 相同的幂等链路；余额不足或登录失效时整批中止，其余单节点失败不拖累整批。
 */
export function CanvasBatchGenerateDialog({
  nodeIds,
  onClose,
}: {
  nodeIds: string[];
  onClose: () => void;
}) {
  const openAccount = useIdentityStore((state) => state.openDialog);
  const identityStatus = useIdentityStore((state) => state.status);
  const showToast = useToastStore((state) => state.show);
  const [stage, setStage] = useState<Stage>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [plans, setPlans] = useState<BatchGenerationPlan[]>([]);
  const [skipped, setSkipped] = useState<BatchGenerationSkip[]>([]);
  const [quotes, setQuotes] = useState<BatchGenerationQuoteItem[]>([]);
  const [itemStates, setItemStates] = useState<BatchSubmitItemState[]>([]);
  const [report, setReport] = useState<BatchSubmitReport | null>(null);
  const [retryNote, setRetryNote] = useState<string | null>(null);
  const abortRef = useRef(false);
  // 选区快照：弹窗打开那一刻的选中集合就固定为本批。提交期间 watchJob 会把
  // 完成的任务写回节点，画布 nodes 变化会让工具栏重算出新的 nodeIds 数组引用，
  // 不能让它触发这里重新解析+重新报价。
  const nodeIdsRef = useRef(nodeIds);
  const [idsKey] = useState(() => nodeIds.join("\u0000"));

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // 三个模态的目录并行拉齐（有缓存时是本地立即返回），缺目录就无法把
        // 节点上保存的 modelId 解析成可用模型。
        await Promise.all(
          GENERATION_MODALITIES.map((modality) =>
            useGenerationStore.getState().loadCatalog(modality),
          ),
        );
        const catalogs = useGenerationStore.getState().catalogs;
        const modelsByModality: Record<ModelModality, readonly PublicModel[]> = {
          image: catalogs.image?.data?.models ?? [],
          video: catalogs.video?.data?.models ?? [],
          audio: catalogs.audio?.data?.models ?? [],
          text: catalogs.text?.data?.models ?? [],
        };
        const resolved = await resolveBatchGenerationPlans(nodeIdsRef.current, modelsByModality);
        if (cancelled) return;
        setPlans(resolved.plans);
        setSkipped(resolved.skipped);
        setStage("confirm");
        const items = await quoteBatchGeneration(resolved.plans, {
          onItemSettled: (item) => {
            if (cancelled) return;
            setQuotes((current) => [...current, item]);
          },
        });
        if (cancelled) return;
        setQuotes(items);
      } catch (cause) {
        if (cancelled) return;
        setLoadError(cause instanceof Error ? cause.message : "批量生成初始化失败");
        setStage("confirm");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (stage === "running") {
        // 提交进行中 Esc 只标记取消剩余节点，不直接关窗，避免误触后看不到结果。
        abortRef.current = true;
        event.preventDefault();
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", closeOnEscape, true);
    return () => window.removeEventListener("keydown", closeOnEscape, true);
  }, [onClose, stage]);

  const quotesReady = stage === "confirm" && quotes.length === plans.length;
  const totalCredits = totalBatchQuoteCreditMicros(quotes);
  const quoteFailedCount = quotes.filter((item) => !item.quote).length;
  const startable = quotesReady && plans.length > 0 && quoteFailedCount < plans.length;

  const start = async () => {
    if (!startable) return;
    if (identityStatus !== "authenticated") {
      openAccount("login");
      return;
    }
    const items = quotes.flatMap((item) =>
      item.quote ? [{ plan: item.plan, quote: item.quote }] : [],
    );
    abortRef.current = false;
    setRetryNote(null);
    setItemStates(
      items.map((item) => ({
        nodeId: item.plan.nodeId,
        label: item.plan.label,
        status: "pending" as const,
        message: null,
      })),
    );
    setStage("running");
    const result = await submitBatchGeneration(items, {
      onItemState: (state) =>
        setItemStates((current) =>
          current.map((existing) => (existing.nodeId === state.nodeId ? state : existing)),
        ),
      onRetry: () => setRetryNote("网络不稳定，正在自动重试提交"),
      shouldAbort: () => abortRef.current,
    });
    setReport(result);
    if (result.submitted.length)
      showToast(`已提交 ${result.submitted.length} 个生成任务`, "success");
    setStage("done");
  };

  const running = stage === "running";
  const doneCount = report ? report.submitted.length : 0;

  return (
    <div className="wc-batch-prompt-backdrop" onPointerDown={running ? undefined : onClose}>
      <div
        className="wc-batch-prompt-dialog"
        role="dialog"
        aria-label="批量生成"
        onPointerDown={(event) => event.stopPropagation()}
        data-wc-block-canvas-shortcuts
      >
        <header className="wc-batch-prompt-head">
          <h2>批量生成</h2>
          <span className="wc-batch-prompt-count">
            {stage === "loading"
              ? "正在解析选中节点…"
              : stage === "confirm"
                ? `${plans.length} 个节点待生成${skipped.length ? `，${skipped.length} 个无法参与` : ""}`
                : stage === "running"
                  ? "正在逐节点提交…"
                  : `已提交 ${doneCount} 个任务`}
          </span>
        </header>

        {loadError ? <div className="wc-batch-gen-note is-error">{loadError}</div> : null}

        {stage === "confirm" ? (
          <div className="wc-batch-gen-list">
            {skipped.length ? (
              <div className="wc-batch-gen-skipped">
                {skipped.map((item) => (
                  <div key={item.nodeId} className="wc-batch-gen-row is-skipped">
                    <span className="wc-batch-gen-row-name">{item.label}</span>
                    <span className="wc-batch-gen-row-note">{item.reason}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {plans.map((plan, index) => {
              const quote = quotes.find((item) => item.plan.nodeId === plan.nodeId);
              return (
                <div key={plan.nodeId} className="wc-batch-gen-row">
                  <span className="wc-batch-gen-row-name">{plan.label}</span>
                  <span className="wc-batch-gen-row-model">{plan.model.label}</span>
                  <span
                    className={`wc-batch-gen-row-credit${quote && !quote.quote ? " is-error" : ""}`}
                  >
                    {quote
                      ? quote.quote
                        ? formatCreditMicros(quote.quote.creditMicros)
                        : (quote.error ?? "报价失败")
                      : "…"}
                  </span>
                  <span className="wc-batch-gen-row-index">{index + 1}</span>
                </div>
              );
            })}
            {!plans.length && !skipped.length && !loadError ? (
              <div className="wc-batch-gen-note">选中的节点里没有可批量生成的生成节点</div>
            ) : null}
            {plans.length && quotesReady ? (
              <div className="wc-batch-gen-total">
                <span>合计 {plans.length} 个节点</span>
                <strong>{formatCreditMicros(totalCredits)} 积分</strong>
              </div>
            ) : null}
            {retryNote ? <div className="wc-batch-gen-note">{retryNote}</div> : null}
          </div>
        ) : null}

        {stage === "running" || stage === "done" ? (
          <div className="wc-batch-gen-list">
            {itemStates.map((state) => (
              <div key={state.nodeId} className={`wc-batch-gen-row is-${state.status}`}>
                <span className="wc-batch-gen-row-state">{STATE_ICONS[state.status]}</span>
                <span className="wc-batch-gen-row-name">{state.label}</span>
                <span className="wc-batch-gen-row-note">{state.message ?? ""}</span>
              </div>
            ))}
            {stage === "done" && report ? (
              <div className="wc-batch-gen-note">
                成功 {report.submitted.length} · 失败 {report.failed.length} · 待确认{" "}
                {report.ambiguous.length} · 跳过 {report.skipped.length}
              </div>
            ) : null}
            {stage === "running" && retryNote ? (
              <div className="wc-batch-gen-note">{retryNote}</div>
            ) : null}
          </div>
        ) : null}

        <footer className="wc-batch-prompt-foot">
          {stage === "confirm" ? (
            <>
              <button type="button" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="is-primary"
                disabled={!startable}
                onClick={() => void start()}
              >
                {plans.length
                  ? !quotesReady
                    ? "正在获取报价…"
                    : quoteFailedCount
                      ? `${plans.length - quoteFailedCount} 个节点可报价，其余失败`
                      : `开始生成 · ${formatCreditMicros(totalCredits)} 积分`
                  : "没有可生成的节点"}
              </button>
            </>
          ) : stage === "running" ? (
            <>
              <button type="button" onClick={() => (abortRef.current = true)}>
                取消剩余
              </button>
              <button type="button" onClick={onClose}>
                后台运行
              </button>
            </>
          ) : (
            <button type="button" className="is-primary" onClick={onClose}>
              完成
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
