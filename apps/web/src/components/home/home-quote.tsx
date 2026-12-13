import { useEffect, useRef, useState } from "react";
import { Pause, Play, RefreshCw, WandSparkles } from "lucide-react";

import { greetingFor } from "../../lib/home-data";
import { HOME_QUOTES, pickHomeQuote, quoteTier, type HomeQuote } from "../../lib/home-quotes";

const PAUSE_KEY = "weftcanvas:quotes-paused";
const LAST_KEY = "weftcanvas:last-quote";

function nextQuote(previous?: string): HomeQuote {
  const picked = pickHomeQuote();
  return picked.text !== previous
    ? picked
    : HOME_QUOTES[(HOME_QUOTES.indexOf(picked) + 1) % HOME_QUOTES.length]!;
}

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Session-only preference. */
  }
}

export function HomeQuote({
  displayName,
  onUse,
}: {
  displayName: string | null;
  onUse: (text: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [quote, setQuote] = useState(() => nextQuote(read(LAST_KEY) ?? undefined));
  const [paused, setPaused] = useState(
    () =>
      read(PAUSE_KEY) === "1" || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    remember(LAST_KEY, quote.text);
    if (paused) return;
    const timer = window.setInterval(() => {
      if (
        document.hidden ||
        wrap.current?.matches(":hover") ||
        document.querySelector('.wc-home-composer:focus-within, [aria-modal="true"], dialog[open]')
      )
        return;
      setQuote(nextQuote(quote.text));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [quote, paused]);

  return (
    <div ref={wrap} className="wc-home-saying">
      <h1 id="wc-home-quote">
        <span className="wc-home-greeting">
          {greetingFor()}
          {displayName ? "，" + displayName : ""}
        </span>
        <span className="wc-home-quote" data-len={quoteTier(quote.text)} key={quote.text}>
          {quote.text}
        </span>
      </h1>
      <div className="wc-home-quote-tools">
        {quote.author && <span>— {quote.author}</span>}
        <button
          type="button"
          className="wc-quote-use"
          aria-label="用这句创作"
          title="将名句放进创作框"
          onClick={() => onUse(quote.text)}
        >
          <WandSparkles />
          用这句创作
        </button>
        <button
          type="button"
          aria-label="换一句"
          title="换一句"
          onClick={() => setQuote(nextQuote(quote.text))}
        >
          <RefreshCw />
        </button>
        <button
          type="button"
          aria-label={paused ? "播放名句轮换" : "暂停名句轮换"}
          title={paused ? "自动轮换" : "暂停轮换"}
          onClick={() => {
            remember(PAUSE_KEY, paused ? "0" : "1");
            setPaused(!paused);
          }}
        >
          {paused ? <Play /> : <Pause />}
        </button>
      </div>
    </div>
  );
}
