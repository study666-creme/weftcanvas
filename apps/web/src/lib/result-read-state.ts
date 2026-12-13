/**
 * 「结果在来的路上」与「结果读不出来」必须能被用户一眼分开。
 *
 * 生产反馈：任务已经 `completed`，右侧结果卡却一直停在「正在读取结果」——
 * 用户无法判断后台是在出图、还是已经失败了。真正的原因通常是字节读取慢或
 * 被中止（大图整份跨公网下载、首字节要等一次归档），而不是任务没完成；但只
 * 要界面只写一句「正在读取结果」，这两种情况看上去完全一样。
 *
 * 这里把结果读取拆成三个可以如实描述、并且随时间自然推进的阶段：
 * - `first-byte`：请求已发出，还没有拿到任何可显示字节；
 * - `slow`：等待已经明显超过一次正常往返，仍然没有字节——如实说明在读；
 * - `retrying`：这次读取失败了，界面正在自动重试。
 *
 * 阶段只决定文案与时长提示，不参与任何任务状态判定：任务是否完成只由服务端
 * 快照决定，绝不由这里的计时器推断。
 */

/** 超过这个时长还没有任何可显示字节，就说明这次读取已经慢于正常值。 */
export const RESULT_READ_SLOW_AFTER_MS = 8_000;
/** 慢读状态下，界面按这个节奏刷新已等待时长。 */
export const RESULT_READ_TICK_MS = 1_000;

export type ResultReadStage = "first-byte" | "slow" | "retrying";

export function resultReadStage(options: {
  elapsedMs: number;
  retrying: boolean;
}): ResultReadStage {
  if (options.retrying) return "retrying";
  return options.elapsedMs >= RESULT_READ_SLOW_AFTER_MS ? "slow" : "first-byte";
}

/** 已等待时长：`12 秒` / `1 分 20 秒`，只用于补充说明，不替代状态。 */
export function formatElapsedWait(elapsedMs: number) {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1_000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
}

export function resultReadLabel(stage: ResultReadStage, elapsedMs: number) {
  if (stage === "retrying") return "结果读取中断，正在自动重试";
  if (stage === "slow") return `正在读取结果（已等待 ${formatElapsedWait(elapsedMs)}）`;
  return "正在读取结果";
}

/**
 * 失败态的说明必须区分「可以重试的读取失败」与「任务本身失败」——后者由任务
 * 快照的 error 决定，绝不在这里编造。
 */
export function resultReadFailureHint(attempts: number) {
  return attempts > 1
    ? "多次重试仍未读到结果。生成本身已经完成，可稍后再试或重新加载页面"
    : "没有读到结果字节。生成本身已经完成，可稍后再试或重新加载页面";
}
