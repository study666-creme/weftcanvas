import { describe, expect, it } from "vitest";
import { publicNodePrompt, stillPromptLabel, stillPromptPrefix } from "./public-node-prompts";

describe("published node text", () => {
  it("never fills blank stills with an adjacent movie's prompt", () => {
    const shot = { kind: "video", prompt: "镜头沿河岸移动" } as const;
    const still = { kind: "image", prompt: " ", references: ["n3"] } as const;
    expect(publicNodePrompt(shot)).toEqual({ label: null, text: shot.prompt });
    expect(publicNodePrompt(still)).toEqual({ label: null, text: " " });
  });

  it("separates explicit provenance from the text to copy, not from the public snapshot", () => {
    const text = "夜航的帆船。\n薄暮，河岸的倒影。";
    for (const newline of ["\n", "\r\n"]) {
      const prompt = stillPromptPrefix + newline + text;
      const node = { kind: "image", prompt } as const;
      expect(publicNodePrompt(node)).toEqual({ label: stillPromptLabel, text });
      expect(node.prompt).toBe(prompt);
      for (const kind of ["text", "audio", "video"] as const) {
        expect(publicNodePrompt({ kind, prompt })).toEqual({ label: null, text: prompt });
      }
    }
  });

  it("keeps unmarked image prompts verbatim, including incidental labels", () => {
    for (const prompt of [
      "",
      "雨后的河堤。",
      stillPromptPrefix + "并非标签",
      "参考\n" + stillPromptPrefix + "\n湖面。",
    ]) {
      expect(publicNodePrompt({ kind: "image", prompt })).toEqual({ label: null, text: prompt });
    }
  });
});
