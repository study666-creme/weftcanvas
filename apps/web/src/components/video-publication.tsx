import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clapperboard,
  Globe2,
  LoaderCircle,
  Share2,
  Workflow,
  X,
} from "lucide-react";
import type { CanvasMedia, CanvasSubmission, VideoPost } from "@weftcanvas/contracts";
import {
  createMediaUpload,
  createRequestKey,
  publishVideo,
  listVideoPosts,
  uploadMediaBlob,
} from "../lib/api-client";
import { readMedia } from "../lib/media-store";
import { rememberVideoFrame } from "../lib/local-media-thumb";
import type { HomeWorkOrigin } from "../lib/home-data";
import { readProject } from "../lib/project-library";
import { useCloudProjectStore } from "../state/cloud-project-store";
import {
  extractPublicCanvas,
  legacyFromCanvas,
  stepName,
  stepParameters,
} from "../lib/video-workflow";
import { useCanvasStore } from "../state/canvas-store";
import { useIdentityStore } from "../state/identity-store";
import { ShareLink } from "./share-link";
import { videoWorkUrl } from "../lib/work-share";
import { captureCoverFrame } from "../lib/video-cover";
import { CoverTools, useVideoCover } from "./video-cover";
import "../video-publication.css";

// Decode one local shot at a time. Keep the overview static for every visitor.
async function shotPoster(file: CanvasMedia) {
  if (!file.mimeType.startsWith("video/")) return;
  const stored = await readMedia(file.id).catch(() => null);
  if (!stored?.blob) return;
  const video = document.createElement("video");
  const url = URL.createObjectURL(stored.blob);
  try {
    video.muted = true;
    video.preload = "auto";
    const ready = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), 4500);
      video.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve(true);
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        resolve(false);
      };
      video.src = url;
    });
    if (!ready) return;
    const poster = captureCoverFrame(video, 320);
    return poster && poster.length <= 45000 ? poster : undefined;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function remoteMediaId(media: CanvasMedia) {
  return media.serverId && !media.serverId.startsWith("phm_")
    ? media.serverId
    : media.source === "server"
      ? media.id
      : null;
}

async function uploadLocalMedia(media: CanvasMedia) {
  const kind = media.mimeType.startsWith("audio/")
    ? "audio"
    : media.mimeType.startsWith("image/")
      ? "image"
      : "video";
  const stored = await readMedia(media.id);
  if (!stored?.blob) throw new Error("本地素材不存在，请先恢复素材。");
  // A retry on the same local media must reuse its upload. Imported filenames
  // and idempotency keys never appear in the public list.
  const key = "video-post:" + media.id + ":" + (stored.storedAt ?? 0);
  const intent = await createMediaUpload({
    idempotencyKey: /^[a-z0-9_.:-]{8,128}$/i.test(key) ? key : createRequestKey("video-post"),
    name: stored.name.slice(0, 255),
    mimeType: stored.mimeType,
    kind,
    size: stored.blob.size,
  });
  const ready = intent.upload
    ? await uploadMediaBlob(intent.media, intent.upload, stored.blob)
    : intent.media;
  if (ready.status !== "ready") throw new Error("上传尚未完成，请稍后再试。");
  return ready.id;
}

export default function VideoPublication({
  nodeId,
  nodeTitle,
  media,
  url,
  projectId,
  origin,
  onClose,
  onPosted,
}: {
  nodeId?: string;
  nodeTitle?: string;
  media: CanvasMedia;
  url: string;
  projectId?: string;
  origin?: HomeWorkOrigin;
  onClose: () => void;
  onPosted?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const session = useIdentityStore((state) => state.session);
  const [accountId] = useState(() => session?.user.id);
  const changed = session?.user.id !== accountId;
  const [title, setTitle] = useState(() => nodeTitle?.trim().slice(0, 72) ?? "");
  // A history entry is not necessarily from the active project. Re-read its
  // snapshot and check the media identity before showing any editable text.
  const [source] = useState(() => {
    if (!origin)
      return nodeId ? extractPublicCanvas(useCanvasStore.getState(), nodeId, media.id) : null;
    if (origin.type !== "project") return null;
    try {
      const project = readProject(origin.projectId);
      return project ? extractPublicCanvas(project, origin.nodeId, media.id) : null;
    } catch {
      return null;
    }
  });
  const graph = source?.graph;
  const [progress, setProgress] = useState(0);
  const [own, setOwn] = useState<VideoPost[]>([]);
  const [updatePostId, setUpdatePostId] = useState("");
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    void listVideoPosts({ mine: true, limit: 48, signal: controller.signal })
      .then(({ posts }) => {
        if (!controller.signal.aborted) setOwn(posts);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [accountId]);
  const scope =
    origin?.type === "project" && useCloudProjectStore.getState().links[origin.projectId]
      ? origin.projectId
      : projectId;
  const [share, setShare] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState(false);
  const [posted, setPosted] = useState<VideoPost | null>(null);
  const [phase, setPhase] = useState<"upload" | "publish" | null>(null);
  const [error, setError] = useState("");
  const cover = useVideoCover(player, () => {
    setAccepted(false);
    setError("");
  });
  const remoteId = remoteMediaId(media);
  const href = posted ? videoWorkUrl(posted.id) : "";
  const busy = phase !== null;
  const close = () => {
    if (!busy) (posted && onPosted ? onPosted : onClose)();
  };
  useEffect(() => {
    const box = dialog.current!;
    box.showModal();
    return () => box.close();
  }, []);
  const submit = async () => {
    if (busy || cover.reading || cover.error || changed || !accepted || !title.trim() || !session)
      return;
    setError("");
    setPhase(remoteId ? "publish" : "upload");
    try {
      player.current?.pause();
      if (player.current) void rememberVideoFrame(media.id, player.current);
      const poster = cover.selection?.jpeg ?? captureCoverFrame(player.current);
      const mediaId = remoteId ?? (await uploadLocalMedia(media));
      const checkAccount = () => {
        if (session.user.id !== useIdentityStore.getState().session?.user.id)
          throw new Error("账号状态已更改，请重新打开发布窗口。");
      };
      checkAccount();
      let canvas: CanvasSubmission | undefined;
      if (share && source && graph) {
        setPhase("upload");
        setProgress(0);
        const bindings: CanvasSubmission["bindings"] = [];
        let posterBudget = 360000;
        for (const [key, file] of source.files) {
          checkAccount();
          const remote = remoteMediaId(file);
          const id = file.id === media.id ? mediaId : (remote ?? (await uploadLocalMedia(file)));
          const clip =
            file.id !== media.id && posterBudget > 45000 ? await shotPoster(file) : undefined;
          posterBudget -= clip?.length ?? 0;
          bindings.push({ key, mediaId: id, projectId: remote ? scope : undefined, poster: clip });
          setProgress(bindings.length);
        }
        canvas = {
          graph: {
            ...graph,
            nodes: graph.nodes.map((step) => ({ ...step, prompt: edits[step.id] ?? step.prompt })),
          },
          bindings,
        };
      }
      checkAccount();
      setPhase("publish");
      const workflow = canvas ? legacyFromCanvas(canvas.graph) : null;
      const result = await publishVideo({
        mediaId,
        projectId: remoteId ? scope : undefined,
        title: title.trim(),
        poster,
        workflow,
        canvas,
        updatePostId: updatePostId || undefined,
      });
      setPosted(result);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.name !== "ZodError"
          ? cause.message
          : "发布没有完成，请检查标题和流程内容后重试。",
      );
    } finally {
      setPhase(null);
    }
  };
  return createPortal(
    <dialog
      ref={dialog}
      className="wc-publish nodrag nowheel nopan"
      aria-label="发布视频"
      aria-modal="true"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="wc-publish-shell">
        <header>
          <Share2 />
          <strong>{posted ? "发布成功" : "发布视频"}</strong>
          <button type="button" aria-label="关闭发布窗口" disabled={busy} onClick={close}>
            <X />
          </button>
        </header>
        <div className="wc-publish-layout">
          <div
            className="wc-cover-stage"
            {...cover.dropHandlers(busy || !!posted || changed || !session)}
          >
            <div className="wc-cover-view">
              <video ref={player} src={url} controls playsInline preload="auto" />
              {!posted && cover.selection && <img src={cover.selection.jpeg} alt="待发布的封面" />}
            </div>
            {!posted && !changed && session && <CoverTools cover={cover} disabled={busy} />}
          </div>
          {changed ? (
            <section className="wc-publish-done">
              <h2>账号状态已更改</h2>
              <p>请关闭窗口并在确认账号后重新选择视频。</p>
            </section>
          ) : posted ? (
            <section className="wc-publish-done">
              <Check />
              <h2>已发布到灵感广场</h2>
              <p>
                {posted.title} · {posted.hasWorkflow ? "成片与流程公开" : "仅成片公开"}
              </p>
              <a className="is-main" href={href} target="_blank" rel="noopener noreferrer">
                查看作品
                <ArrowUpRight />
              </a>
              <ShareLink title={posted.title} href={href} className="wc-publish-link" />
              {posted.hasWorkflow && (
                <ShareLink
                  title={posted.title}
                  href={videoWorkUrl(posted.id, "canvas")}
                  kind="画布"
                  className="wc-publish-link"
                />
              )}
              <p>可在「灵感广场 · 我的发布」停止公开流程或撤回作品。</p>
            </section>
          ) : !session ? (
            <section className="wc-publish-done">
              <Clapperboard />
              <h2>登录后分享视频</h2>
              <p>作品会以你的账号名义公开。你可以单独决定是否分享创作流程。</p>
              <button
                className="is-main"
                type="button"
                onClick={() => {
                  onClose();
                  useIdentityStore.getState().openDialog("login");
                }}
              >
                登录账号
              </button>
            </section>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <div className="wc-publish-fields">
                <label className="wc-publish-title">
                  作品名称
                  <input
                    placeholder="给这段视频起个名字"
                    value={title}
                    maxLength={72}
                    required
                    disabled={busy}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                {own.length > 0 && (
                  <label className="wc-publish-title">
                    发布位置
                    <select
                      aria-label="发布位置"
                      disabled={busy}
                      value={updatePostId}
                      onChange={(event) => {
                        setUpdatePostId(event.target.value);
                        setAccepted(false);
                      }}
                    >
                      <option value="">按成片内容自动匹配</option>
                      {own.map((item) => (
                        <option key={item.id} value={item.id}>
                          只更新《{item.title}》原链接
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="wc-publish-identity">
                  <Globe2 />
                  <span>{session.user.displayName} · 所有人可见</span>
                </div>
                <label className="wc-publish-option">
                  <Workflow />
                  <span>
                    <strong>公开创作流程</strong>
                    <small>
                      {share && graph
                        ? graph.nodes.length +
                          " 个节点 · " +
                          graph.edges.length +
                          " 条连线 · " +
                          graph.groups.length +
                          " 个分组 · " +
                          source?.files.size +
                          " 份素材"
                        : graph
                          ? "关闭时，观众只能看到成片"
                          : origin
                            ? "没有找到对应的画布流程，可以单独分享成片"
                            : "画布有不支持的节点或超出公开限制，可单独分享成片"}
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="公开创作流程"
                    checked={share}
                    disabled={!graph || busy}
                    onChange={(e) => {
                      setShare(e.target.checked);
                      setAccepted(false);
                    }}
                  />
                </label>
                {share && graph && (
                  <div className="wc-publish-steps">
                    <p>
                      将公开整张画布，包含其他分支、节点名称、文字、模型参数、参考图及原始影音。访客可查看并复刻，已保存的副本无法收回。请核对下列内容，改写公开文字不会改动原画布。
                      {source &&
                        " 素材共 " +
                          (
                            [...source.files.values()].reduce((sum, m) => sum + m.size, 0) / 1048576
                          ).toFixed(1) +
                          " MB，本地素材将上传并占用云端存储。"}
                      {graph.groups.length > 0 && (
                        <>
                          <br />
                          分组 · {graph.groups.map((g) => g.name).join("、")}
                        </>
                      )}
                    </p>
                    {graph.nodes.map((step, i) => (
                      <details key={step.id}>
                        <summary>
                          <b>
                            {i + 1} · {step.id === graph.result ? "成片" : stepName[step.kind]}
                          </b>
                          <span>{step.title || edits[step.id] || step.prompt}</span>
                          <ChevronDown />
                        </summary>
                        {step.asset && (
                          <small>
                            公开原始{stepName[step.kind]} · {source?.files.get(step.asset)?.name}
                          </small>
                        )}
                        {stepParameters(step) && <small>{stepParameters(step)}</small>}
                        <textarea
                          rows={3}
                          maxLength={16000}
                          aria-label={"步骤 " + (i + 1) + " 公开文字"}
                          value={edits[step.id] ?? step.prompt}
                          placeholder="不公开文字"
                          disabled={busy}
                          onChange={(e) => {
                            setEdits({ ...edits, [step.id]: e.target.value });
                            setAccepted(false);
                          }}
                        />
                      </details>
                    ))}
                  </div>
                )}
                <p>
                  {!cover.selection && "未单独设置封面时，将使用发布时的视频画面。"}
                  {!remoteId ? "将上传这段本地视频，占用云端存储。" : ""}
                  同一账号重复发布相同视频会更新原链接的标题与流程设置。删除本次使用的云端视频会一并下架作品。
                </p>
              </div>
              <footer>
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={accepted}
                    onChange={(e) => setAccepted(e.target.checked)}
                  />
                  我确认有权公开{share ? "整张画布及所有素材" : "这段视频"}
                  {cover.selection?.source === "图片" && "和所选封面"}
                  {share && "，允许他人复刻"}
                </label>
                {error && <p role="alert">{error}</p>}
                <button
                  type="submit"
                  className="is-main"
                  disabled={busy || cover.reading || !!cover.error || !title.trim() || !accepted}
                >
                  {busy ? (
                    <>
                      <LoaderCircle />
                      {phase === "upload" && share && source
                        ? "正在上传 " + progress + " / " + source.files.size
                        : phase === "upload"
                          ? "正在上传…"
                          : "正在发布…"}
                    </>
                  ) : (
                    <>
                      <Share2 />
                      {share ? "发布视频和流程" : "仅发布视频"}
                    </>
                  )}
                </button>
              </footer>
            </form>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
