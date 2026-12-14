import { statSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  AUTH_FILM_SEGMENTS,
  monitorFilmFrames,
  pickRandomAuthFilmSegment,
} from "./auth-film-background";
import { authFilmsHaveCompact } from "./auth-film-reel";

describe("auth film segment selection", () => {
  it("ships a small matching first frame and both decoders for each original", () => {
    const distinct = new Set(AUTH_FILM_SEGMENTS.map((s) => s.src)).size;
    expect(distinct).toBe(AUTH_FILM_SEGMENTS.length);
    expect(distinct).toBeGreaterThanOrEqual(3);
    for (const segment of AUTH_FILM_SEGMENTS) {
      expect(segment.seconds).toBeGreaterThanOrEqual(10);
      expect(segment.poster).toBe(segment.src + ".webp");
      for (const ext of ["webp", "mp4", "webm"]) {
        const file = new URL(`../../public${segment.src}.${ext}`, import.meta.url);
        const size = statSync(file).size;
        expect(size).toBeGreaterThan(0);
        expect(size).toBeLessThan(ext === "webp" ? 180_000 : 5_500_000);
        if (authFilmsHaveCompact && ext !== "webp") {
          const proxy = new URL(`../../public${segment.src}-720.${ext}`, import.meta.url);
          expect(statSync(proxy).size).toBeGreaterThan(0);
          expect(statSync(proxy).size).toBeLessThan(2_900_000);
        }
      }
    }
  });

  it("never repeats the outgoing chapter", () => {
    for (const segment of AUTH_FILM_SEGMENTS) {
      for (let i = 0; i < 20; i++) {
        const next = pickRandomAuthFilmSegment(segment.src);
        expect(AUTH_FILM_SEGMENTS).toContain(next);
        expect(next.src).not.toBe(segment.src);
      }
    }
  });

  it("exhausts unseen films before starting a fresh shuffle", () => {
    const seen: string[] = [];
    for (let i = 0; i < AUTH_FILM_SEGMENTS.length; i++) {
      const next = pickRandomAuthFilmSegment(seen.at(-1), seen);
      expect(seen).not.toContain(next.src);
      seen.push(next.src);
    }
    expect(pickRandomAuthFilmSegment(seen.at(-1), seen).src).not.toBe(seen.at(-1));
  });

  it("distinguishes sustained dropped frames from a seek or hidden tab", () => {
    const monitor = monitorFilmFrames();
    const sample = (totalVideoFrames: number, droppedVideoFrames: number) =>
      monitor({ totalVideoFrames, droppedVideoFrames });
    expect(sample(0, 0)).toBe(false);
    expect(sample(48, 38)).toBe(false);
    expect(sample(96, 39)).toBe(false);
    expect(sample(144, 67)).toBe(false);
    monitor();
    expect(sample(400, 303)).toBe(false);
    expect(sample(448, 325)).toBe(false);
    expect(sample(496, 347)).toBe(true);
    expect(sample(0, 0)).toBe(false);
  });
});
