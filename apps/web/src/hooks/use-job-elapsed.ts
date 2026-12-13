import { useEffect, useRef, useState } from "react";

/** 进度与等待时长的刷新节奏：只驱动文案，不触发任何请求或状态判定。 */
export const JOB_ELAPSED_TICK_MS = 1_000;

/**
 * 一次生成任务从提交到现在的真实等待时长。
 *
 * 托管出图的进度值会在上游进入 running 后长时间钉在同一个数（例如 48），
 * 光看百分比用户根本分不清「还在出图」和「早就失败了」。把它已经等了多久
 * 如实显示出来，是唯一不需要臆测状态的诚实做法：数字在走，说明界面还活着；
 * 数字很久不动，才轮到「长时间未推进」那条提示。
 *
 * `since` 为 null（没有任务）时不启动任何计时。
 */
export function useJobElapsed(since: string | null | undefined, active: boolean) {
  const startMs = useRef<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!active || !since) {
      startMs.current = null;
      setElapsedMs(0);
      return;
    }
    const parsed = Date.parse(since);
    // 服务端时间戳可能因为时钟偏移落在未来：那时从 0 开始算，绝不显示负数。
    const origin = Number.isFinite(parsed) ? Math.min(parsed, Date.now()) : Date.now();
    startMs.current = origin;
    const read = () => setElapsedMs(Math.max(0, Date.now() - origin));
    read();
    const timer = setInterval(read, JOB_ELAPSED_TICK_MS);
    return () => clearInterval(timer);
  }, [since, active]);

  return active ? elapsedMs : 0;
}
