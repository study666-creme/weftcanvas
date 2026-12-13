import { describe, expect, it } from "vitest";

import {
  formatElapsedWait,
  RESULT_READ_SLOW_AFTER_MS,
  resultReadFailureHint,
  resultReadLabel,
  resultReadStage,
} from "./result-read-state";

describe("result read feedback", () => {
  it("keeps a normal read on the plain loading copy", () => {
    expect(resultReadStage({ elapsedMs: 0, retrying: false })).toBe("first-byte");
    expect(resultReadLabel("first-byte", 0)).toBe("正在读取结果");
    expect(resultReadStage({ elapsedMs: RESULT_READ_SLOW_AFTER_MS - 1, retrying: false })).toBe(
      "first-byte",
    );
  });

  it("names the elapsed wait once a read stops looking normal", () => {
    expect(resultReadStage({ elapsedMs: RESULT_READ_SLOW_AFTER_MS, retrying: false })).toBe("slow");
    // 任务已经完成，等的是文件：文案必须写清这一点，而不是继续暗示还在出图。
    expect(resultReadLabel("slow", 12_000)).toBe("正在读取结果（已等待 12 秒）");
    expect(resultReadLabel("slow", 80_000)).toBe("正在读取结果（已等待 1 分 20 秒）");
    expect(resultReadLabel("slow", 120_000)).toBe("正在读取结果（已等待 2 分）");
  });

  it("reports an interrupted read as a retry, not as a generation failure", () => {
    expect(resultReadStage({ elapsedMs: 0, retrying: true })).toBe("retrying");
    expect(resultReadLabel("retrying", 0)).toBe("结果读取中断，正在自动重试");
  });

  it("formats waits without inventing negative or fractional values", () => {
    expect(formatElapsedWait(-5_000)).toBe("0 秒");
    expect(formatElapsedWait(999)).toBe("0 秒");
    expect(formatElapsedWait(59_999)).toBe("59 秒");
    expect(formatElapsedWait(60_000)).toBe("1 分");
  });

  it("keeps the failure hint honest about what did succeed", () => {
    expect(resultReadFailureHint(1)).toContain("生成本身已经完成");
    expect(resultReadFailureHint(3)).toContain("多次重试");
    expect(resultReadFailureHint(3)).toContain("生成本身已经完成");
  });
});
