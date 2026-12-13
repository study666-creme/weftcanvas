import { useEffect, useState } from "react";
import type { VideoPost } from "@weftcanvas/contracts";
import { listVideoPosts } from "../../lib/api-client";
import type { GalleryPicture } from "./home-community";

export type GalleryCard =
  { kind: "picture"; item: GalleryPicture } | { kind: "film"; item: VideoPost };

export function usePublicFilms(enabled: boolean, mine: boolean, workflow: boolean, limit: number) {
  const [page, setPage] = useState<{ offset: number; retry: number }>({ offset: 0, retry: 0 });
  const [films, setFilms] = useState<VideoPost[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState("loading");
    void listVideoPosts({ limit, offset: page.offset, workflow, mine, signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setFilms((prev) =>
          page.offset === 0
            ? result.posts
            : [...new Map([...prev, ...result.posts].map((item) => [item.id, item])).values()],
        );
        setNext(
          result.nextOffset !== null && result.nextOffset > page.offset ? result.nextOffset : null,
        );
        setState("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("error");
      });
    return () => controller.abort();
  }, [enabled, page, limit, workflow, mine]);
  return {
    films,
    state,
    hasMore: next !== null,
    loadMore: () => {
      if (next !== null) setPage({ offset: next, retry: 0 });
    },
    reload: () => setPage(({ retry }) => ({ offset: 0, retry: retry + 1 })),
  };
}

// Interleave only published work. A small feed never repeats an item to fill a row.
export function discoverGallery(
  pictures: GalleryPicture[],
  films: VideoPost[],
  count: number,
  sequence: number,
): GalleryCard[] {
  // Build a stable sequence first so each click advances a full page. In a
  // smaller feed, only wrap the portion needed to fill the last screen.
  if (count <= 0) return [];
  const images = [...new Map(pictures.map((post) => [post.id, post])).values()];
  const videos = [...new Map(films.map((post) => [post.id, post])).values()];
  const list: GalleryCard[] = [];
  let i = 0;
  let v = 0;
  while (i < images.length || v < videos.length) {
    if (v < videos.length && (i === images.length || list.length % 3 === 0)) {
      list.push({ kind: "film", item: videos[v++]! });
    } else {
      list.push({ kind: "picture", item: images[i++]! });
    }
  }
  if (list.length <= count) return list;
  const offset = (Math.max(0, sequence) * count) % list.length;
  return list
    .slice(offset, offset + count)
    .concat(list.slice(0, Math.max(0, offset + count - list.length)));
}
