// Construct links on a clean URL. Never forward a dashboard query, a
// session parameter, a local project ID, or a media delivery URL.
export function videoWorkUrl(id: string, view: "film" | "canvas" = "film") {
  const url = new URL("/", location.origin);
  url.search = new URLSearchParams({ tab: "explore", feed: "videos", video: id }).toString();
  if (view === "canvas") url.searchParams.set("view", "canvas");
  return url.href;
}

export function pictureWorkUrl(id: string, frame = 0, page = 0) {
  const url = new URL("/", location.origin);
  url.search = new URLSearchParams({ tab: "explore", picture: id }).toString();
  if (Number.isInteger(frame) && frame >= 1 && frame < 5)
    url.searchParams.set("frame", String(frame + 1));
  if (Number.isInteger(page) && page > 0 && page <= 3000)
    url.searchParams.set("page", String(page));
  return url.href;
}

export function readPictureLink(query: string) {
  const params = new URLSearchParams(query);
  const id = params.get("picture");
  if (params.get("video") || !id || params.get("tab") !== "explore") return null;
  const frame = Number(params.get("frame")) - 1;
  const page = Number(params.get("page"));
  return {
    id,
    frame: Number.isInteger(frame) && frame >= 0 && frame < 5 ? frame : 0,
    page: Number.isInteger(page) && page > 0 && page <= 3000 ? page : 0,
  };
}
