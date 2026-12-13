/**
 * 触发一次受保护的下载：先按「取字节」的方式请求同源内容地址，再落成本地
 * objectURL 交给浏览器。失败时按状态码给出用户能看懂、也知道下一步该怎么做的文案：
 * 以前统一抛「下载失败 (503)」，用户只会以为是自己的网络问题，反复点同一个按钮。
 */
export async function downloadUrl(url: string, filename: string) {
  const response = await fetch(downloadRequestUrl(url), {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new Error(downloadFailureMessage(response.status));
  const blob = await response.blob();
  if (!blob.size) throw new Error("下载结果为空，请稍后重试");

  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename || "下载文件";
    anchor.rel = "noopener";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    // Keep the object URL alive through the browser's click dispatch.
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
  }
}

/** 状态码 → 用户口径：能重试的明确说「稍后重试」，真没了的明确说「需要重新生成」。 */
function downloadFailureMessage(status: number) {
  if (status === 503) return "上游暂时取不到这份文件，请稍后重试（503）";
  if (status === 408 || status === 504) return "取回文件超时，请稍后重试";
  if (status === 404) return "这份文件已经不可用了，需要重新生成（404）";
  if (status === 401 || status === 403) return "登录状态已失效，请重新登录后再下载";
  if (status === 429) return "请求太频繁了，请稍等几秒再试";
  return `下载失败 (${status})`;
}

function downloadRequestUrl(value: string) {
  try {
    const url = new URL(value, window.location.href);
    if (url.pathname.includes("/content")) url.searchParams.set("download", "1");
    return url.href;
  } catch {
    return value;
  }
}
