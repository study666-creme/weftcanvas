import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Clapperboard,
  Heart,
  Image as ImageIcon,
  Info,
  Layers,
  Play,
  RefreshCw,
  Share2,
  Shuffle,
  Workflow,
} from "lucide-react";
import type { HomeWork } from "../../lib/home-data";
import { videoContentUrl, videoPosterUrl } from "../../lib/api-client";
import { prefersInstantMotion } from "../../lib/motion-preference";
import type { DirectModality } from "../direct-generation-studio";
import { useIdentityStore } from "../../state/identity-store";
import {
  GalleryPicturePreview,
  LinkedPicture,
  LocalExamples,
  useGalleryPictures,
  hasPictureGallery,
  type GalleryPicture,
  type PictureOrder,
} from "./home-community";
import { discoverGallery, usePublicFilms, type GalleryCard } from "./home-explore";
import { readPictureLink } from "../../lib/work-share";
import "../../gallery.css";

const Screening = lazy(() => import("./screening"));
const VideoPicker = lazy(() => import("./video-picker"));
const feeds = [
  ["discover", "推荐"],
  ["videos", "视频作品"],
  ["images", "图片社区"],
  ["mine", "我的发布"],
] as const;
export type GalleryFeed = (typeof feeds)[number][0];
export type GalleryFilters = { feed: GalleryFeed; order: PictureOrder; workflow: boolean };

export function setGalleryFilters(url: URL, filters?: GalleryFilters) {
  url.searchParams.delete("video");
  url.searchParams.delete("view");
  url.searchParams.delete("picture");
  url.searchParams.delete("frame");
  url.searchParams.delete("page");
  url.searchParams.delete("template");
  if (filters && filters.feed !== "discover") url.searchParams.set("feed", filters.feed);
  else url.searchParams.delete("feed");
  if (filters?.feed === "images" && filters.order !== "recommended")
    url.searchParams.set("sort", filters.order);
  else url.searchParams.delete("sort");
  if (filters?.workflow && (filters.feed === "videos" || filters.feed === "mine"))
    url.searchParams.set("workflow", "1");
  else url.searchParams.delete("workflow");
}

export type GalleryActions = {
  onFill: (prompt: string, mode?: DirectModality) => void;
  onEnter: () => void;
};
type Props = GalleryActions & {
  workLibrary?: { works: HomeWork[]; loading: boolean };
  onExplore?: (filters: GalleryFilters) => void;
  query?: string;
};
const pictureOrders = [
  ["recommended", "推荐"],
  ["hot", "热门"],
  ["new", "最新"],
] as const;

function duration(ms: number | null) {
  if (!ms) return "";
  const total = Math.max(1, Math.round(ms / 1000));
  return (
    String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0")
  );
}

function Artwork({
  card,
  posterRevision,
  priority,
  onSelect,
  onBroken,
}: {
  card: GalleryCard;
  posterRevision?: number;
  priority: boolean;
  onSelect: (flow?: boolean) => void;
  onBroken: () => void;
}) {
  const [preview, setPreview] = useState(false);
  const [broken, setBroken] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const [preferFull, setPreferFull] = useState(false);
  const poster =
    card.kind === "picture"
      ? (!preferFull && card.item.previewUrl) || card.item.url
      : card.item.hasPoster || posterRevision
        ? videoPosterUrl(card.item.id, posterRevision)
        : undefined;
  const src = card.kind === "film" ? videoContentUrl(card.item.id) : undefined;
  const seconds = card.kind === "film" ? duration(card.item.durationMs) : "";
  const credit = card.item.author;
  const stop = () => {
    window.clearTimeout(timer.current);
    setPreview(false);
  };
  return (
    <article
      className="wc-artwork"
      data-kind={card.kind}
      data-album={
        card.kind === "picture" && card.item.frameCount > 1
          ? (card.item.ratio ?? "auto")
          : undefined
      }

      onPointerEnter={(event) => {
        if (event.pointerType !== "mouse" || !src || prefersInstantMotion()) return;
        timer.current = window.setTimeout(() => setPreview(true), 220);
      }}
      onPointerLeave={stop}
      onBlur={stop}
    >
      <button
        type="button"
        className="wc-art-select"
        aria-label={(card.kind === "picture" ? "查看社区作品 " : "观看视频 ") + card.item.title}
        onClick={() => {
          stop();
          onSelect();
        }}
      >
        {poster && !broken ? (
          <img
            key={poster}
            src={poster}
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : "auto"}
            decoding="async"
            alt=""
            referrerPolicy="no-referrer"
            onError={() => {
              if (card.kind === "picture" && poster !== card.item.url) setPreferFull(true);
              else if (card.kind === "picture") onBroken();
              else setBroken(true);
            }}
          />
        ) : (
          <span className="wc-art-placeholder">
            <Clapperboard />
          </span>
        )}
        {src && preview && (
          <video
            src={src}
            autoPlay
            muted
            loop
            playsInline
            preload="none"
            onError={stop}
            onPlaying={(event) => event.currentTarget.classList.add("is-playing")}
          />
        )}
        {card.kind === "picture" && card.item.featured && <span className="wc-art-play">精选</span>}
        {card.kind === "picture" && (card.item.frameCount > 1 || !!card.item.referenceCount) && (
          <span className="wc-art-flow">
            <Layers />
            {[
              card.item.frameCount > 1
                ? card.item.sheetOnly
                  ? "四宫格"
                  : card.item.frameCount + " 张"
                : "",
              card.item.referenceCount ? "含参考图" : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        <span className="wc-art-caption">
          <strong title={card.item.title}>{card.item.title}</strong>
          <span>
            {src && (
              <small className="wc-art-runtime">
                <Play fill="currentColor" />
                {seconds}
              </small>
            )}
            {credit}
            {card.kind === "picture" && (
              <small>
                <Heart />
                {card.item.likes}
              </small>
            )}
          </span>
        </span>
      </button>
      {card.kind === "film" && card.item.hasWorkflow && (
        <button
          className="wc-art-flow"
          type="button"
          aria-label={"查看创作流程 " + card.item.title}
          onPointerEnter={stop}
          onClick={() => {
            stop();
            onSelect(true);
          }}
        >
          <Workflow />
          查看流程
        </button>
      )}
    </article>
  );
}

function FeedBody({
  feed,
  workflow,
  order,
  sequence,
  full,
  videoId,
  onFill,
  onEnter,
  switchFeed,
  onAllPictures,
  onRotation,
}: Props & {
  onRotation: (enabled: boolean) => void;
  onAllPictures: () => void;
  feed: GalleryFeed;
  workflow: boolean;
  order: PictureOrder;
  sequence: number;
  full: boolean;
  videoId: string | null;
  switchFeed: (feed: GalleryFeed) => void;
}) {
  const discover = feed === "discover",
    mine = feed === "mine",
    images = feed === "images";
  const signedIn = useIdentityStore((state) => Boolean(state.session));
  const openAccount = useIdentityStore((state) => state.openDialog);
  const [limit, setLimit] = useState(full ? 20 : 10);
  const [covers, setCovers] = useState<Record<string, number>>({});
  const pictureFeed = useGalleryPictures(
    images ? order : "recommended",
    discover ? limit * 2 : limit,
    images || discover,
  );
  const filmFeed = usePublicFilms(
    !images && (!mine || signedIn),
    mine,
    workflow && !discover,
    discover ? limit * 2 : full ? 24 : 10,
  );
  const [picture, selectPicture] = useState<GalleryPicture | null>(null);
  const [linkedPicture, setLinkedPicture] = useState(() =>
    full && hasPictureGallery ? readPictureLink(location.search) : null,
  );
  const [viewer, setViewer] = useState(() =>
    videoId
      ? { id: videoId, flow: new URLSearchParams(location.search).get("view") === "canvas" }
      : null,
  );
  const cards: GalleryCard[] = discover
    ? discoverGallery(pictureFeed.pictures, filmFeed.films, limit, sequence)
    : images
      ? pictureFeed.pictures.slice(0, limit).map((item) => ({ kind: "picture", item }))
      : filmFeed.films.map((item) => ({ kind: "film", item }));
  const wantPictures = hasPictureGallery && (images || discover);
  const loading =
    (wantPictures && pictureFeed.loading) || (!images && filmFeed.state === "loading");
  const error = (wantPictures && pictureFeed.error) || (!images && filmFeed.state === "error");
  const more = images ? pictureFeed.hasMore : filmFeed.hasMore;
  const canRotate = discover && pictureFeed.pictures.length + filmFeed.films.length > limit;
  useEffect(() => onRotation(canRotate), [onRotation, canRotate]);
  const retry = () => {
    if (wantPictures && (pictureFeed.error || pictureFeed.broken)) pictureFeed.retry();
    if (!images && filmFeed.state === "error") filmFeed.reload();
  };
  const open = (card: GalleryCard, flow = false) => {
    if (card.kind === "picture") selectPicture(card.item);
    else setViewer({ id: card.item.id, flow });
  };
  const close = () => {
    setViewer(null);
    selectPicture(null);
    setLinkedPicture(null);
    if (videoId || linkedPicture) {
      const url = new URL(location.href);
      setGalleryFilters(url, { feed, workflow, order });
      history.replaceState(history.state, "", url);
    }
  };
  const signIn = mine && !signedIn;
  const noCards = !cards.length;
  const message = signIn
    ? "登录后管理你公开的视频和创作流程"
    : discover
      ? error
        ? "社区暂时无法连接"
        : "还没有推荐作品"
      : error
        ? images
          ? "图片社区暂时无法连接"
          : "视频社区暂时无法连接"
        : images
          ? pictureFeed.broken
            ? "图片暂时无法加载"
            : order === "recommended"
              ? "这一页还没有推荐作品"
              : "这里还没有公开图片"
          : mine
            ? "还没有发布作品"
            : workflow
              ? "还没有分享流程的作品"
              : "还没有公开的视频";
  return (
    <>
      {cards.length > 0 && (
        <div className="wc-art-grid" data-feed={feed} key={sequence}>
          {cards.map((card, i) => (
            <Artwork
              priority={i < 6}
              key={card.kind + card.item.id + (covers[card.item.id] ?? "")}
              posterRevision={covers[card.item.id]}
              card={card}
              onSelect={(flow) => open(card, flow)}
              onBroken={() => pictureFeed.reject(card.item.id)}
            />
          ))}
          {discover && hasPictureGallery && pictureFeed.loading && !pictureFeed.pictures.length && (
            <span className="wc-gallery-wait" role="status">
              <RefreshCw />
              正在载入图片…
            </span>
          )}
        </div>
      )}
      {noCards && loading && !signIn ? (
        <div className="wc-art-grid is-loading" aria-label="加载作品中">
          {Array.from({ length: 5 }, (_, index) => (
            <span className="wc-artwork" key={index} />
          ))}
        </div>
      ) : noCards && discover && LocalExamples ? (
        <LocalExamples onEnter={onEnter} unavailable={error} onRetry={retry} />
      ) : noCards ? (
        <div className="wc-gallery-empty">
          {images ? <ImageIcon /> : <Clapperboard />}
          <strong>{message}</strong>
          {!signIn && !images && !error && !discover && (
            <p>在画布中选中成片，点击「发布视频」，就能分享你的作品。</p>
          )}
          {signIn ? (
            <button className="wc-home-button" type="button" onClick={() => openAccount("login")}>
              登录账号
            </button>
          ) : error || (wantPictures && pictureFeed.broken) ? (
            <button className="wc-home-button" type="button" onClick={retry}>
              <RefreshCw />
              重试
            </button>
          ) : images && order === "recommended" ? (
            <button type="button" className="wc-home-button" onClick={onAllPictures}>
              全部图片
            </button>
          ) : workflow ? (
            <button type="button" className="wc-home-button" onClick={() => switchFeed("videos")}>
              全部视频
            </button>
          ) : (
            <button type="button" className="wc-home-button" onClick={onEnter}>
              打开画布
              <ArrowRight />
            </button>
          )}
        </div>
      ) : null}
      {cards.length > 0 && error && (
        <div className="wc-gallery-end">
          <Info />
          {discover ? "部分作品加载失败" : "加载失败"}
          <button type="button" onClick={retry}>
            重试
          </button>
        </div>
      )}
      {full && !discover && more && !error && (
        <div className="wc-gallery-end">
          <button
            className="wc-home-button"
            type="button"
            disabled={loading}
            onClick={() => {
              if (images) {
                pictureFeed.loadMore();
                setLimit((n) => n + 20);
              } else filmFeed.loadMore();
            }}
          >
            {loading ? "加载中…" : "加载更多"}
          </button>
        </div>
      )}
      {full && discover && (
        <div className="wc-gallery-end">
          <button className="wc-home-button" type="button" onClick={() => switchFeed("videos")}>
            <Clapperboard />
            更多视频
          </button>
          {hasPictureGallery && (
            <button className="wc-home-button" type="button" onClick={() => switchFeed("images")}>
              <ImageIcon />
              更多图片
            </button>
          )}
        </div>
      )}
      {linkedPicture && (
        <LinkedPicture
          link={linkedPicture}
          pictures={pictureFeed.pictures}
          onClose={close}
          onChanged={() => {
            close();
            pictureFeed.retry();
          }}
          onFill={(value) => onFill(value, "image")}
        />
      )}
      {picture && (
        <GalleryPicturePreview
          picture={picture}
          pictures={pictureFeed.pictures}
          select={selectPicture}
          onChanged={() => {
            selectPicture(null);
            pictureFeed.retry();
          }}
          onFill={(value) => onFill(value, "image")}
          onClose={() => selectPicture(null)}
        />
      )}
      {viewer && (
        <Suspense
          fallback={
            <div className="wc-gallery-busy" role="status">
              打开作品中…
            </div>
          }
        >
          <Screening
            key={viewer.id}
            videoId={viewer.id}
            posterRevision={covers[viewer.id]}
            onCoverSaved={(id) => setCovers((current) => ({ ...current, [id]: Date.now() }))}
            initialFlow={viewer.flow}
            onFill={onFill}
            onEnter={onEnter}
            mine={mine}
            onChanged={filmFeed.reload}
            onClose={close}
          />
        </Suspense>
      )}
    </>
  );
}

export function HomeInspiration(props: Props) {
  const full = props.onExplore === undefined;
  const accountId = useIdentityStore((state) => state.session?.user.id);
  const openAccount = useIdentityStore((state) => state.openDialog);
  const [picking, setPicking] = useState(false);
  const [version, reload] = useState(0);
  const initial = new URLSearchParams(props.query);
  const videoId = initial.get("video");
  const available = feeds.filter(
    ([id]) => (id !== "images" || hasPictureGallery) && (id !== "mine" || full),
  );
  const [feed, setFeed] = useState<GalleryFeed>(() =>
    videoId
      ? "discover"
      : (available.find(([id]) => initial.get("feed") === id)?.[0] ?? "discover"),
  );
  const [workflow, setWorkflow] = useState(
    () => initial.get("workflow") === "1" && (feed === "videos" || feed === "mine"),
  );
  const [order, setOrder] = useState<PictureOrder>(
    () => pictureOrders.find(([id]) => id === initial.get("sort"))?.[0] ?? "recommended",
  );
  const [sequence, setSequence] = useState(0);
  const [canRotate, setCanRotate] = useState(false);
  const change = (feed: GalleryFeed, order: PictureOrder = "recommended", workflow = false) => {
    setFeed(feed);
    setWorkflow(workflow);
    setOrder(order);
    if (!full) return;
    const url = new URL(location.href);
    setGalleryFilters(url, { feed, order, workflow });
    history.replaceState(history.state, "", url);
  };
  const switchFeed = (next: GalleryFeed) => change(next);
  return (
    <section
      className={"wc-gallery" + (full ? " is-full" : "")}
      aria-label={full ? "灵感广场" : "社区灵感"}
    >
      <header className="wc-gallery-head">
        {full ? <h1>灵感广场</h1> : <h2>发现灵感</h2>}
        <div className="wc-gallery-tabs" role="group" aria-label="灵感分类">
          {available.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={feed === value}
              onClick={() => switchFeed(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="wc-gallery-controls">
          {feed === "discover" ? (
            canRotate && (
              <button
                type="button"
                className="wc-home-link"
                onClick={() => setSequence((n) => n + 1)}
              >
                <Shuffle />
                换一批
              </button>
            )
          ) : feed === "images" ? (
            <div className="wc-gallery-orders" role="group" aria-label="图片排序">
              {pictureOrders.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={order === id}
                  onClick={() => change(feed, id)}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              aria-pressed={workflow}
              className="wc-home-link"
              onClick={() => change(feed, order, !workflow)}
            >
              <Workflow />
              仅看公开流程
            </button>
          )}
          {props.workLibrary && feed !== "images" && (
            <button
              className="wc-home-button wc-gallery-publish"
              type="button"
              onClick={() => (accountId ? setPicking(true) : openAccount("login"))}
            >
              <Share2 />
              发布视频
            </button>
          )}
          {props.onExplore && (
            <button
              type="button"
              className="wc-home-link"
              onClick={() => props.onExplore?.({ feed, order, workflow })}
            >
              全部作品
              <ArrowRight />
            </button>
          )}
        </div>
      </header>
      <FeedBody
        key={feed + String(workflow) + version + (feed === "mine" ? (accountId ?? "guest") : "")}
        {...props}
        feed={feed}
        full={full}
        order={order}
        sequence={sequence}
        workflow={workflow}
        switchFeed={switchFeed}
        onRotation={setCanRotate}
        onAllPictures={() => change("images", "new")}
        videoId={
          videoId && new URLSearchParams(location.search).get("video") === videoId ? videoId : null
        }
      />
      {picking && accountId && props.workLibrary && (
        <Suspense
          fallback={
            <span role="status" className="wc-gallery-busy">
              正在打开创作历史…
            </span>
          }
        >
          <VideoPicker
            {...props.workLibrary}
            key={accountId}
            onEnter={props.onEnter}
            onClose={() => setPicking(false)}
            onPosted={() => {
              setPicking(false);
              reload((n) => n + 1);
              switchFeed("mine");
            }}
          />
        </Suspense>
      )}
    </section>
  );
}
