import { useEffect, useRef, useState } from "react";

import { RESULT_READ_TICK_MS } from "../lib/result-read-state";

/**
 * 结果读取的等待计时。计时器只用来把「等了多久」说清楚，不参与任何任务状态
 * 判定：任务是否完成始终只看服务端快照。`active` 为 false 时不做任何工作，
 * 也不留下计时器。
 */
export function useResultReadElapsed(active: boolean) {
  const startedAt = useRef<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!active) {
      startedAt.current = null;
      setElapsedMs(0);
      return;
    }
    startedAt.current ??= Date.now();
    setElapsedMs(Date.now() - startedAt.current);
    const timer = setInterval(() => {
      if (startedAt.current === null) return;
      setElapsedMs(Date.now() - startedAt.current);
    }, RESULT_READ_TICK_MS);
    return () => clearInterval(timer);
  }, [active]);

  return active ? elapsedMs : 0;
}
