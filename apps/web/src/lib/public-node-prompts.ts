import type { PublicCanvasNode } from "@weftcanvas/contracts";

// A provenance line lives in the author's public text, so it survives
// copies, exports and older clients. No private history or graph traversal.
export const stillPromptLabel = "静帧复现词 · 按画面整理，非生成原词";
export const stillPromptPrefix = "【" + stillPromptLabel + "】";

export function publicNodePrompt({ kind, prompt }: Pick<PublicCanvasNode, "kind" | "prompt">) {
  if (kind === "image" && prompt.startsWith(stillPromptPrefix)) {
    const rest = prompt.slice(stillPromptPrefix.length);
    if (/^\r?\n/.test(rest) && rest.trim()) {
      return { label: stillPromptLabel, text: rest.replace(/^\r?\n/, "") };
    }
  }
  return { label: null, text: prompt };
}
