import { useState } from "react";
import { ArrowUpRight, Clapperboard, RotateCw, Search } from "lucide-react";
import { filterWorks, type HomeWork } from "../../lib/home-data";
import VideoPublication from "../video-publication";
import { ArtworkDialog } from "./artwork-dialog";
import { WorkCard, WorkSkeletons } from "./home-history";
import { useHomeMediaSource } from "./home-media-thumb";

type Props = {
  works: HomeWork[];
  loading: boolean;
  onEnter: () => void;
  onClose: () => void;
  onPosted: () => void;
};

export default function VideoPicker({ works, loading, onClose, onEnter, onPosted }: Props) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<HomeWork | null>(null);
  const library = filterWorks(works, "video");
  const videos = query ? filterWorks(library, "video", query) : library;
  const { url, state, retry } = useHomeMediaSource(chosen?.media ?? null, chosen?.kind ?? null, {
    thumb: false,
  });
  if (chosen && url && state === "ready") {
    return (
      <VideoPublication
        key={chosen.key}
        media={chosen.media}
        url={url}
        origin={chosen.origin}
        onPosted={onPosted}
        onClose={() => setChosen(null)}
      />
    );
  }
  return (
    <ArtworkDialog title="选择要发布的视频" onClose={onClose}>
      <div
        className="wc-pick-video"
        data-size={
          loading
            ? "loading"
            : library.length < 2
              ? "single"
              : library.length < 3
                ? "pair"
                : library.length < 4
                  ? "trio"
                  : "many"
        }
      >
        <div className="wc-home-toolbar">
          {library.length > 1 ? (
            <label className="wc-home-search">
              <Search aria-hidden="true" />
              <input
                type="search"
                value={query}
                aria-label="搜索视频"
                placeholder="搜索视频、提示词或项目"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          ) : (
            <span>
              {library.length
                ? "在发布前可预览成片，选择是否分享流程。"
                : "从画布节点或创作历史中选择。"}
            </span>
          )}
          <button
            type="button"
            className="wc-home-button"
            onClick={() => {
              onClose();
              onEnter();
            }}
          >
            去画布选择
            <ArrowUpRight />
          </button>
        </div>
        {chosen ? (
          <div className="wc-gallery-empty">
            {state === "missing" ? (
              <>
                <strong>无法读取这段视频</strong>
                <button type="button" className="wc-home-button" onClick={retry}>
                  <RotateCw />
                  重新获取
                </button>
                <button type="button" className="wc-home-button" onClick={() => setChosen(null)}>
                  选其他视频
                </button>
              </>
            ) : (
              <span role="status">正在打开视频…</span>
            )}
          </div>
        ) : videos.length || loading ? (
          <div className="wc-home-works">
            {videos.length ? (
              videos.map((work) => <WorkCard work={work} key={work.key} onOpen={setChosen} />)
            ) : (
              <WorkSkeletons count={4} />
            )}
          </div>
        ) : (
          <div className="wc-gallery-empty">
            <Clapperboard />
            <strong>{query ? "没有符合条件的视频" : "创作历史里还没有视频"}</strong>
            <p>{query ? "可以试试其他关键词。" : "也可以在画布中选中视频节点，直接发布成片。"}</p>
          </div>
        )}
      </div>
    </ArtworkDialog>
  );
}
