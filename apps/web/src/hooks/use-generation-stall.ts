import { useEffect, useRef, useState } from "react";

/**
 * A running generation job whose upstream status and progress stay frozen for
 * a long time (for example gpt-image-2-ext reporting running/48) must not be
 * displayed as an ordinary "generating" state forever. These helpers give the
 * node surface an explicit, read-only stalled semantic without changing the
 * public job contract or creating any second POST, reservation, or artifact.
 */

export const GENERATION_STALL_THRESHOLD_MS = 3 * 60_000;
export const GENERATION_STALL_RECHECK_MS = 15_000;

export function isAdvancingGenerationStatus(status: string | null | undefined) {
  return (
    status === "reserved" ||
    status === "submitting" ||
    status === "queued" ||
    status === "running" ||
    status === "validating" ||
    status === "submission_unknown"
  );
}

export function isGenerationStalled(options: {
  status: string | null | undefined;
  lastProgressChangeAt: number;
  now: number;
  thresholdMs?: number;
}) {
  return (
    isAdvancingGenerationStatus(options.status) &&
    options.now - options.lastProgressChangeAt >=
      (options.thresholdMs ?? GENERATION_STALL_THRESHOLD_MS)
  );
}

export function useGenerationStall(options: {
  jobId: string | null;
  jobVersion: number | null;
  status: string | null;
  /**
   * 服务端这份快照自身的写入时间。有了它，"上次推进"就不是"本页面什么时候
   * 开始看这个任务"，而是服务端真实的最后一次状态变化——重新打开页面、翻到
   * 一条几分钟前就卡住的任务时，界面立刻如实显示「长时间未推进」，而不是先
   * 假装正常再等满一个阈值。
   */
  updatedAt?: string | null;
  now?: () => number;
  thresholdMs?: number;
}): boolean {
  const { jobId, jobVersion, status, updatedAt } = options;
  const thresholdMs = options.thresholdMs ?? GENERATION_STALL_THRESHOLD_MS;
  const nowRef = useRef(options.now ?? (() => Date.now()));
  nowRef.current = options.now ?? nowRef.current;

  const signature = `${jobId ?? ""}:${jobVersion ?? ""}`;
  const signatureRef = useRef(signature);
  const lastChangeAtRef = useRef(nowRef.current());
  const [, setTick] = useState(0);

  // A new job or a new public version resets the "last change" marker.
  if (signature !== signatureRef.current) {
    signatureRef.current = signature;
    lastChangeAtRef.current = nowRef.current();
  }

  const active = isAdvancingGenerationStatus(status);

  useEffect(() => {
    // Keep recomputing even while no new job snapshot arrives, so a frozen
    // running task visibly crosses into the stalled state on its own.
    if (!active) return;
    const timer = setInterval(() => setTick((value) => value + 1), GENERATION_STALL_RECHECK_MS);
    return () => clearInterval(timer);
  }, [active]);

  return isGenerationStalled({
    status,
    lastProgressChangeAt: Math.min(
      lastChangeAtRef.current,
      serverAdvanceAt(updatedAt, nowRef.current(), lastChangeAtRef.current),
    ),
    now: nowRef.current(),
    thresholdMs,
  });
}

/**
 * 把服务端 `updatedAt` 翻译成"上次推进"的时间点。时钟偏移不可信时不参与判断：
 * 只有当它落在最近一次观察之前、且没有离谱到像另一个时区时，才认为可信。
 */
function serverAdvanceAt(updatedAt: string | null | undefined, now: number, observedAt: number) {
  if (!updatedAt) return observedAt;
  const parsed = Date.parse(updatedAt);
  if (!Number.isFinite(parsed) || parsed > now) return observedAt;
  // 超过一天明显是时钟/时区问题，而不是一个真的等了一天的任务。
  if (now - parsed > 24 * 60 * 60_000) return observedAt;
  return parsed;
}
