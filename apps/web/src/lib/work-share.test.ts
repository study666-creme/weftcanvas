import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pictureWorkUrl, readPictureLink, videoWorkUrl } from "./work-share";

describe("public work links", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "location",
      new URL("https://canvas.example.test/project/draft?unrelated=field#local"),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the original film link stable, with an explicit canvas variant", () => {
    const film = "https://canvas.example.test/?tab=explore&feed=videos&video=one";
    expect(videoWorkUrl("one")).toBe(film);
    expect(videoWorkUrl("one", "canvas")).toBe(film + "&view=canvas");
  });
  it("encodes the public id alone and presents one-based album numbers", () => {
    const id = "远 方&video=two/三";
    const url = new URL(pictureWorkUrl(id, 4, 60));
    expect(url.pathname).toBe("/");
    expect([...url.searchParams.keys()]).toEqual(["tab", "picture", "frame", "page"]);
    expect(url.searchParams.get("frame")).toBe("5");
    expect(readPictureLink(url.search)).toEqual({ id, frame: 4, page: 60 });
    expect(pictureWorkUrl("public")).toBe(
      "https://canvas.example.test/?tab=explore&picture=public",
    );
  });
  it("ignores out-of-range frames, impossible page offsets and other tabs", () => {
    expect(readPictureLink("?tab=explore&picture=one&frame=6&page=3001")).toEqual({
      id: "one",
      frame: 0,
      page: 0,
    });
    expect(readPictureLink("?tab=explore&picture=one&frame=-2&page=1.5")).toEqual({
      id: "one",
      frame: 0,
      page: 0,
    });
    expect(pictureWorkUrl("one", 99, -20)).toBe(pictureWorkUrl("one"));
    expect(readPictureLink("?tab=projects&picture=one")).toBeNull();
    expect(readPictureLink("?tab=explore&picture=one&video=two")).toBeNull();
    expect(readPictureLink("?tab=explore&picture=")).toBeNull();
  });
});
