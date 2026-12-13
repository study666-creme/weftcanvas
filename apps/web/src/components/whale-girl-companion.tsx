import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

import "./whale-girl-companion.css";

export type WhaleReaction =
  "idle" | "curious" | "celebrate" | "concerned" | "thinking" | "listening";
export type WhaleActivity = "idle" | "working" | "error" | "open";
export type WhaleTone = "chatter" | "happy" | "worry" | "snack";
/** 外部（点击 / 切换样式）递给她的台词。 */
export type WhaleLine = { text: string; id: number; tone?: WhaleTone };
/**
 * head = 画布上只露一个脑袋（默认，和小熊 / 机器人同量级）；
 * full = 打开 Agent 抽屉、趴在面板上、或她正在做动作时，全身跳出来。
 */
export type WhaleMode = "head" | "full";
export type WhalePose = "front" | "side" | "shock";

// poses-ink.webp：每格都是同一正交机位烘焙的完整角色。前三对行是头像、全身、
// 托腮，各自从向左 14° 到向右 14°。col=null 表示跟随视线；下一行同列为闭眼帧。
// 末两行是固定表情，只有第一列（抽屉探头）有对应闭眼帧。
type WhaleFrame = {
  face:
    "idle" | "observe" | "side" | "feed" | "celebrate" | "concerned" | "shock" | "working" | "nap";
  row: number;
  col: number | null;
  blink: boolean;
};

export function resolveWhaleFrame({
  mode,
  pose,
  activity,
  reaction,
  feeding,
  napping,
  perched,
}: {
  mode: WhaleMode;
  pose: WhalePose;
  activity: WhaleActivity;
  reaction: WhaleReaction;
  feeding: boolean;
  napping: boolean;
  perched: boolean;
}): WhaleFrame {
  if (pose === "shock") return { face: "shock", row: 6, col: 4, blink: false };
  if (feeding) return { face: "feed", row: 6, col: 1, blink: false };
  if (reaction === "concerned" || activity === "error")
    return { face: "concerned", row: 6, col: 3, blink: false };
  if (reaction === "celebrate") return { face: "celebrate", row: 6, col: 2, blink: false };
  if (activity === "working") return { face: "working", row: 7, col: 1, blink: false };
  if (napping && activity === "idle" && reaction === "idle")
    return { face: "nap", row: 7, col: mode === "head" ? 3 : 2, blink: false };
  if (pose === "side") return { face: "side", row: perched ? 4 : 6, col: 0, blink: true };
  if (perched) return { face: "observe", row: 4, col: null, blink: true };
  return { face: "idle", row: mode === "head" ? 0 : 2, col: null, blink: true };
}

/**
 * 台词库。DeepSeek 娘（大肥鱼 / 鲸鱼娘）在网络二创里最稳定的三个性格标签是
 * 「贪吃」「犯傻呆萌」「傲娇」，外加「经常炸缸」和「其实很喜欢你」，
 * 这里的每一句都挂在其中一个标签上。
 *
 * 刻意**没有**悬停 / 选中节点 / 思考中 / 抽屉打开这四类台词：那都是用户没叫她
 * 的时候，一开口就是打扰（反馈里被明确否掉）。所以每一句都要有一个真实的
 * 触发事件——点击、拖拽、投喂、增删节点、出错、或极低频的引导语。
 */
const LINES = {
  greet: ["来啦来啦～", "需要我帮你打捞点什么？", "我在呢，说吧说吧。"],
  celebrate: ["哇！画布多了一个新朋友！", "哼，做得还不错嘛。", "又长大了一点～"],
  concerned: ["呜…炸缸了，等我缓一缓…", "别、别戳了，我炸毛了！", "服务器有点挤，让我深呼吸一下。"],
  snack: [
    "好吃！白吃 token 成功！",
    "唔…这条小鱼干是我的，不给你。",
    "哼，才不是因为你喂我才帮你的。",
    "没吃饱喵",
  ],
  switched: ["哼，换人啦？", "又切换…好吧，随你。"],
  dragged: ["哇啊——放我下来！", "轻、轻一点，鱼鳍会断的啦！", "要去哪里呀？带好我了吗？"],
  docked: [
    "趴在这里刚好能看到你干活～",
    "这块板子挺暖和的，我趴会儿。",
    "哼，就允许你把我放这儿。",
  ],
  peek: [
    "探头中…正好看你打字呀，别写我坏话哦。",
    "我在这儿看着呢，写快点写快点。",
    "从后面冒个头，不打扰你吧？",
  ],
  nap: ["Zzz…（梦到小鱼干）", "唔…让我眯五分钟…", "Zzz…（尾巴还在晃）"],
} as const;

/**
 * 空闲时偶尔冒的一句「引导语」——目的是把用户往 Agent 创作上带，
 * 不是无意义的弹幕。频率极低（2.5~5 分钟一次，见下面 effect），
 * 用户刚动过画布时完全不响。
 */
const GUIDE_CHATTER: string[] = [
  "想要什么直接跟 Agent 说就行，它看得见你画布上的节点～",
  "不知道该接什么？点开 Agent，让它帮你梳理当前画布。",
  "提示词写不顺的话，可以让 Agent 帮你优化一版。",
  "卡住的时候喊我一声，我可以让 Agent 帮你补一个分镜。",
];

const pick = (pool: readonly string[], avoid?: string): string => {
  const fallback = pool[0] ?? "";
  if (pool.length <= 1) return fallback;
  let index = Math.floor(Math.random() * pool.length);
  if (avoid !== undefined && pool[index] === avoid) index = (index + 1) % pool.length;
  return pool[index] ?? fallback;
};

/**
 * 身上要不要长出来。
 *
 * 默认只有脑袋。**贴在面板上时是全身**——用户原话：探头不是只有一个头，
 * 正常人从墙后探头还能看到小手扶墙、一点衣物裙摆。所以「只露脑袋」的那版
 * 是改过头了：竖直的墙改用侧身贴（脸朝画布、背藏在墙后，见
 * companion-placement 的 PEEK_WALL_VISIBLE），遮挡交给面板本身。
 *
 * 打开 Agent 抽屉时全身跳出来（用户明确要的）。其余：正在做事、或刚被逗了
 * 一下（庆祝 / 炸毛 / 投喂）一律全身——那是事件，值得整只跳出来。
 *
 * 注意 thinking 不用单独列：它只在 agentStatus 为 sending 或 run 在跑时出现，
 * 而那两种情况下 activity 已经是 working 了。
 * curious（画布上选了节点）也不列——那是日常状态，不该让她频繁长身体；
 * 她的「注意到」由眼睛和头部转向节点表达（看下面的节点注视）。
 */
export const resolveWhaleMode = ({
  activity,
  reaction,
  feedPulse,
  docked = false,
}: {
  activity: WhaleActivity;
  reaction: WhaleReaction;
  feedPulse: number;
  docked?: boolean;
}): WhaleMode => {
  const acting =
    activity === "working" ||
    activity === "error" ||
    reaction === "celebrate" ||
    reaction === "concerned" ||
    feedPulse > 0;
  if (acting) return "full";
  return docked || activity === "open" ? "full" : "head";
};

export const WhaleGirlCompanion = memo(function WhaleGirlCompanion({
  reaction,
  activity,
  mode,
  pose,
  perched,
  feeding,
  reducedMotion,
  quiet,
  forcedLine,
  onFeed,
}: {
  reaction: WhaleReaction;
  activity: WhaleActivity;
  mode: WhaleMode;
  pose: WhalePose;
  perched: boolean;
  feeding: boolean;
  reducedMotion: boolean;
  /** 用户正在专心创作（刚改过画布）时为 true——她把碎碎念咽回去，不打扰。 */
  quiet: boolean;
  forcedLine: WhaleLine | null;
  onFeed?: () => void;
}) {
  const [line, setLine] = useState<{ text: string; tone: WhaleTone; id: number } | null>(null);
  const [fed, setFed] = useState(0);
  const lastLineRef = useRef<string | undefined>(undefined);
  const hideTimerRef = useRef(0);
  /** 空闲太久会打盹（活人感）：任何互动都会把她叫醒。 */
  const [napping, setNapping] = useState(false);
  const napTimerRef = useRef(0);

  const wake = useCallback(() => {
    setNapping(false);
    window.clearTimeout(napTimerRef.current);
    if (!reducedMotion && reaction === "idle" && activity === "idle") {
      napTimerRef.current = window.setTimeout(() => setNapping(true), 45_000);
    }
  }, [reducedMotion, reaction, activity]);

  const say = useCallback((text: string, tone: WhaleTone = "chatter", hold = 2600) => {
    lastLineRef.current = text;
    setLine({ text, tone, id: Date.now() + Math.random() });
    window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setLine(null), hold);
  }, []);

  /**
   * 反应驱动的台词。**只在真实事件时开口**：新增 / 删除节点（庆祝 / 炸毛）
   * 和 agent 出错。选节点（curious）、agent 在跑（thinking）、抽屉打开
   * （listening）都刻意不发声——用户点一下画布她就说话是最重的一种打扰。
   */
  useEffect(() => {
    if (reaction === "celebrate") say(pick(LINES.celebrate, lastLineRef.current), "happy", 2_800);
    else if (reaction === "concerned")
      say(pick(LINES.concerned, lastLineRef.current), "worry", 3_200);
  }, [reaction, say]);

  // 外部（点击 / 拖拽 / 趴面板）递进来的台词。
  useEffect(() => {
    if (!forcedLine) return;
    wake();
    say(forcedLine.text, forcedLine.tone ?? "chatter", 2_200);
  }, [forcedLine?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * 空闲碎碎念：改成**低频引导语**，引导用户去用 Agent 创作，而不是无意义的弹幕。
   * 间隔 2.5~5 分钟；用户刚改过画布（quiet）时完全不响。
   */
  useEffect(() => {
    if (quiet || reaction !== "idle" || activity !== "idle" || reducedMotion) return;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(
        () => {
          say(pick(GUIDE_CHATTER, lastLineRef.current), "chatter", 3_400);
          schedule();
        },
        150_000 + Math.random() * 150_000,
      );
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [quiet, reaction, activity, reducedMotion, say]);

  useEffect(() => {
    wake();
    return () => window.clearTimeout(napTimerRef.current);
  }, [wake]);

  useEffect(() => () => window.clearTimeout(hideTimerRef.current), []);

  const handleFeed = useCallback(
    (event: ReactMouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      wake();
      setFed((value) => value + 1);
      onFeed?.();
      say(pick(LINES.snack, lastLineRef.current), "snack", 2_600);
    },
    [onFeed, say, wake],
  );

  /**
   * 鼠标凑近只把她叫醒（打盹时说一句），不说话。
   * 之前每次悬停都蹦台词 + 一大串 title 提示，把画布挡住了——用户明确否掉。
   */
  const handleHover = useCallback(() => {
    wake();
    if (napping) say("唔…我醒了！", "chatter", 1_800);
  }, [napping, say, wake]);

  // 拖拽 / 趴面板的台词由父组件通过 forcedLine 递进来，这里只负责打盹的嘟囔。
  useEffect(() => {
    if (!napping || reducedMotion) return;
    say(pick(LINES.nap, lastLineRef.current), "chatter", 3_400);
  }, [napping, reducedMotion, say]);

  const frame = resolveWhaleFrame({ mode, pose, activity, reaction, feeding, napping, perched });
  const offsetX =
    frame.col === null ? "calc(-40% - var(--whale-turn, 0) * 20%)" : `${-20 * frame.col}%`;
  const rootRef = useRef<HTMLSpanElement | null>(null);

  // 只在跨过档位时写 CSS 变量。快速扫过也逐格转头；从不在相邻帧间滑动、插值或拉伸。
  useEffect(() => {
    const root = rootRef.current;
    if (!root || reducedMotion || frame.col !== null) return;
    let turn = 0;
    let target = 0;
    let stepTimer = 0;
    let raf = 0;
    let interval = 0;
    let cached: DOMRect | undefined;
    let cachedAt = 0;
    const step = () => {
      stepTimer = 0;
      if (turn === target) return;
      turn += Math.sign(target - turn);
      root.style.setProperty("--whale-turn", String(turn));
      if (turn !== target) stepTimer = window.setTimeout(step, 75);
    };
    const aim = (next: number) => {
      if (target === next) return;
      target = next;
      if (!stepTimer) step();
    };
    const reset = () => {
      window.cancelAnimationFrame(raf);
      raf = 0;
      cached = undefined;
      aim(0);
    };
    const lookAtNode = () => {
      if (document.hidden) return;
      const node = document.querySelector(
        ".react-flow__node.selected, .react-flow__node-weftcanvas.selected",
      );
      if (!node) return aim(0);
      const rect = node.getBoundingClientRect();
      const mine = root.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - (mine.left + mine.width / 2);
      aim(Math.abs(dx) < 16 ? 0 : Math.sign(dx) * (Math.abs(dx) < 120 ? 1 : 2));
    };
    let x = 0;
    let y = 0;
    const lookAtPointer = () => {
      raf = 0;
      const now = performance.now();
      if (!cached || now - cachedAt > 600) {
        cached = root.getBoundingClientRect();
        cachedAt = now;
      }
      const dx = x - (cached.left + cached.width / 2);
      const distance = Math.abs(dx);
      if (distance > 340 || y < cached.top - 280 || y > cached.bottom + 280) return aim(0);
      // 回程留一点余量，鼠标停在边界时不反复跳帧。
      const near = target ? 35 : 50;
      const far = Math.abs(target) === 2 ? 165 : 185;
      aim(distance < near ? 0 : Math.sign(dx) * (distance < far ? 1 : 2));
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      x = event.clientX;
      y = event.clientY;
      if (!raf) raf = window.requestAnimationFrame(lookAtPointer);
    };
    if (reaction === "curious") {
      lookAtNode();
      interval = window.setInterval(lookAtNode, 900);
    } else {
      window.addEventListener("pointermove", onMove, { passive: true });
      document.addEventListener("pointerleave", reset);
    }
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", reset);
      window.removeEventListener("blur", reset);
      window.cancelAnimationFrame(raf);
      window.clearTimeout(stepTimer);
      window.clearInterval(interval);
      root.style.removeProperty("--whale-turn");
    };
  }, [frame.col, reaction, reducedMotion, mode]);

  return (
    <span
      ref={rootRef}
      className="wc-agent-whale"
      data-whale-mode={mode}
      data-whale-pose={pose}
      data-whale-reaction={reaction}
      data-whale-activity={activity}
      data-whale-fed={feeding || undefined}
      data-whale-napping={frame.face === "nap" || undefined}
      onContextMenu={handleFeed}
      onPointerEnter={handleHover}
      aria-hidden="true"
    >
      <span className="wc-whale-aura" />
      <span className="wc-whale-figure">
        <span
          className="wc-whale-model"
          data-face={frame.face}
          data-blink={frame.blink && !reducedMotion}
        >
          <img
            className="wc-whale-atlas"
            src="/agent/whale-girl/poses-ink.webp"
            alt=""
            draggable={false}
            style={{ transform: `translate(${offsetX}, ${-12.5 * frame.row}%)` }}
          />
        </span>
      </span>
      <span className="wc-agent-companion-eyes wc-whale-glint" />
      <span className="wc-whale-fx">
        <i className="wc-whale-heart" />
        <i className="wc-whale-heart wc-whale-heart--b" />
        <i className="wc-whale-spark" />
        <i className="wc-whale-spark wc-whale-spark--b" />
        <i className="wc-whale-sweat" />
        <i className="wc-whale-poof" />
        <i className="wc-whale-zzz">
          <span>Z</span>
          <span>z</span>
          <span>z</span>
        </i>
      </span>
      <span className="wc-whale-fish" key={fed}>
        🐟
      </span>
      <span className="wc-whale-bubble" data-tone={line?.tone ?? "chatter"}>
        {line ? <b key={line.id}>{line.text}</b> : null}
      </span>
    </span>
  );
});

export const whaleGreetingLine = () => pick(LINES.greet);
export const whaleStyleSwitchLine = () => pick(LINES.switched);
export const whaleDraggedLine = () => pick(LINES.dragged);
export const whaleDockedLine = () => pick(LINES.docked);
export const whalePeekLine = () => pick(LINES.peek);
