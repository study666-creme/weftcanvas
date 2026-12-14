import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Clapperboard, ImagePlus, Info, RotateCw, Workflow } from "lucide-react";
import type { VideoPostDetail } from "@weftcanvas/contracts";
import {
  getVideoPost,
  updateVideoPoster,
  videoContentUrl,
  videoPosterUrl,
  withdrawVideo,
} from "../../lib/api-client";
import { prefersInstantMotion } from "../../lib/motion-preference";
import type { GalleryActions } from "./home-inspiration";
import { ShareLink } from "../share-link";
import { videoWorkUrl } from "../../lib/work-share";
import { ArtworkDialog } from "./artwork-dialog";
import { CoverTools, useVideoCover } from "../video-cover";

const SharedCanvas = lazy(() => import("./shared-canvas"));
const WorkflowCanvas = lazy(() => import("./workflow-canvas"));

type Props = GalleryActions & {
  videoId: string;
  initialFlow?: boolean;
  mine: boolean;
  posterRevision?: number;
  onCoverSaved: (id: string) => void;
  onChanged: () => void;
  onClose: () => void;
};

export default function Screening({
  videoId,
  initialFlow = false,
  mine,
  posterRevision,
  onCoverSaved,
  onFill,
  onClose,
  onChanged,
  onEnter,
}: Props) {
  const player = useRef<HTMLVideoElement>(null);
  const [detail, setDetail] = useState<VideoPostDetail | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [requestFlow, setFlow] = useState(initialFlow);
  const [loadedFilm, setLoadedFilm] = useState(!initialFlow);
  const [broken, setBroken] = useState(false);
  const [confirm, setConfirm] = useState<"video" | "workflow" | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const title = detail?.title ?? "视频作品";
  const film = videoContentUrl(videoId);
  const poster = detail?.hasPoster ? videoPosterUrl(detail.id, posterRevision) : undefined;
  const [editingCover, setEditingCover] = useState(false);
  const [coverError, setCoverError] = useState("");
  const cover = useVideoCover(player, () => setCoverError(""));
  const edit = (active: boolean) => {
    player.current?.pause();
    cover.reset();
    setEditingCover(active);
    setFeedback("");
    setConfirm(null);
  };
  const saveCover = async () => {
    if (
      !mine ||
      !editingCover ||
      !detail ||
      busy ||
      !cover.selection ||
      cover.reading ||
      cover.error
    )
      return;
    setBusy(true);
    setCoverError("");
    try {
      const updated = await updateVideoPoster(detail.id, cover.selection.jpeg);
      setDetail({ ...detail, hasPoster: updated.hasPoster });
      onCoverSaved(detail.id);
      edit(false);
      setFeedback("封面已更新，原作品链接不变");
    } catch (cause) {
      setCoverError(cause instanceof Error ? cause.message : "更换封面失败，请重试");
    } finally {
      setBusy(false);
    }
  };
  const workflow = detail?.workflow;
  const canvas = detail?.canvas;
  const graph = canvas ?? workflow;
  const flow = requestFlow && !!graph;
  useEffect(() => {
    let active = true;
    setError(false);
    void getVideoPost(videoId)
      .then((post) => {
        if (!active) return;
        setDetail(post);
        if (initialFlow && !post.canvas && !post.workflow) {
          setLoadedFilm(true);
          setFeedback("作者已停止公开流程，仍可观看成片");
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [videoId, retry, initialFlow]);
  const remove = async () => {
    if (!confirm || !detail || busy) return;
    setBusy(true);
    try {
      await withdrawVideo(detail.id, confirm === "workflow");
      onChanged();
      if (confirm === "video") onClose();
      else {
        setDetail({ ...detail, canvas: undefined, workflow: null, hasWorkflow: false });
        setConfirm(null);
        setFlow(false);
        setFeedback("已停止公开流程");
      }
    } catch {
      setFeedback("没有完成撤回，请稍后重试。");
    } finally {
      setBusy(false);
    }
  };
  const showFlow = (value: boolean) => {
    // Keep the same player and playhead when comparing a step to the film.
    player.current?.pause();
    if (!value) setLoadedFilm(true);
    setFlow(value);
    const current = new URL(location.href);
    if (current.searchParams.get("video") === videoId) {
      if (value) current.searchParams.set("view", "canvas");
      else current.searchParams.delete("view");
      history.replaceState(history.state, "", current);
    }
    setFeedback("");
    setConfirm(null);
  };
  const link = videoWorkUrl(videoId);
  const canvasLink = videoWorkUrl(videoId, "canvas");

  return (
    <ArtworkDialog
      title={flow ? (canvas ? title + " · 创作画布" : "创作流程") : title}
      busy={busy}
      onClose={onClose}
      onBack={flow ? () => showFlow(false) : undefined}
      onCancel={editingCover ? () => edit(false) : confirm ? () => setConfirm(null) : undefined}
    >
      {error ? (
        <div className="wc-screen-state" role="alert">
          <Info />
          作品已撤回，或暂时无法打开
          <button type="button" className="wc-home-button" onClick={() => setRetry((v) => v + 1)}>
            <RotateCw />
            重试
          </button>
        </div>
      ) : !detail ? (
        <div className="wc-screen-state" role="status">
          正在打开作品…
        </div>
      ) : (
        <div
          className={"wc-screen-body" + (flow ? (canvas ? " is-original" : " is-comparing") : "")}
        >
          <div
            className="wc-screen-stage wc-cover-stage"
            {...cover.dropHandlers(!editingCover || busy)}
          >
            <div className="wc-cover-view">
              {!loadedFilm && flow && canvas ? null : broken ? (
                <div className="wc-screen-state" role="alert">
                  <Clapperboard />
                  无法载入作品
                  <button type="button" className="wc-home-button" onClick={() => setBroken(false)}>
                    重新加载
                  </button>
                </div>
              ) : (
                <video
                  ref={player}
                  aria-label={title}
                  poster={poster}
                  src={film}
                  autoPlay={!initialFlow && !editingCover && !prefersInstantMotion()}
                  preload={initialFlow && flow ? "none" : "metadata"}
                  controls
                  playsInline
                  onError={() => setBroken(true)}
                />
              )}
              {editingCover && cover.selection && (
                <img src={cover.selection.jpeg} alt="新封面预览" />
              )}
            </div>
            {editingCover && <CoverTools cover={cover} disabled={busy} />}
          </div>
          {editingCover ? (
            <aside className="wc-screen-info wc-cover-editor">
              <div className="wc-screen-description">
                <small>作品封面</small>
                <h2>{title}</h2>
                {poster && <img className="wc-cover-existing" src={poster} alt="当前公开封面" />}
                <p>{poster ? "当前公开封面" : "暂无封面"}</p>
                <p>拖入或上传图片，也可以暂停视频选取一帧。推荐 16:9 横图。</p>
              </div>
              <div className="wc-screen-actions">
                <p>请确认你有权公开这张封面。保存后，视频、链接和创作流程不变。</p>
                {coverError && <p role="alert">{coverError}</p>}
                <button
                  type="button"
                  className="wc-home-button is-primary"
                  disabled={busy || cover.reading || !cover.selection || !!cover.error}
                  onClick={() => void saveCover()}
                >
                  {busy ? "正在保存…" : "保存封面"}
                </button>
                <button
                  type="button"
                  className="wc-home-button"
                  disabled={busy}
                  onClick={() => edit(false)}
                >
                  取消
                </button>
              </div>
            </aside>
          ) : flow && canvas ? (
            <Suspense
              fallback={
                <div role="status" className="wc-screen-state">
                  正在打开画布…
                </div>
              }
            >
              <SharedCanvas
                title={title}
                author={detail.author}
                shareUrl={canvasLink}
                videoId={videoId}
                graph={canvas}
                poster={poster}
                busy={busy}
                onBusy={setBusy}
                onEnter={() => {
                  onClose();
                  onEnter();
                }}
              />
            </Suspense>
          ) : flow && workflow ? (
            <Suspense
              fallback={
                <div className="wc-stage-map wc-screen-state" role="status">
                  正在展开流程…
                </div>
              }
            >
              <WorkflowCanvas
                graph={workflow}
                title={title}
                poster={poster}
                onFill={(prompt, mode) => {
                  onClose();
                  onFill(prompt, mode);
                }}
                onEnter={() => {
                  onClose();
                  onEnter();
                }}
              />
            </Suspense>
          ) : (
            <aside className="wc-screen-info">
              <div className="wc-screen-description">
                <small>社区视频</small>
                <h2>{title}</h2>
                <span>
                  {detail.author} · {new Date(detail.publishedAt).toLocaleDateString("zh-CN")}
                </span>
                <p>
                  {[
                    detail.width && detail.height ? detail.width + " × " + detail.height : "",
                    detail.durationMs ? (detail.durationMs / 1000).toFixed(1) + " 秒" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {graph ? (
                  <div className="wc-recipe-note">
                    <Workflow />
                    <strong>{canvas ? "作者已公开原画布" : "作者已公开文字步骤"}</strong>
                    <p>
                      {graph.nodes.length} 个节点 ·{" "}
                      {canvas
                        ? canvas.groups.length +
                          " 个分组 · " +
                          canvas.assets.length +
                          " 份素材 · 可复刻"
                        : "仅文字与连线，未提供原始素材"}
                    </p>
                  </div>
                ) : (
                  <div className="wc-recipe-note">
                    <Clapperboard />
                    <strong>仅分享成片</strong>
                    <p>作者没有公开这部作品的创作流程。</p>
                  </div>
                )}
              </div>
              <div className="wc-screen-actions">
                {feedback && <span role="status">{feedback}</span>}
                {confirm ? (
                  <>
                    <p>
                      {confirm === "video"
                        ? "撤回后，社区和作品链接将不再展示这部视频。"
                        : "停止公开后，社区仍可观看成片，其他人无法再打开流程。"}{" "}
                      已创建的副本不受影响。
                    </p>
                    <button
                      type="button"
                      className="wc-home-button is-danger"
                      disabled={busy}
                      onClick={() => void remove()}
                    >
                      确认撤回
                    </button>
                    <button
                      type="button"
                      className="wc-home-button"
                      disabled={busy}
                      onClick={() => setConfirm(null)}
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    {graph && (
                      <button
                        type="button"
                        className="wc-home-button is-primary"
                        onClick={() => showFlow(true)}
                      >
                        <Workflow />
                        {canvas ? "进入创作画布" : "进入创作流程"}
                      </button>
                    )}
                    <ShareLink href={link} title={title} />
                    {mine && (
                      <>
                        <button type="button" className="wc-home-button" onClick={() => edit(true)}>
                          <ImagePlus />
                          {poster ? "更换封面" : "设置封面"}
                        </button>
                        <div className="wc-screen-manage">
                          {graph && (
                            <button type="button" onClick={() => setConfirm("workflow")}>
                              停止公开流程
                            </button>
                          )}
                          <button type="button" onClick={() => setConfirm("video")}>
                            撤回作品
                          </button>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            </aside>
          )}
        </div>
      )}
    </ArtworkDialog>
  );
}
