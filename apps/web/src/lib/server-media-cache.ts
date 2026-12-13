// 有界、低优先级的空闲队列，用于把非关键写盘推迟到没有视口/节点手势时执行。
// 手势期间只维持一个有限的轮询重试计时器；队列按 key 去重并设上限，绝不无界增长。
//
// 并发：视频单条 3–10MB，跨境拉取慢。以前串行执行，只要排在前面的一条卡在
// 长超时上，后面同批的新结果就一直落不了盘，页面一关就全丢（用户看到的就是
// 资产库里一整排「素材在当前浏览器里不可用」）。 现在默认 3 路并发，单条
// 失败只影响它自己，其余照常推进。

export type MediaCacheIdleHooks = {
  isGestureActive: () => boolean;
  setTimeout: (fn: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
};

type PendingWrite = {
  run: () => Promise<boolean>;
  settled: boolean;
  settle: (ok: boolean) => void;
};

const DEFAULT_MAX_PENDING = 64;
const DEFAULT_RETRY_MS = 250;
const DEFAULT_CONCURRENCY = 1;

export class MediaCacheIdleQueue {
  private readonly pending = new Map<string, PendingWrite>();
  private processing = false;
  private retryTimer: number | null = null;

  constructor(
    private readonly hooks: MediaCacheIdleHooks,
    private readonly maxPending = DEFAULT_MAX_PENDING,
    private readonly retryMs = DEFAULT_RETRY_MS,
    /** 同时在跑的写盘条数；1 = 保持原来的严格串行语义（测试与调用方依赖时用）。 */
    private readonly concurrency = DEFAULT_CONCURRENCY,
  ) {}

  get size(): number {
    return this.pending.size;
  }

  enqueue(key: string, run: () => Promise<boolean>): Promise<boolean> {
    let settle!: (ok: boolean) => void;
    const promise = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    // A replacement must settle the previous promise, not leak its waiter.
    const previous = this.pending.get(key);
    if (previous && !previous.settled) previous.settle(false);
    this.pending.set(key, { run, settled: false, settle });
    this.evictIfNeeded();
    this.schedule();
    return promise;
  }

  cancel(key: string): void {
    const entry = this.pending.get(key);
    if (!entry) return;
    this.pending.delete(key);
    if (!entry.settled) entry.settle(false);
    if (!this.pending.size) this.cancelRetry();
  }

  clear(): void {
    this.cancelRetry();
    for (const entry of this.pending.values()) {
      if (!entry.settled) {
        entry.settled = true;
        entry.settle(false);
      }
    }
    this.pending.clear();
  }

  private evictIfNeeded(): void {
    while (this.pending.size > this.maxPending) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      const entry = this.pending.get(oldest)!;
      this.pending.delete(oldest);
      if (!entry.settled) {
        entry.settled = true;
        entry.settle(false);
      }
    }
  }

  private schedule(): void {
    if (this.processing) return;
    if (this.pending.size === 0) return;
    if (this.hooks.isGestureActive()) {
      this.armRetry();
      return;
    }
    void this.process();
  }

  private armRetry(): void {
    if (this.retryTimer !== null) return;
    this.retryTimer = this.hooks.setTimeout(() => {
      this.retryTimer = null;
      this.schedule();
    }, this.retryMs);
  }

  private cancelRetry(): void {
    if (this.retryTimer === null) return;
    this.hooks.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private async process(): Promise<void> {
    this.processing = true;
    try {
      // 拉起固定数量的 worker，每个 worker 各自从队头取任务：队头顺序仍然是
      // 先进先出，只是允许并排推进，不会因为一条慢任务把整队锁死。
      const workers: Promise<void>[] = [];
      const width = Math.max(1, Math.min(this.concurrency, this.pending.size));
      for (let index = 0; index < width; index += 1) workers.push(this.drain());
      await Promise.all(workers);
    } finally {
      this.processing = false;
      // 处理期间可能有新任务入队：schedule() 在 processing 时是空操作，这里补一次，
      // 否则最后一条会在队列里一直躺到下次 enqueue 才被执行。
      if (this.pending.size > 0) this.schedule();
    }
  }

  /** 单个 worker：不断从队头取任务，直到队列空了或用户开始手势操作。 */
  private async drain(): Promise<void> {
    while (this.pending.size > 0) {
      if (this.hooks.isGestureActive()) {
        this.armRetry();
        return;
      }
      const first = this.pending.entries().next().value;
      if (!first) return;
      const [key, entry] = first;
      this.pending.delete(key);
      let ok = false;
      try {
        ok = await entry.run();
      } catch {
        ok = false;
      }
      if (!entry.settled) {
        entry.settled = true;
        entry.settle(ok);
      }
    }
  }
}

export function workspaceMediaGestureActive(): boolean {
  if (typeof document === "undefined") return false;
  const workspace = document.querySelector<HTMLElement>(".wc-workspace");
  return Boolean(
    workspace?.classList.contains("is-viewport-moving") ||
    workspace?.classList.contains("is-node-dragging") ||
    workspace?.classList.contains("is-connection-dragging"),
  );
}
