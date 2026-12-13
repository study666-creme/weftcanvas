/**
 * 拖拽跟手小卡（自定义拖影）。
 *
 * 以前是浏览器给整张卡片拍快照当拖影：卡片有 250px 宽，快照跟着光标走时
 * 既挡视线、又因为每帧重绘大位图而发黏（用户反馈「鼠标移动延迟感有点重」）。
 * 现在把原生拖影收成一个 1×1 透明图，再用一个轻量 DOM 小卡跟着光标的
 * `drag` 事件走：只有 44px 缩略图和一行标题，transform-only 更新，
 * 不触发 React、不做逐帧解码。
 */

const GHOST_ID = "wc-asset-drag-ghost";

/** 1×1 透明 GIF：把原生拖影收掉，换成我们自己的小卡。 */
const TRANSPARENT_PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export type AssetDragGhostInput = {
  title: string;
  thumbnailUrl?: string | null;
  kind?: "image" | "video" | "audio" | "prompt";
  dataTransfer: DataTransfer;
  /** dragstart 时的光标位置；小卡首次出现就贴在这里。 */
  clientX?: number;
  clientY?: number;
};

function removeGhost() {
  document.getElementById(GHOST_ID)?.remove();
}

function labelFor(kind: AssetDragGhostInput["kind"]) {
  if (kind === "video") return "视频";
  if (kind === "audio") return "音频";
  if (kind === "prompt") return "提示词";
  return "图片";
}

/**
 * 在 dragstart 里同步调用：登记拖影并接管整段拖拽的生命周期。
 * 返回的 cleanup 会在 dragend 后自动执行，调用方无需关心。
 */
export function beginAssetDragGhost({
  title,
  thumbnailUrl,
  kind = "image",
  dataTransfer,
  clientX = 0,
  clientY = 0,
}: AssetDragGhostInput): void {
  removeGhost();
  // 必须在 dragstart 的同一个任务里设置，否则浏览器已经拍完快照。
  try {
    const pixel = new Image();
    pixel.src = TRANSPARENT_PIXEL;
    dataTransfer.setDragImage(pixel, 0, 0);
  } catch {
    // 某些浏览器不允许 setDragImage，忽略即可（只是拖影差一点）。
  }

  const ghost = document.createElement("div");
  ghost.id = GHOST_ID;
  ghost.className = "wc-drag-ghost";
  ghost.dataset.kind = kind;
  ghost.setAttribute("aria-hidden", "true");

  if (thumbnailUrl && kind !== "prompt") {
    const image = document.createElement("img");
    image.src = thumbnailUrl;
    image.alt = "";
    image.decoding = "async";
    ghost.append(image);
  }

  const copy = document.createElement("div");
  copy.className = "wc-drag-ghost-copy";
  const name = document.createElement("strong");
  name.textContent = title;
  const meta = document.createElement("span");
  meta.textContent = `拖到画布 · ${labelFor(kind)}`;
  copy.append(name, meta);
  ghost.append(copy);
  document.body.append(ghost);

  let frame = 0;
  let lastX = 0;
  let lastY = 0;
  let finished = false;

  const paint = () => {
    frame = 0;
    ghost.style.transform = `translate3d(${lastX + 14}px, ${lastY + 10}px, 0)`;
  };

  const onDrag = (event: DragEvent) => {
    if (event.clientX === 0 && event.clientY === 0) return; // 离开窗口的占位坐标
    lastX = event.clientX;
    lastY = event.clientY;
    if (!frame) frame = window.requestAnimationFrame(paint);
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    if (frame) window.cancelAnimationFrame(frame);
    window.removeEventListener("drag", onDrag);
    window.removeEventListener("dragend", finish);
    window.removeEventListener("drop", finish);
    ghost.classList.add("is-leaving");
    window.setTimeout(removeGhost, 160);
  };

  // 首次出现贴着按下点，用户不会看到它从屏幕左上角飞过来。
  lastX = clientX;
  lastY = clientY;
  ghost.style.transform = `translate3d(${lastX + 14}px, ${lastY + 10}px, 0)`;

  window.addEventListener("drag", onDrag, { passive: true });
  window.addEventListener("dragend", finish);
  window.addEventListener("drop", finish);
}
