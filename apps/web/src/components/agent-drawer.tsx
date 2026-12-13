import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  CircleAlert,
  CircleStop,
  Clapperboard,
  Copy,
  Download,
  FilePlus2,
  History,
  ImagePlus,
  Maximize2,
  LoaderCircle,
  LogIn,
  Network,
  Paperclip,
  Plus,
  Pencil,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Unlink,
  Wand2,
  X,
} from "lucide-react";
import {
  AGENT_MESSAGE_ATTACHMENT_LIMITS,
  canvasNodeLabels,
  type AgentConversation,
  type AgentCreativeGuidance,
  type AgentCreativeMode,
  type AgentExecutionPermission,
  type AgentMessage as AgentMessageData,
  type AgentMessageAttachmentInput,
  type AgentRun,
} from "@weftcanvas/contracts";
import {
  agentExecutionPermissionHints,
  agentExecutionPermissionLabels,
  agentExecutionPermissions,
  MAX_AGENT_MESSAGE_CHARS,
} from "@weftcanvas/contracts";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

import { executeAgentActions, readAgentActionExecution } from "../lib/agent-action-executor";
import {
  readAgentCreativeGuidance,
  readProfessionalBaselineStatus,
  writeAgentCreativeGuidance,
} from "../lib/agent-creative-guidance";
import { downloadAgentConversationExport } from "../lib/agent-conversation-export";
import { formatAgentMessage } from "../lib/agent-message-format";
import {
  assertAgentAttachmentsWithinLimits,
  createAgentAttachmentFromFile,
  createAgentAttachmentFromMedia,
} from "../lib/agent-attachments";
import { nodeCreationDimensions } from "../lib/node-factory";
import { readCurrentAgentCanvasContext } from "../lib/current-canvas-context";
import { useAgentLinkStore, useAgentLinkedNodeIds } from "../state/agent-link-store";
import { useAgentStore } from "../state/agent-store";
import { useCanvasStore } from "../state/canvas-store";
import { useCloudProjectStore } from "../state/cloud-project-store";
import { useUiPreferencesStore } from "../state/ui-preferences-store";
import { useIdentityStore } from "../state/identity-store";
import { useToastStore, type ToastTone } from "../state/toast-store";
import { AgentConnectorsPanel } from "./agent-connectors-panel";
import { AgentMaterialThumb } from "./agent-material-port";
import { AgentModelSelect } from "./agent-model-select";
import { AgentSkillsMenu } from "./agent-skills-menu";
import { CanvasSelect } from "./canvas-select";
import { companionStyleLabel, nextCompanionStyle } from "./agent-companion";

type VisibleAgentCreativeMode = Exclude<AgentCreativeMode, "baseline">;

const CREATIVE_MODE_OPTIONS: Array<{
  value: VisibleAgentCreativeMode;
  label: string;
  title: string;
}> = [
  { value: "freeform", label: "自由协作", title: "按当前进程调用专业知识辅助，不强加创作流程" },
  {
    value: "professional",
    label: "专业辅助",
    title: "先确定画面比例、画风与目标时长基线，再按专业阶段推进创作",
  },
];

/** 执行权限档：标签与提示语都来自 contracts，避免界面与协议各自为政。 */
const EXECUTION_PERMISSION_OPTIONS = agentExecutionPermissions.map((value) => ({
  value,
  label: agentExecutionPermissionLabels[value],
  title: agentExecutionPermissionHints[value],
  detail: agentExecutionPermissionHints[value],
}));

type BaselineField = keyof Pick<
  AgentCreativeGuidance["baseline"],
  "aspectRatio" | "visualStyle" | "targetDuration"
>;

const BASELINE_PRESETS: Record<BaselineField, readonly string[]> = {
  aspectRatio: ["16:9", "9:16", "1:1", "4:3"],
  visualStyle: ["电影写实", "商业广告", "动画插画", "水墨东方"],
  targetDuration: ["15 秒", "30 秒", "60 秒", "90 秒"],
};

const BASELINE_STEPS: ReadonlyArray<{
  field: BaselineField;
  label: string;
  prompt: string;
  placeholder: string;
  maxLength: number;
}> = [
  {
    field: "aspectRatio",
    label: "画面比例",
    prompt: "这次创作准备采用什么画面比例？",
    placeholder: "自定义比例",
    maxLength: 48,
  },
  {
    field: "visualStyle",
    label: "画风",
    prompt: "你希望这次创作呈现什么画风？",
    placeholder: "自定义画风",
    maxLength: 240,
  },
  {
    field: "targetDuration",
    label: "目标时长",
    prompt: "这次创作的目标时长是多少？",
    placeholder: "自定义时长",
    maxLength: 96,
  },
];

const messageTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const AGENT_THINKING_LABELS: Record<string, string> = {
  minimal: "最低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最大",
  ultra: "极限",
};

function thinkingLevelLabel(level: string) {
  return AGENT_THINKING_LABELS[level] ?? level;
}

/** 把一段内容落成画布上的文本节点（放在当前视口中心）；阅读浮层与消息工具共用这一条路径。返回是否创建成功。 */
function createTextNodeFromContent(
  body: string,
  showToast: (message: string, tone: ToastTone) => void,
) {
  const text = body.trim();
  if (!text) {
    showToast("内容为空，无法创建节点", "error");
    return false;
  }
  try {
    const state = useCanvasStore.getState();
    const shell = document.querySelector<HTMLElement>(".wc-flow-shell");
    const rect = shell?.getBoundingClientRect();
    const viewport = state.viewport;
    const screenX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const screenY = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const flowX = (screenX - (rect?.left ?? 0) - viewport.x) / (viewport.zoom || 1);
    const flowY = (screenY - (rect?.top ?? 0) - viewport.y) / (viewport.zoom || 1);
    const dimensions = nodeCreationDimensions(
      "text",
      useUiPreferencesStore.getState().defaultNodeAspectRatio,
    );
    const id = state.addNode("text", {
      x: flowX - dimensions.width / 2,
      y: flowY - dimensions.height / 2,
    });
    state.updateNodeData(id, { body: text }, false);
    showToast("已创建文本节点", "success");
    return true;
  } catch (cause) {
    showToast(cause instanceof Error ? cause.message : "创建文本节点失败", "error");
    return false;
  }
}

export const AgentDrawer = memo(function AgentDrawer() {
  const open = useAgentStore((state) => state.open);
  const close = useAgentStore((state) => state.close);
  const conversations = useAgentStore((state) => state.conversations);
  const activeConversationId = useAgentStore((state) => state.activeConversationId);
  const detail = useAgentStore((state) => state.detail);
  const agentStatus = useAgentStore((state) => state.status);
  const error = useAgentStore((state) => state.error);
  const models = useAgentStore((state) => state.models);
  const modelStatus = useAgentStore((state) => state.modelStatus);
  const modelError = useAgentStore((state) => state.modelError);
  const selectedModelId = useAgentStore((state) => state.selectedModelId);
  const reasoningEffort = useAgentStore((state) => state.reasoningEffort);
  const setReasoningEffort = useAgentStore((state) => state.setReasoningEffort);
  const load = useAgentStore((state) => state.load);
  const loadModels = useAgentStore((state) => state.loadModels);
  const loadSkills = useAgentStore((state) => state.loadSkills);
  const executionPermission = useAgentStore((state) => state.executionPermission);
  const setExecutionPermission = useAgentStore((state) => state.setExecutionPermission);
  const setSelectedModelId = useAgentStore((state) => state.setSelectedModelId);
  const reset = useAgentStore((state) => state.reset);
  const createConversation = useAgentStore((state) => state.createConversation);
  const selectConversation = useAgentStore((state) => state.selectConversation);
  const send = useAgentStore((state) => state.send);
  const cancel = useAgentStore((state) => state.cancel);
  const confirmProposal = useAgentStore((state) => state.confirmProposal);
  const dismissProposal = useAgentStore((state) => state.dismissProposal);
  const recordReceipt = useAgentStore((state) => state.recordReceipt);
  const projectId = useCanvasStore((state) => state.projectId);
  const projectName = useCanvasStore((state) => state.projectName);
  const companionStyle = useUiPreferencesStore((state) => state.companionStyle);
  const setCompanionStyle = useUiPreferencesStore((state) => state.setCompanionStyle);
  const identityStatus = useIdentityStore((state) => state.status);
  const identityError = useIdentityStore((state) => state.error);
  const openAccount = useIdentityStore((state) => state.openDialog);
  const hydrateIdentity = useIdentityStore((state) => state.hydrate);
  const showToast = useToastStore((state) => state.show);
  const identityMode = identityStatus === "authenticated" ? "authenticated" : "anonymous";
  const isAuthenticated = identityStatus === "authenticated";
  const [draft, setDraft] = useState("");
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const [creativeGuidance, setCreativeGuidance] = useState<AgentCreativeGuidance>(() =>
    readAgentCreativeGuidance(projectId),
  );
  const [showLatest, setShowLatest] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [proposalPending, setProposalPending] = useState<"confirm" | "dismiss" | "modify" | null>(
    null,
  );
  const [readerMessage, setReaderMessage] = useState<AgentMessageData | null>(null);
  const [readerDraft, setReaderDraft] = useState("");
  /** 本轮显式附加的参考素材（粘贴 / 选择文件）。 */
  const [attachments, setAttachments] = useState<AgentMessageAttachmentInput[]>([]);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const wasNearBottom = useRef(true);
  const previousConversationId = useRef<string | null>(null);
  const previousIdentityMode = useRef(identityMode);
  const processingRuns = useRef(new Set<string>());
  const drawerRef = useRef<HTMLElement>(null);

  // 对话设置面板：点面板外或按 Esc 收起。模型 / 技能自己的浮层 portal 到 body，
  // 点它们不能被当成「点在外面」把设置面板关掉。
  useEffect(() => {
    if (!settingsOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (settingsRef.current?.contains(target) || settingsButtonRef.current?.contains(target)) {
        return;
      }
      if (
        target.closest(
          "[data-wc-preserve-drawers], .wc-canvas-select-menu, .wc-cat-select-menu, .wc-agent-skills-dialog",
        )
      ) {
        return;
      }
      setSettingsOpen(false);
    };
    const keyboard = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 面板里的技能 / 下拉还开着时，第一次 Escape 只收那一层；否则
      // 会连同设置面板一起关掉，用户想改的权限档也随之消失。
      if (settingsRef.current?.querySelector('[aria-expanded="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      setSettingsOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", keyboard);
    };
  }, [settingsOpen]);

  const nodes = useCanvasStore((state) => state.nodes);
  const linkedNodeIds = useAgentLinkedNodeIds(projectId);
  const removeAgentLink = useAgentLinkStore((state) => state.remove);
  const cloudLinked = useCloudProjectStore((state) => Boolean(state.links[projectId]));
  const linkedNodes = useMemo(
    () =>
      linkedNodeIds.flatMap((id) => {
        const node = nodes.find((item) => item.id === id);
        return node ? [node] : [];
      }),
    [linkedNodeIds, nodes],
  );
  const selectedModel = models.find((model) => model.id === selectedModelId) ?? null;
  const supportsMedia = selectedModel?.mediaInput?.images === true;
  // 只连了素材、没写字也能发（发送时由 store 补一句「请参考这些素材。」）。
  const hasLinkedMedia =
    supportsMedia &&
    linkedNodes.some(
      (node) => node.data.media && (node.data.kind === "image" || node.data.kind === "video"),
    );
  // 发送前要先把连线素材编码成附件，这段时间 busy 还没亮；用它挡住连按 Enter 的重复发送。
  const submittingRef = useRef(false);
  const thinkingLevels = useMemo(
    () => models.find((model) => model.id === selectedModelId)?.thinking?.levels ?? [],
    [models, selectedModelId],
  );
  const thinkingDefault = thinkingLevels.includes("medium") ? "medium" : (thinkingLevels[0] ?? "");
  const thinkingOptions = useMemo(
    () =>
      thinkingLevels.map((level) => ({
        value: level,
        label: `思考 · ${thinkingLevelLabel(level)}`,
        title: thinkingLevelLabel(level),
      })),
    [thinkingLevels],
  );
  const activeRun = detail?.latestRun;
  const running = activeRun?.status === "queued" || activeRun?.status === "running";
  const busy =
    agentStatus === "sending" ||
    running ||
    cancelPending ||
    proposalPending !== null ||
    attachmentBusy;
  const modelReady =
    modelStatus === "ready" &&
    selectedModelId !== null &&
    models.some((model) => model.id === selectedModelId);
  const characterMood =
    running || agentStatus === "sending"
      ? "thinking"
      : activeRun?.status === "failed" || agentStatus === "error"
        ? "concerned"
        : detail?.messages.at(-1)?.role === "assistant"
          ? "speaking"
          : "listening";
  const panelStatus = getPanelStatus({ identityStatus, agentStatus, running, cancelPending });
  const lastMessage = detail?.messages.at(-1) ?? null;
  const hasUserMessage = detail?.messages.some((message) => message.role === "user") ?? false;
  const professionalBaselineStatus = readProfessionalBaselineStatus(creativeGuidance);
  const missingBaselineStepIndex = BASELINE_STEPS.findIndex(
    ({ field }) => !creativeGuidance.baseline[field]?.trim(),
  );
  const baselineStepIndex =
    missingBaselineStepIndex >= 0 ? missingBaselineStepIndex : BASELINE_STEPS.length - 1;
  const activeBaselineStep =
    creativeGuidance.mode === "professional" && hasUserMessage && !professionalBaselineStatus.ready
      ? (BASELINE_STEPS[baselineStepIndex] ?? BASELINE_STEPS.at(-1)!)
      : null;

  useEffect(() => {
    const identityChanged = previousIdentityMode.current !== identityMode;
    previousIdentityMode.current = identityMode;
    if (identityChanged) reset();
    if (open && identityStatus === "authenticated") {
      void Promise.all([load(projectId, identityChanged), loadModels(true), loadSkills()]);
    }
  }, [identityMode, identityStatus, load, loadModels, loadSkills, open, projectId, reset]);

  useEffect(() => {
    const nextGuidance = readAgentCreativeGuidance(projectId);
    setCreativeGuidance(nextGuidance);
  }, [projectId]);

  useEffect(() => {
    if (!open || !isAuthenticated) return;
    if (!window.matchMedia("(pointer: fine)").matches || window.innerWidth <= 720) return;
    const focusedAtOpen = document.activeElement;
    const timeoutId = window.setTimeout(() => {
      const activeElement = document.activeElement;
      const focusStillAvailable =
        activeElement === focusedAtOpen ||
        activeElement === document.body ||
        activeElement?.classList.contains("wc-agent-companion");
      if (focusStillAvailable) textareaRef.current?.focus({ preventScroll: true });
    }, 180);
    return () => window.clearTimeout(timeoutId);
  }, [isAuthenticated, open]);

  // field-sizing: content 的高度不参与 grid 轨道尺寸计算（Chromium 缺陷）：轨道按
  // rows 回退尺寸取值，长文本会把文本域顶出 composer、叠到底栏上。改为行内确定
  // 高度——轨道按确定高度取值；封顶仍交给 CSS max-height，超出部分靠 overflow 滚动。
  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (!field) return;
    const resize = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight}px`;
    };
    resize();
    let lastWidth = field.getBoundingClientRect().width;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (Math.abs(width - lastWidth) < 0.5) return;
      lastWidth = width;
      resize();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [activeBaselineStep, draft]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        !drawerRef.current?.contains(document.activeElement)
      )
        return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [close, open]);

  useLayoutEffect(() => {
    const list = messageListRef.current;
    if (!list || !detail) return;
    const conversationChanged = previousConversationId.current !== detail.conversation.id;
    previousConversationId.current = detail.conversation.id;
    if (conversationChanged || wasNearBottom.current) {
      list.scrollTop = list.scrollHeight;
      setShowLatest(false);
    } else {
      setShowLatest(true);
    }
  }, [
    detail?.conversation.id,
    detail?.messages.length,
    detail?.latestRun?.status,
    detail?.latestRun?.proposalStatus,
    detail?.latestRun?.receipt?.createdAt,
    activeBaselineStep?.field,
  ]);

  useEffect(() => {
    const run = detail?.latestRun;
    const conversationId = detail?.conversation.id;
    const executable =
      run?.executionMode === "direct" ||
      (run?.executionMode === "proposal" && run.proposalStatus === "confirmed");
    if (
      !run ||
      !conversationId ||
      run.status !== "completed" ||
      !run.actions.length ||
      run.receipt ||
      !executable
    )
      return;
    const executionId = `${conversationId}:${run.id}`;
    if (processingRuns.current.has(executionId)) return;
    processingRuns.current.add(executionId);

    void (async () => {
      const before = readCurrentAgentCanvasContext(creativeGuidance);
      const recovered = readAgentActionExecution(projectId, run.id);
      const baselineStatus = readProfessionalBaselineStatus(creativeGuidance);
      if (!recovered && baselineStatus.required && !baselineStatus.ready) {
        const reason = `专业辅助需先完成基线：${baselineStatus.missing.join("、")}`;
        const recorded = await recordReceipt(conversationId, run.id, {
          contextRevisionBefore: before.contextRevision,
          contextRevisionAfter: before.contextRevision,
          appliedActions: 0,
          skippedActions: run.actions.map((_, index) => ({ index, reason })),
          status: "rejected",
          reason,
        });
        showToast(recorded ? reason : "基线未完成，画布操作已阻止，但回执暂未同步", "error");
        processingRuns.current.delete(executionId);
        return;
      }
      if (!recovered && before.contextRevision !== run.contextRevision) {
        const reason = "画布在提案后已发生变化，本次操作没有执行";
        const recorded = await recordReceipt(conversationId, run.id, {
          contextRevisionBefore: before.contextRevision,
          contextRevisionAfter: before.contextRevision,
          appliedActions: 0,
          skippedActions: run.actions.map((_, index) => ({ index, reason })),
          status: "rejected",
          reason,
        });
        showToast(recorded ? `${reason}，请重新提案` : "旧提案已阻止执行，但回执暂未同步", "error");
        processingRuns.current.delete(executionId);
        return;
      }

      try {
        const result = recovered ?? executeAgentActions(projectId, run.id, run.actions);
        const after = readCurrentAgentCanvasContext(creativeGuidance);
        const status =
          result.skipped === 0 && result.applied === run.actions.length
            ? "applied"
            : result.applied > 0
              ? "partial"
              : "rejected";
        const reason =
          status === "applied"
            ? null
            : status === "partial"
              ? `已应用 ${result.applied} 项，另有 ${result.skipped} 项未能应用`
              : "画布未接受这组操作";
        const recorded = await recordReceipt(conversationId, run.id, {
          contextRevisionBefore: recovered ? run.contextRevision : before.contextRevision,
          contextRevisionAfter: after.contextRevision,
          appliedActions: result.applied,
          skippedActions: result.skippedActions,
          status,
          reason,
        });
        if (!recorded) {
          showToast("画布操作已完成，但执行回执暂未同步", "error");
        } else if (!result.alreadyApplied) {
          showToast(
            status === "applied"
              ? `Agent 已完成 ${result.applied} 项画布操作`
              : reason || "Agent 操作未能完整应用",
            status === "applied" ? "success" : "error",
          );
        }
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : "Agent 操作未能应用到画布";
        const after = readCurrentAgentCanvasContext(creativeGuidance);
        await recordReceipt(conversationId, run.id, {
          contextRevisionBefore: recovered ? run.contextRevision : before.contextRevision,
          contextRevisionAfter: after.contextRevision,
          appliedActions: 0,
          skippedActions: run.actions.map((_, index) => ({ index, reason })),
          status: "rejected",
          reason,
        });
        showToast(reason, "error");
      } finally {
        processingRuns.current.delete(executionId);
      }
    })();
  }, [
    creativeGuidance,
    detail?.conversation.id,
    detail?.latestRun,
    projectId,
    recordReceipt,
    showToast,
  ]);

  if (!open) return null;

  const copyMessage = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      showToast("已复制", "success");
    } catch {
      showToast("复制失败，请手动选择文本", "error");
    }
  };

  /** 把这条内容变成画布上的文本节点（放在当前视口中心）。 */
  const createTextNodeFromMessage = (body: string) => {
    if (createTextNodeFromContent(body, showToast)) setReaderMessage(null);
  };

  const addAttachmentFiles = async (files: File[]) => {
    if (!supportsMedia) {
      showToast("当前模型不支持图片输入，请先切换到多模态模型", "error");
      return;
    }
    if (attachmentBusy) return;
    const supported = files.filter(
      (file) => file.type.startsWith("image/") || file.type.startsWith("video/"),
    );
    if (!supported.length) return;
    const remaining = AGENT_MESSAGE_ATTACHMENT_LIMITS.maxPerMessage - attachments.length;
    if (remaining <= 0) {
      showToast(`最多附加 ${AGENT_MESSAGE_ATTACHMENT_LIMITS.maxPerMessage} 个参考素材`, "error");
      return;
    }
    setAttachmentBusy(true);
    try {
      const created: AgentMessageAttachmentInput[] = [];
      for (const file of supported.slice(0, remaining)) {
        try {
          created.push(await createAgentAttachmentFromFile(file));
        } catch (cause) {
          showToast(cause instanceof Error ? cause.message : "参考素材读取失败", "error");
        }
      }
      if (!created.length) return;
      const next = [...attachments, ...created];
      try {
        assertAgentAttachmentsWithinLimits(next);
        setAttachments(next);
      } catch (cause) {
        showToast(cause instanceof Error ? cause.message : "参考素材过大", "error");
      }
    } finally {
      setAttachmentBusy(false);
    }
  };

  const onComposerPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const files = clipboardFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    void addAttachmentFiles(files);
  };

  const onComposerDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    const files = Array.from(event.dataTransfer.files ?? []);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    void addAttachmentFiles(files);
  };

  /**
   * 发送时把「显式附件 + 连线节点素材」合成一份列表。模型不支持图片时：
   * 显式附件直接拦住（用户看得见它们，不能假装发过），纯连线素材则退回
   * 文字对话并明确提示，避免所有对话都被一条旧连线卡死。
   */
  const collectOutgoingAttachments = async (): Promise<AgentMessageAttachmentInput[] | null> => {
    if (!supportsMedia) {
      if (attachments.length) {
        showToast("当前模型不支持图片输入，请先切换到多模态模型", "error");
        return null;
      }
      if (linkedNodes.some((node) => node.data.media)) {
        showToast("当前模型不支持图片输入，连线素材本轮不会发送", "error");
      }
      return [];
    }
    const mediaNodes = linkedNodes.filter(
      (node) =>
        node.data.media &&
        (node.data.kind === "image" || node.data.kind === "video") &&
        !attachments.some((attachment) => attachment.nodeId === node.id),
    );
    const remaining = Math.max(
      0,
      AGENT_MESSAGE_ATTACHMENT_LIMITS.maxPerMessage - attachments.length,
    );
    if (mediaNodes.length > remaining) {
      const limit = AGENT_MESSAGE_ATTACHMENT_LIMITS.maxPerMessage;
      showToast(
        remaining
          ? `每轮最多发送 ${limit} 个参考素材，这次先发前 ${remaining} 个连线素材`
          : `本轮已附加 ${limit} 个素材，连线素材这次不会发送`,
        "info",
      );
    }
    // 各素材互不依赖，并行读取与压缩；结果按连线顺序排列。
    const fromLinks = (
      await Promise.all(
        mediaNodes.slice(0, remaining).map(async (node) => {
          if (!node.data.media) return null;
          try {
            return await createAgentAttachmentFromMedia(node.data.media, {
              projectId,
              cloudLinked,
              nodeId: node.id,
            });
          } catch (cause) {
            showToast(
              cause instanceof Error ? cause.message : `节点 ${node.id} 的素材读取失败`,
              "error",
            );
            return null;
          }
        }),
      )
    ).filter((attachment): attachment is AgentMessageAttachmentInput => Boolean(attachment));
    const outgoing = [...attachments, ...fromLinks];
    try {
      assertAgentAttachmentsWithinLimits(outgoing);
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "参考素材超出本轮上限", "error");
      return null;
    }
    return outgoing;
  };

  const submit = async () => {
    if (!isAuthenticated) {
      openAccount("login");
      return;
    }
    if (busy || submittingRef.current || (!draft.trim() && !attachments.length && !hasLinkedMedia))
      return;
    if (activeBaselineStep) {
      await submitBaselineAnswer(draft);
      return;
    }
    submittingRef.current = true;
    try {
      if (hasLinkedMedia) setAttachmentBusy(true);
      let outgoing: AgentMessageAttachmentInput[] | null;
      try {
        outgoing = await collectOutgoingAttachments();
      } finally {
        if (hasLinkedMedia) setAttachmentBusy(false);
      }
      if (outgoing === null) return;
      const completed = await send(
        projectId,
        draft,
        readCurrentAgentCanvasContext(creativeGuidance),
        outgoing,
      );
      if (completed) {
        setDraft("");
        setAttachments([]);
      }
    } finally {
      submittingRef.current = false;
    }
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  };

  const scrollToLatest = () => {
    const list = messageListRef.current;
    if (!list) return;
    list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    wasNearBottom.current = true;
    setShowLatest(false);
  };

  const stopRun = async () => {
    if (cancelPending) return;
    setCancelPending(true);
    try {
      await cancel();
    } finally {
      setCancelPending(false);
    }
  };

  const resolveProposal = async (mode: "confirm" | "dismiss" | "modify") => {
    if (!activeRun?.proposal || activeRun.proposalStatus !== "pending" || proposalPending) return;
    setProposalPending(mode);
    try {
      if (mode === "confirm") {
        const baselineStatus = readProfessionalBaselineStatus(creativeGuidance);
        if (baselineStatus.required && !baselineStatus.ready) {
          textareaRef.current?.focus({ preventScroll: true });
          showToast(`请先完成基线：${baselineStatus.missing.join("、")}`, "error");
          return;
        }
        const context = readCurrentAgentCanvasContext(creativeGuidance);
        await confirmProposal(context.contextRevision);
        return;
      }
      const dismissed = await dismissProposal();
      if (dismissed && mode === "modify") {
        setDraft(`调整“${activeRun.proposal.title}”：`);
        window.requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
      }
    } finally {
      setProposalPending(null);
    }
  };

  const saveCreativeGuidance = (next: AgentCreativeGuidance) => {
    setCreativeGuidance(writeAgentCreativeGuidance(projectId, next));
  };

  const submitBaselineAnswer = async (answer: string) => {
    if (!activeBaselineStep || busy) return;
    const value = answer.trim().slice(0, activeBaselineStep.maxLength);
    if (!value) return;
    const finalStep = activeBaselineStep.field === BASELINE_STEPS.at(-1)?.field;
    const nextGuidance: AgentCreativeGuidance = {
      ...creativeGuidance,
      baseline: {
        ...creativeGuidance.baseline,
        [activeBaselineStep.field]: value,
        locked: finalStep,
      },
    };
    const completed = await send(projectId, value, readCurrentAgentCanvasContext(nextGuidance));
    if (!completed) return;
    saveCreativeGuidance(nextGuidance);
    setDraft("");
  };

  const updateCreativeMode = (value: string) => {
    const mode = CREATIVE_MODE_OPTIONS.find((option) => option.value === value)?.value;
    if (!mode) return;
    saveCreativeGuidance({
      ...creativeGuidance,
      mode,
      baseline: creativeGuidance.baseline,
    });
  };

  return (
    <section
      ref={drawerRef}
      className="wc-agent-drawer wc-agent-drawer--refined"
      role="dialog"
      aria-label="画布 Agent"
      aria-modal="false"
      aria-busy={agentStatus === "loading" || agentStatus === "sending" || running || cancelPending}
      data-mood={characterMood}
      data-status={panelStatus.tone}
    >
      <div className="wc-agent-disc">
        <header className="wc-agent-header">
          <div className="wc-agent-header-main">
            <span
              className="wc-agent-mark"
              aria-hidden="true"
              data-companion-style={companionStyle}
            >
              {companionStyle === "whale" ? (
                <img
                  className="wc-agent-mark-whale"
                  src="/agent/whale-girl/portrait-ink.webp"
                  alt=""
                  draggable={false}
                />
              ) : (
                <Sparkles />
              )}
            </span>
            <span className="wc-agent-title">
              <strong>画布 Agent</strong>
              <small>
                <i aria-hidden="true" />
                {panelStatus.label}
              </small>
            </span>
            <div className="wc-agent-header-tools">
              {isAuthenticated ? (
                <button
                  type="button"
                  className="wc-agent-header-button"
                  aria-label="外部连接"
                  title="外部连接：Codex 操作画布 / Agent 操作 Blender"
                  aria-pressed={connectorsOpen}
                  onClick={() => setConnectorsOpen((value) => !value)}
                >
                  <Plug aria-hidden="true" />
                </button>
              ) : null}
              {isAuthenticated && detail ? (
                <button
                  type="button"
                  className="wc-agent-header-button"
                  aria-label="导出当前对话"
                  title="导出当前对话为 JSON（已脱敏）"
                  onClick={() => {
                    try {
                      downloadAgentConversationExport(detail);
                      showToast("已导出当前对话", "success");
                    } catch {
                      showToast("导出失败，请稍后再试", "error");
                    }
                  }}
                >
                  <Download aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                className="wc-agent-header-button"
                aria-label={`切换伙伴形象（当前：${companionStyleLabel(companionStyle)}）`}
                title={`伙伴形象：${companionStyleLabel(companionStyle)}（点击切换为${companionStyleLabel(nextCompanionStyle(companionStyle))}）`}
                aria-pressed={companionStyle === "whale"}
                onClick={() => setCompanionStyle(nextCompanionStyle(companionStyle))}
              >
                <Bot aria-hidden="true" />
              </button>
            </div>
            {isAuthenticated ? (
              <button
                type="button"
                className="wc-agent-header-button"
                aria-label="新建 Agent 对话"
                title="新建对话"
                onClick={() => void createConversation(projectId)}
                disabled={agentStatus === "loading" || busy}
              >
                <Plus aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              className="wc-agent-header-button"
              aria-label="收起 Agent"
              title="收起"
              onClick={close}
            >
              <X aria-hidden="true" />
            </button>
          </div>
          <div className="wc-agent-header-thread">
            <AgentThreadMenu
              authenticated={isAuthenticated}
              projectName={projectName}
              conversations={conversations}
              activeConversationId={activeConversationId}
              disabled={agentStatus === "loading" || agentStatus === "sending"}
              creating={agentStatus === "loading"}
              busy={busy}
              onSelect={(next) => void selectConversation(next)}
              onCreate={() => void createConversation(projectId)}
            />
          </div>
        </header>

        {!isAuthenticated ? (
          <AgentAuthGate
            status={identityStatus}
            error={identityError}
            onLogin={() => openAccount("login")}
            onRetry={() => void hydrateIdentity(true)}
          />
        ) : (
          <>
            <div
              ref={messageListRef}
              className="wc-agent-messages"
              role="log"
              aria-label="Agent 回复"
              aria-live="polite"
              onScroll={(event) => {
                const target = event.currentTarget;
                const nearBottom =
                  target.scrollHeight - target.scrollTop - target.clientHeight < 72;
                wasNearBottom.current = nearBottom;
                if (nearBottom) setShowLatest(false);
              }}
            >
              {agentStatus === "loading" && !detail ? <AgentLoading /> : null}
              {isAuthenticated &&
              agentStatus === "ready" &&
              !activeBaselineStep &&
              !running &&
              (!detail || detail.messages.length === 0) ? (
                <AgentEmptyState
                  disabled={busy || !modelReady}
                  onUseStarter={(value) => {
                    setDraft(value);
                    window.requestAnimationFrame(() =>
                      textareaRef.current?.focus({ preventScroll: true }),
                    );
                  }}
                />
              ) : null}
              {detail?.messages.map((message) => (
                <AgentMessageItem
                  key={message.id}
                  message={message}
                  onCopy={(content) => void copyMessage(content)}
                  onOpen={(target) => {
                    setReaderMessage(target);
                    setReaderDraft(target.content);
                  }}
                  onCreate={(content) => createTextNodeFromMessage(content)}
                />
              ))}
              {activeBaselineStep ? (
                <AgentBaselineQuestion
                  step={activeBaselineStep}
                  stepIndex={baselineStepIndex}
                  compact={lastMessage?.role === "assistant"}
                  disabled={busy}
                  onSelect={(value) => void submitBaselineAnswer(value)}
                />
              ) : null}
              {activeRun?.status === "completed" && activeRun.proposal && !activeRun.receipt ? (
                <AgentProposalCard
                  run={activeRun}
                  pending={proposalPending}
                  onConfirm={() => void resolveProposal("confirm")}
                  onModify={() => void resolveProposal("modify")}
                  onDismiss={() => void resolveProposal("dismiss")}
                />
              ) : null}
              {activeRun?.status === "completed" && activeRun.receipt ? (
                <AgentReceiptCard run={activeRun} />
              ) : null}
              {running ? (
                <div className="wc-agent-run" role="status">
                  <span className="wc-agent-run-indicator" aria-hidden="true">
                    <LoaderCircle className="is-spinning" />
                  </span>
                  <span className="wc-agent-run-copy">
                    <strong>
                      {activeRun?.status === "queued" ? "任务已排队" : "正在整理画布"}
                    </strong>
                    <small>{cancelPending ? "正在停止" : "正在生成回复"}</small>
                  </span>
                  <button
                    type="button"
                    aria-label="取消 Agent 任务"
                    title="停止"
                    onClick={() => void stopRun()}
                    disabled={cancelPending}
                  >
                    {cancelPending ? (
                      <LoaderCircle className="is-spinning" aria-hidden="true" />
                    ) : (
                      <Square aria-hidden="true" />
                    )}
                    <span>{cancelPending ? "停止中" : "停止"}</span>
                  </button>
                </div>
              ) : null}
              {activeRun?.status === "failed" && activeRun.error ? (
                <div className="wc-agent-run-error" role="alert">
                  <CircleAlert aria-hidden="true" />
                  <span>{activeRun.error.message}</span>
                </div>
              ) : null}
              {activeRun?.status === "cancelled" ? (
                <div className="wc-agent-run-cancelled" role="status">
                  <CircleStop aria-hidden="true" />
                  <span>已停止这次处理</span>
                </div>
              ) : null}
              {error ? (
                <div className="wc-agent-request-error" role="alert">
                  <CircleAlert aria-hidden="true" />
                  <span>{error}</span>
                  <button
                    type="button"
                    aria-label="重新连接 Agent"
                    title="重新连接"
                    onClick={() => void load(projectId, true)}
                  >
                    <RefreshCw aria-hidden="true" />
                  </button>
                </div>
              ) : null}
            </div>
          </>
        )}

        {isAuthenticated && showLatest ? (
          <button
            type="button"
            className="wc-agent-latest"
            aria-label="跳到最新消息"
            title="最新消息"
            onClick={scrollToLatest}
          >
            <ArrowDown aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {isAuthenticated && connectorsOpen ? (
        <AgentConnectorsPanel onClose={() => setConnectorsOpen(false)} />
      ) : null}

      {isAuthenticated ? (
        <div
          className="wc-agent-composer"
          data-busy={busy ? "true" : "false"}
          data-has-value={draft.trim() ? "true" : "false"}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
          }}
          onDrop={onComposerDrop}
        >
          <input
            ref={attachInputRef}
            className="wc-visually-hidden"
            type="file"
            multiple
            accept="image/*,video/*"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void addAttachmentFiles(files);
            }}
          />
          <div className="wc-agent-composer-media">
            {attachments.length || linkedNodes.length ? (
              <div className="wc-agent-attachment-tray" aria-label="本轮参考素材">
                {attachments.map((attachment) => (
                  <span
                    key={attachment.id}
                    className="wc-agent-attachment"
                    title={`${attachment.name}${attachment.kind === "video" ? "（视频首帧）" : ""}`}
                  >
                    {attachment.previewUrl ? (
                      <img src={attachment.previewUrl} alt="" draggable={false} />
                    ) : (
                      <ImagePlus aria-hidden="true" />
                    )}
                    <span>{attachment.name}</span>
                    <button
                      type="button"
                      aria-label={`移除参考素材 ${attachment.name}`}
                      title="移除"
                      disabled={busy}
                      onClick={() =>
                        setAttachments((current) =>
                          current.filter((item) => item.id !== attachment.id),
                        )
                      }
                    >
                      <X aria-hidden="true" />
                    </button>
                  </span>
                ))}
                {linkedNodes.map((node) => (
                  <span
                    key={`link-${node.id}`}
                    className="wc-agent-link-chip"
                    title={
                      node.data.media
                        ? `${node.data.media.name}（发送时作为参考素材）`
                        : "该节点没有可发送的图片或视频"
                    }
                  >
                    <AgentMaterialThumb media={node.data.media} kind={node.data.kind} />
                    <span>{linkedNodeLabel(node.id, node.data.kind, node.data.media?.name)}</span>
                    <button
                      type="button"
                      aria-label="断开与 Agent 的连线"
                      title="断开连线"
                      disabled={busy}
                      onClick={() => removeAgentLink(projectId, node.id)}
                    >
                      <Unlink aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            {!supportsMedia && (attachments.length > 0 || linkedNodes.some((n) => n.data.media)) ? (
              <div className="wc-agent-media-hint" role="status">
                <CircleAlert aria-hidden="true" />
                <span>当前模型不支持图片输入，发送前请切换到多模态模型。</span>
              </div>
            ) : null}
          </div>
          <textarea
            ref={textareaRef}
            aria-label="发送给 Agent"
            title="Enter 发送，Shift+Enter 换行"
            value={draft}
            rows={3}
            maxLength={activeBaselineStep?.maxLength ?? MAX_AGENT_MESSAGE_CHARS}
            placeholder={
              activeBaselineStep
                ? `输入${activeBaselineStep.placeholder}`
                : busy
                  ? "可以先写下下一步"
                  : "描述你想推进的内容"
            }
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onComposerKeyDown}
            onPaste={onComposerPaste}
          />
          <div className="wc-agent-composer-footer">
            <div className="wc-agent-composer-meta">
              <div
                className={`wc-agent-model-field${modelStatus === "error" ? " wc-agent-model-error" : ""}`}
                role={modelStatus === "error" ? "status" : undefined}
              >
                <AgentModelSelect
                  ariaLabel="Agent 模型"
                  value={selectedModelId || ""}
                  models={models}
                  placeholder={
                    modelStatus === "loading"
                      ? "加载模型"
                      : modelStatus === "error"
                        ? "模型不可用"
                        : "选择模型"
                  }
                  onChange={setSelectedModelId}
                  disabled={busy || modelStatus !== "ready"}
                />
                {modelStatus === "error" ? (
                  <>
                    <span className="wc-visually-hidden">
                      {modelError || "Agent 模型列表没有加载完成"}
                    </span>
                    <button
                      type="button"
                      className="wc-agent-model-retry"
                      aria-label="重新加载 Agent 模型"
                      title={modelError || "重新加载模型列表"}
                      onClick={() => void loadModels(true)}
                    >
                      <RefreshCw aria-hidden="true" />
                    </button>
                  </>
                ) : null}
              </div>
              <CanvasSelect
                className="wc-agent-mode-select wc-agent-mode-select--footer"
                ariaLabel="创作协作模式"
                value={creativeGuidance.mode}
                options={CREATIVE_MODE_OPTIONS}
                onChange={updateCreativeMode}
                disabled={busy}
                variant="compact"
                menuMinWidth={180}
              />
              <AgentSkillsMenu disabled={busy} />
            </div>
            <div className="wc-agent-composer-row">
              <button
                type="button"
                className="wc-agent-attach-button"
                aria-label="添加参考图片或视频"
                title={
                  supportsMedia ? "添加参考图片或视频（也可以直接粘贴）" : "当前模型不支持图片输入"
                }
                disabled={busy || !supportsMedia}
                onClick={() => attachInputRef.current?.click()}
              >
                {attachmentBusy ? (
                  <LoaderCircle className="is-spinning" aria-hidden="true" />
                ) : (
                  <Paperclip aria-hidden="true" />
                )}
              </button>
              <span className="wc-agent-composer-hint" aria-hidden="true">
                Enter 发送 · Shift+Enter 换行
              </span>
              <button
                ref={settingsButtonRef}
                type="button"
                className={`wc-agent-settings-button${settingsOpen ? " is-active" : ""}`}
                aria-label="对话设置"
                title="对话设置：执行权限、思考强度"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen((value) => !value)}
              >
                <SlidersHorizontal aria-hidden="true" />
              </button>
              <button
                type="button"
                className="wc-agent-send"
                aria-label="发送给 Agent"
                title="发送"
                disabled={
                  (!draft.trim() && !attachments.length && !hasLinkedMedia) ||
                  busy ||
                  agentStatus === "loading" ||
                  !modelReady
                }
                onClick={() => void submit()}
              >
                {agentStatus === "sending" ? (
                  <LoaderCircle className="is-spinning" aria-hidden="true" />
                ) : (
                  <ArrowUp aria-hidden="true" />
                )}
              </button>
            </div>

            {settingsOpen ? (
              <div
                ref={settingsRef}
                className="wc-agent-settings"
                role="dialog"
                aria-label="对话设置"
              >
                <header className="wc-agent-settings-head">
                  <strong>对话设置</strong>
                  <button
                    type="button"
                    aria-label="关闭对话设置"
                    onClick={() => setSettingsOpen(false)}
                  >
                    <X aria-hidden="true" />
                  </button>
                </header>
                <div className="wc-agent-settings-field">
                  <span>执行权限</span>
                  <CanvasSelect
                    className="wc-agent-settings-select wc-agent-permission-select"
                    ariaLabel="执行权限"
                    value={executionPermission}
                    options={EXECUTION_PERMISSION_OPTIONS}
                    onChange={(next) => setExecutionPermission(next as AgentExecutionPermission)}
                    disabled={busy}
                    variant="compact"
                    menuMinWidth={220}
                  />
                </div>
                <div className="wc-agent-settings-field">
                  <span>思考强度</span>
                  <CanvasSelect
                    className="wc-agent-settings-select wc-agent-thinking-select"
                    ariaLabel="思考强度"
                    value={reasoningEffort ?? thinkingDefault}
                    options={
                      thinkingOptions.length
                        ? thinkingOptions
                        : [{ value: "", label: "思考 · 默认", title: "该模型未声明思考强度" }]
                    }
                    onChange={(next) => setReasoningEffort(next)}
                    disabled={busy || modelStatus !== "ready" || thinkingLevels.length < 2}
                    variant="compact"
                    menuMinWidth={180}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {readerMessage
        ? createPortal(
            <div
              className="wc-agent-reader-scrim"
              role="presentation"
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) setReaderMessage(null);
              }}
            >
              <section
                className="wc-agent-reader"
                role="dialog"
                aria-modal="true"
                aria-label="消息全文"
              >
                <header>
                  <strong>
                    {readerMessage.role === "assistant" ? "Agent 回复" : "我的提示词"}
                  </strong>
                  <span>{readerDraft.length} 字</span>
                  <button
                    type="button"
                    aria-label="关闭"
                    title="关闭"
                    onClick={() => setReaderMessage(null)}
                  >
                    <X aria-hidden="true" />
                  </button>
                </header>
                <textarea
                  aria-label="消息全文"
                  value={readerDraft}
                  onChange={(event) => setReaderDraft(event.target.value)}
                  spellCheck={false}
                />
                <footer>
                  <button type="button" onClick={() => void copyMessage(readerDraft)}>
                    <Copy aria-hidden="true" />
                    复制
                  </button>
                  <button
                    type="button"
                    className="is-primary"
                    onClick={() => createTextNodeFromMessage(readerDraft)}
                  >
                    <FilePlus2 aria-hidden="true" />
                    创建文本节点
                  </button>
                  <button type="button" onClick={() => setReaderMessage(null)}>
                    关闭
                  </button>
                </footer>
              </section>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
});

const AGENT_STARTERS = [
  {
    label: "梳理当前画布",
    hint: "看结构断在哪，先补哪一步",
    prompt: "帮我梳理当前画布的结构，指出最需要补强的一步。",
    icon: Network,
  },
  {
    label: "补一个分镜",
    hint: "按前后节奏接一个能用的镜头",
    prompt: "基于现有节点，帮我补一个能衔接前后节奏的分镜节点。",
    icon: Clapperboard,
  },
  {
    label: "优化提示词",
    hint: "把最影响成片质量的那句改写",
    prompt: "帮我优化画布里最影响成片质量的提示词。",
    icon: Wand2,
  },
] as const;

function AgentThreadMenu({
  authenticated,
  projectName,
  conversations,
  activeConversationId,
  disabled,
  creating,
  busy,
  onSelect,
  onCreate,
}: {
  authenticated: boolean;
  projectName: string;
  conversations: AgentConversation[];
  activeConversationId: string | null;
  disabled: boolean;
  creating: boolean;
  busy: boolean;
  onSelect: (conversationId: string) => void;
  onCreate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const active =
    conversations.find((conversation) => conversation.id === activeConversationId) ?? null;

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const keyboard = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 只收起对话记录，不要冒泡去触发抽屉自身的关闭快捷键。
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", keyboard);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  if (!authenticated) {
    return (
      <span className="wc-agent-project-name" title={projectName}>
        {projectName}
      </span>
    );
  }

  return (
    <div className="wc-agent-thread" ref={rootRef} data-value={activeConversationId ?? ""}>
      <button
        type="button"
        className="wc-agent-thread-trigger"
        aria-label="Agent 对话"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <History aria-hidden="true" />
        <span className="wc-agent-thread-title">{active?.title ?? "新对话"}</span>
        <ChevronDown aria-hidden="true" className="wc-agent-thread-caret" />
      </button>
      {open ? (
        <div className="wc-agent-thread-menu" role="menu" aria-label="对话记录">
          <button
            type="button"
            role="menuitem"
            className="wc-agent-thread-new"
            onClick={() => {
              setOpen(false);
              onCreate();
            }}
            disabled={creating || busy}
          >
            <Plus aria-hidden="true" />
            <span>新建对话</span>
          </button>
          <div className="wc-agent-thread-divider" aria-hidden="true" />
          <div className="wc-agent-thread-list">
            {conversations.length ? (
              conversations.map((conversation) => {
                const current = conversation.id === activeConversationId;
                return (
                  <button
                    key={conversation.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={current}
                    className={`wc-agent-thread-item${current ? " is-active" : ""}`}
                    onClick={() => {
                      setOpen(false);
                      if (!current) onSelect(conversation.id);
                    }}
                  >
                    <span className="wc-agent-thread-item-copy">
                      <strong>{conversation.title}</strong>
                      <small>{formatThreadTime(conversation.updatedAt)}</small>
                    </span>
                    {current ? <Check aria-hidden="true" /> : null}
                  </button>
                );
              })
            ) : (
              <div className="wc-agent-thread-empty">还没有历史对话</div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AgentEmptyState({
  disabled,
  onUseStarter,
}: {
  disabled: boolean;
  onUseStarter: (value: string) => void;
}) {
  return (
    <div className="wc-agent-empty">
      <span className="wc-agent-empty-mark" aria-hidden="true">
        <Sparkles />
      </span>
      <strong>说说这一步想做什么</strong>
      <small>Agent 能看到当前画布的节点和连线，可以直接增删节点、接好上下游。</small>
      <div className="wc-agent-starters">
        {AGENT_STARTERS.map((starter) => {
          const Icon = starter.icon;
          return (
            <button
              key={starter.label}
              type="button"
              disabled={disabled}
              onClick={() => onUseStarter(starter.prompt)}
            >
              <span className="wc-agent-starter-icon" aria-hidden="true">
                <Icon />
              </span>
              <span className="wc-agent-starter-copy">
                <strong>{starter.label}</strong>
                <small>{starter.hint}</small>
              </span>
              <ArrowUpRight aria-hidden="true" className="wc-agent-starter-go" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

const threadTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatThreadTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const elapsed = Date.now() - date.getTime();
  if (elapsed < 60_000) return "刚刚";
  if (elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)} 分钟前`;
  if (elapsed < 24 * 60 * 60_000) return `${Math.floor(elapsed / (60 * 60_000))} 小时前`;
  if (elapsed < 7 * 24 * 60 * 60_000) return `${Math.floor(elapsed / (24 * 60 * 60_000))} 天前`;
  return threadTimeFormatter.format(date);
}

const AgentMessageItem = memo(function AgentMessageItem({
  message,
  onOpen,
  onCopy,
  onCreate,
}: {
  message: AgentMessageData;
  onOpen: (message: AgentMessageData) => void;
  onCopy: (content: string) => void;
  onCreate: (content: string) => void;
}) {
  const time = formatMessageTime(message.createdAt);
  const sender = message.role === "assistant" ? "Agent" : "你";
  const paragraphs = message.content.split(/\n\s*\n/);

  return (
    <article
      className={`wc-agent-message wc-agent-message--${message.role}`}
      aria-label={`${sender}的消息`}
      onDoubleClick={() => onOpen(message)}
      title="双击放大阅读 / 编辑 / 建为文本节点"
    >
      {message.role === "assistant" ? (
        <span className="wc-agent-message-icon" aria-hidden="true">
          <Sparkles />
        </span>
      ) : null}
      <div className="wc-agent-message-body">
        {message.attachments.length ? (
          <div className="wc-agent-message-attachments" aria-label="本条消息的参考素材">
            {message.attachments.map((attachment) => (
              <span
                key={attachment.id}
                className="wc-agent-message-attachment"
                title={`${attachment.name}${attachment.kind === "video" ? "（视频首帧）" : ""}`}
              >
                {attachment.previewUrl ? (
                  <img src={attachment.previewUrl} alt="" draggable={false} />
                ) : (
                  <ImagePlus aria-hidden="true" />
                )}
                <small>{attachment.kind === "video" ? "视频首帧" : "图片"}</small>
              </span>
            ))}
          </div>
        ) : null}
        <div className="wc-agent-message-content">
          {message.role === "assistant" ? (
            <AgentMessageContent content={message.content} />
          ) : (
            paragraphs.map((paragraph, index) => <p key={`${message.id}-${index}`}>{paragraph}</p>)
          )}
        </div>
        <span className="wc-agent-message-foot">
          {time ? <time dateTime={message.createdAt}>{time}</time> : null}
          <button
            type="button"
            className="wc-agent-message-tool"
            aria-label={`复制这条${sender}消息`}
            title="复制"
            onClick={() => onCopy(message.content)}
          >
            <Copy aria-hidden="true" />
          </button>
          <button
            type="button"
            className="wc-agent-message-tool"
            aria-label={`创建节点（这条${sender}消息）`}
            title="创建节点"
            onClick={() => onCreate(message.content)}
          >
            <FilePlus2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className="wc-agent-message-tool"
            aria-label={`放大阅读这条${sender}消息`}
            title="放大阅读 / 建为文本节点"
            onClick={() => onOpen(message)}
          >
            <Maximize2 aria-hidden="true" />
          </button>
        </span>
      </div>
    </article>
  );
});

/**
 * 助手消息的轻排版：列表、加粗、行内代码、小标题各归其位。用户消息保持
 * 纯文本——自己输入的内容不做二次解释。
 */
function AgentMessageContent({ content }: { content: string }) {
  const blocks = useMemo(() => formatAgentMessage(content), [content]);
  return (
    <>
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          return (
            <h4 key={`h-${index}`} className="wc-agent-message-heading">
              {renderAgentInline(block.text)}
            </h4>
          );
        }
        if (block.type === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          return (
            <ListTag key={`l-${index}`} className="wc-agent-message-list">
              {block.items.map((item, itemIndex) => (
                <li key={`${index}-${itemIndex}`}>{renderAgentInline(item)}</li>
              ))}
            </ListTag>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote key={`q-${index}`} className="wc-agent-message-quote">
              {renderAgentInline(block.text)}
            </blockquote>
          );
        }
        if (block.type === "code") {
          return (
            <pre key={`c-${index}`} className="wc-agent-message-code">
              <code>{block.text}</code>
            </pre>
          );
        }
        return <p key={`p-${index}`}>{renderAgentInline(block.text)}</p>;
      })}
    </>
  );
}

const AGENT_INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;

function renderAgentInline(text: string) {
  return text.split(AGENT_INLINE_PATTERN).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={index} className="wc-agent-message-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function AgentProposalCard({
  run,
  pending,
  onConfirm,
  onModify,
  onDismiss,
}: {
  run: AgentRun;
  pending: "confirm" | "dismiss" | "modify" | null;
  onConfirm: () => void;
  onModify: () => void;
  onDismiss: () => void;
}) {
  if (!run.proposal) return null;
  if (run.proposalStatus === "confirmed") {
    return (
      <div className="wc-agent-proposal-state" role="status">
        <LoaderCircle className="is-spinning" aria-hidden="true" />
        <span>
          <strong>提案已确认</strong>
          <small>正在核对画布并应用操作</small>
        </span>
      </div>
    );
  }
  if (run.proposalStatus === "dismissed") {
    return (
      <div className="wc-agent-proposal-state is-dismissed" role="status">
        <CircleStop aria-hidden="true" />
        <span>
          <strong>提案已取消</strong>
          <small>画布没有发生修改</small>
        </span>
      </div>
    );
  }
  return (
    <section className="wc-agent-proposal" aria-label="待确认的 Agent 提案">
      <header>
        <span>
          <Sparkles aria-hidden="true" />
        </span>
        <div>
          <small>{run.actions.length} 项画布操作</small>
          <strong>{run.proposal.title}</strong>
        </div>
      </header>
      <p>{run.proposal.reason}</p>
      <ul>
        {run.proposal.successCriteria.map((criterion) => (
          <li key={criterion}>{criterion}</li>
        ))}
      </ul>
      <footer>
        <button
          type="button"
          className="is-primary"
          onClick={onConfirm}
          disabled={pending !== null}
        >
          {pending === "confirm" ? (
            <LoaderCircle className="is-spinning" aria-hidden="true" />
          ) : (
            <Check aria-hidden="true" />
          )}
          确认
        </button>
        <button type="button" onClick={onModify} disabled={pending !== null}>
          {pending === "modify" ? (
            <LoaderCircle className="is-spinning" aria-hidden="true" />
          ) : (
            <Pencil aria-hidden="true" />
          )}
          修改
        </button>
        <button type="button" onClick={onDismiss} disabled={pending !== null}>
          {pending === "dismiss" ? (
            <LoaderCircle className="is-spinning" aria-hidden="true" />
          ) : (
            <X aria-hidden="true" />
          )}
          取消
        </button>
      </footer>
    </section>
  );
}

function AgentReceiptCard({ run }: { run: AgentRun }) {
  const receipt = run.receipt;
  if (!receipt) return null;
  const label =
    receipt.status === "applied"
      ? `已应用 ${receipt.appliedActions} 项操作`
      : receipt.status === "partial"
        ? `已应用 ${receipt.appliedActions} 项，跳过 ${receipt.skippedActions.length} 项`
        : "操作未执行";
  return (
    <div className="wc-agent-receipt" data-status={receipt.status} role="status">
      {receipt.status === "applied" ? (
        <Check aria-hidden="true" />
      ) : (
        <CircleAlert aria-hidden="true" />
      )}
      <span>
        <strong>{label}</strong>
        {receipt.reason ? <small>{receipt.reason}</small> : null}
      </span>
    </div>
  );
}

function AgentBaselineQuestion({
  step,
  stepIndex,
  compact,
  disabled,
  onSelect,
}: {
  step: (typeof BASELINE_STEPS)[number];
  stepIndex: number;
  compact: boolean;
  disabled: boolean;
  onSelect: (value: string) => void;
}) {
  return (
    <section
      className="wc-agent-baseline-question"
      aria-label={`专业辅助问题 ${stepIndex + 1} / ${BASELINE_STEPS.length}`}
    >
      <div className="wc-agent-baseline-progress">
        <span>
          {step.label} · {stepIndex + 1}/{BASELINE_STEPS.length}
        </span>
        <div aria-hidden="true">
          {BASELINE_STEPS.map((item, index) => (
            <i
              key={item.field}
              data-active={index === stepIndex ? "true" : undefined}
              data-complete={index < stepIndex ? "true" : undefined}
            />
          ))}
        </div>
      </div>
      {!compact ? <strong>{step.prompt}</strong> : null}
      <div className="wc-agent-baseline-options" role="group" aria-label={`${step.label}预设`}>
        {BASELINE_PRESETS[step.field].map((preset) => (
          <button key={preset} type="button" disabled={disabled} onClick={() => onSelect(preset)}>
            {preset}
          </button>
        ))}
      </div>
      <small>也可以在下方直接输入{step.placeholder}</small>
    </section>
  );
}

function AgentAuthGate({
  status,
  error,
  onLogin,
  onRetry,
}: {
  status: ReturnType<typeof useIdentityStore.getState>["status"];
  error: string | null;
  onLogin: () => void;
  onRetry: () => void;
}) {
  if (status === "loading" || status === "idle") {
    return (
      <div className="wc-agent-auth-gate" role="status">
        <LoaderCircle className="is-spinning" aria-hidden="true" />
        <strong>正在确认账号</strong>
      </div>
    );
  }

  if (status === "unavailable") {
    return (
      <div className="wc-agent-auth-gate is-error" role="status">
        <CircleAlert aria-hidden="true" />
        <strong>账号服务暂不可用</strong>
        {error ? <span>{error}</span> : null}
        <button type="button" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          重新连接
        </button>
      </div>
    );
  }

  return (
    <div className="wc-agent-auth-gate">
      <LogIn aria-hidden="true" />
      <strong>登录后继续对话</strong>
      <span>当前画布会保留在原位</span>
      <button type="button" onClick={onLogin}>
        <LogIn aria-hidden="true" />
        登录账号
      </button>
    </div>
  );
}

function AgentLoading() {
  return (
    <div className="wc-agent-loading" role="status">
      <span>
        <LoaderCircle className="is-spinning" aria-hidden="true" />
        正在接入画布
      </span>
      <i />
      <i />
      <i />
    </div>
  );
}

function clipboardFiles(data: DataTransfer | null) {
  if (!data) return [];
  const files = Array.from(data.files);
  if (files.length) return files;
  return Array.from(data.items).flatMap((item) =>
    item.kind === "file" ? (item.getAsFile() ?? []) : [],
  );
}

function linkedNodeLabel(
  nodeId: string,
  kind: keyof typeof canvasNodeLabels | string,
  mediaName?: string,
) {
  const label =
    kind in canvasNodeLabels
      ? canvasNodeLabels[kind as keyof typeof canvasNodeLabels]
      : `节点 ${nodeId.slice(0, 6)}`;
  return mediaName ? `${label} · ${mediaName}` : label;
}

function formatMessageTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : messageTimeFormatter.format(date);
}

function getPanelStatus({
  identityStatus,
  agentStatus,
  running,
  cancelPending,
}: {
  identityStatus: ReturnType<typeof useIdentityStore.getState>["status"];
  agentStatus: ReturnType<typeof useAgentStore.getState>["status"];
  running: boolean;
  cancelPending: boolean;
}) {
  if (identityStatus === "loading" || identityStatus === "idle")
    return { tone: "loading", label: "确认账号" } as const;
  if (identityStatus === "anonymous") return { tone: "locked", label: "需要登录" } as const;
  if (identityStatus === "unavailable") return { tone: "error", label: "账号离线" } as const;
  if (cancelPending) return { tone: "loading", label: "正在停止" } as const;
  if (running || agentStatus === "sending") return { tone: "working", label: "思考中" } as const;
  if (agentStatus === "loading") return { tone: "loading", label: "连接中" } as const;
  if (agentStatus === "error") return { tone: "error", label: "需要处理" } as const;
  return { tone: "ready", label: "就绪" } as const;
}
