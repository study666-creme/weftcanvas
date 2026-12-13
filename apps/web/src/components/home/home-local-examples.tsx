import { ArrowUpRight, LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useToastStore } from "../../state/toast-store";
import { importProjectFile } from "./home-project-actions";
import "./home-local-examples.css";

const examples = [
  {
    id: "coast",
    number: "01",
    title: "海上末班车",
    category: "电影分镜",
  },
  {
    id: "orbit",
    number: "02",
    title: "追光档案",
    category: "视觉研究",
  },
] as const;

const maxExampleBytes = 2 * 1024 * 1024;

export function LocalExamples({
  onEnter,
  unavailable,
  onRetry,
}: {
  onEnter: () => void;
  unavailable: boolean;
  onRetry: () => void;
}) {
  const [opening, setOpening] = useState<(typeof examples)[number]["id"] | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const open = async (id: (typeof examples)[number]["id"]) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setOpening(id);
    const name = `${id}.weftcanvas-backup.zip`;

    try {
      const response = await fetch(`/examples/${name}`, {
        signal: controller.signal,
        credentials: "omit",
      });
      if (!response.ok || Number(response.headers.get("content-length")) > maxExampleBytes) {
        throw new Error("Example unavailable");
      }
      const blob = await response.blob();
      if (!blob.size || blob.size > maxExampleBytes) throw new Error("Invalid example size");
      if (controller.signal.aborted) return;
      const imported = await importProjectFile(new File([blob], name, { type: "application/zip" }));
      if (imported && !controller.signal.aborted) onEnter();
    } catch {
      if (!controller.signal.aborted) {
        useToastStore.getState().show("示例暂时无法打开，请重试", "error");
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setOpening(null);
    }
  };

  return (
    <section className="wc-local-examples" aria-label="本地示例">
      <header className="wc-local-examples-header">
        <span>示例工程</span>
        <span>打开副本 · 不运行模型</span>
      </header>
      <div className="wc-local-examples-grid">
        {examples.map((example) => {
          const active = opening === example.id;
          return (
            <button
              key={example.id}
              className="wc-local-example"
              type="button"
              aria-disabled={opening !== null}
              aria-label={`打开示例 ${example.title}`}
              onClick={() => void open(example.id)}
            >
              <span className="wc-local-example-plate">
                <img
                  alt=""
                  src={`/examples/${example.id}.webp`}
                  width={840}
                  height={420}
                  loading="lazy"
                  decoding="async"
                />
                <span aria-hidden="true">{example.number}</span>
              </span>
              <span className="wc-local-example-label">
                <span>
                  <strong>{example.title}</strong>
                  <small>{example.category} · 6 节点</small>
                </span>
                <span className="wc-local-example-action" aria-hidden="true">
                  {active ? <LoaderCircle /> : <ArrowUpRight />}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <span role="status" className="wc-local-example-status">
        {opening && "正在打开示例副本…"}
      </span>
      {unavailable && (
        <div className="wc-local-examples-network">
          <span>暂时无法连接作品社区</span>
          <button type="button" onClick={onRetry}>
            <RefreshCw /> 重试
          </button>
        </div>
      )}
    </section>
  );
}
