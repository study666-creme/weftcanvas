import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { PointerFeedback } from "./components/pointer-feedback";
import { AppCursor } from "./components/app-cursor";
import { GlobalConfirmDialog } from "./components/global-confirm-dialog";
import { GlobalTooltip } from "./components/global-tooltip";
import { SiteAnnouncements } from "./components/site-announcements";
import type { DirectModality } from "./components/direct-generation-studio";
import { ToastViewport } from "./components/toast-viewport";
import { useCollaborationDialogStore } from "./state/collaboration-dialog-store";
import { useCloudResourceStore } from "./state/cloud-resource-store";
import { useIdentityStore } from "./state/identity-store";
import { useOnboardingStore } from "./state/onboarding-store";
import { firstStepIndexForRoute, ONBOARDING_STEPS } from "./lib/onboarding";
import { useUiPreferencesStore } from "./state/ui-preferences-store";
import { useThemeCommandStore } from "./state/theme-command-store";
import { readPersistedWalletOrder } from "./lib/wallet-order-storage";
import {
  autoThemeNow,
  initialTheme,
  msUntilNextThemeFlip,
  persistTheme,
  persistThemeMode,
  readThemeMode,
  type ThemeMode,
} from "./lib/theme-schedule";

export type { ThemeMode } from "./lib/theme-schedule";
type EntryState = "idle" | "inside";
type AppRoute =
  { view: "home" } | { view: "canvas" } | { view: "generate"; modality: DirectModality };

/** 首屏那一段的第一步：重看教程就是从这里起步，见下面的回首屏 effect。 */
const FIRST_HOME_STEP = firstStepIndexForRoute("home");

const AccountDataController = lazy(async () => ({
  default: (await import("./components/account-data-controller")).AccountDataController,
}));
const AccountDialog = lazy(async () => ({
  default: (await import("./components/account-dialog")).AccountDialog,
}));
const AuthScreen = lazy(async () => ({
  default: (await import("./components/auth-screen")).AuthScreen,
}));
const CanvasRoute = lazy(async () => ({
  default: (await import("./components/canvas-route")).CanvasRoute,
}));
const CollaborationDialog = lazy(async () => ({
  default: (await import("./components/collaboration-dialog")).CollaborationDialog,
}));
const CloudResourceDialog = lazy(async () => ({
  default: (await import("./components/cloud-resource-dialog")).CloudResourceDialog,
}));
const CustomApiDialogHost = lazy(async () => ({
  default: (await import("./components/custom-api-dialog-host")).CustomApiDialogHost,
}));
const DirectGenerationPage = lazy(async () => ({
  default: (await import("./components/direct-generation-page")).DirectGenerationPage,
}));
const CanvasEntryLoaderLazy = lazy(async () => ({
  default: (await import("./components/canvas-entry-loader")).CanvasEntryLoader,
}));
// 首页整页懒加载：index.html 的启动屏先亮，首页模块与首屏渲染并行下载，
// 避免整包 entry 被首页的模型选择/参数控件依赖图拖大。
// 默认首页是工作台式主页（侧栏 + 项目 / 创作历史 / 资产 / 灵感广场）；原营销落地页
// 保留在 `/?view=landing`，供推广预览使用。
const HomeDashboardLazy = lazy(async () => ({
  default: (await import("./components/home/home-dashboard")).HomeDashboard,
}));
const EntryGateLazy = lazy(async () => ({
  default: (await import("./components/entry-gate")).EntryGate,
}));
// 新手教程：跨「首屏 → 画布」的浮层，只在真正运行时才加载它的分包。
const OnboardingTourLazy = lazy(async () => ({
  default: (await import("./components/onboarding-tour")).OnboardingTour,
}));

function SuspenseCanvasLoader() {
  return (
    <Suspense fallback={null}>
      <CanvasEntryLoaderLazy />
    </Suspense>
  );
}

function routeFromPath(pathname = window.location.pathname): AppRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { view: "home" };
  if (path === "/generate/image") return { view: "generate", modality: "image" };
  if (path === "/generate/video") return { view: "generate", modality: "video" };
  if (path === "/generate/audio") return { view: "generate", modality: "audio" };
  return { view: "canvas" };
}

export function App() {
  const [route, setRoute] = useState<AppRoute>(routeFromPath);
  const [theme, setTheme] = useState<ThemeMode>(initialTheme);
  const [entryState, setEntryState] = useState<EntryState>(() =>
    routeFromPath().view === "home" ? "idle" : "inside",
  );
  const [canvasBootVisible, setCanvasBootVisible] = useState(
    () => routeFromPath().view === "canvas",
  );
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const hydrateIdentity = useIdentityStore((state) => state.hydrate);
  const identityStatus = useIdentityStore((state) => state.status);
  const identitySession = useIdentityStore((state) => state.session);
  const identityUserId = identitySession?.user.id ?? null;
  const accountDialogOpen = useIdentityStore((state) => state.dialogOpen);
  const collaborationDialogOpen = useCollaborationDialogStore((state) => state.open);
  const cloudResourceDialogOpen = useCloudResourceStore((state) => state.open);
  const [accountDialogLoaded, setAccountDialogLoaded] = useState(
    () => accountDialogOpen || readPersistedWalletOrder() !== null,
  );
  const colorScheme = useUiPreferencesStore((state) => state.colorScheme);
  const canvasVisualStyle = useUiPreferencesStore((state) => state.canvasVisualStyle);
  const chromeVisualStyle = useUiPreferencesStore((state) => state.chromeVisualStyle);
  const generationEffectStyle = useUiPreferencesStore((state) => state.generationEffectStyle);
  const cursorStyle = useUiPreferencesStore((state) => state.cursorStyle);
  const edgePathStyle = useUiPreferencesStore((state) => state.edgePathStyle);
  const edgeFlowStyle = useUiPreferencesStore((state) => state.edgeFlowStyle);
  const onboardingStatus = useOnboardingStore((state) => state.status);
  /** 教程只认三个界面：入口首屏 / 生成工作台 / 画布；/generate/* 都算工作台。 */
  const tourRoute: "home" | "workbench" | "canvas" =
    route.view === "canvas" ? "canvas" : route.view === "generate" ? "workbench" : "home";
  const onboardingEntryReplay = useOnboardingStore((state) => state.entryReplay);
  const onboardingStepIndex = useOnboardingStore((state) => state.stepIndex);
  const routeRef = useRef(route);
  routeRef.current = route;

  useLayoutEffect(() => {
    // 配色方案独立于节点/界面样式：它只换令牌取值，不换几何与间距。
    document.documentElement.dataset.colorScheme = colorScheme;
    document.documentElement.dataset.nodeStyle = canvasVisualStyle;
    // Compatibility marker for older extensions and browser checks. Styling
    // reads only data-node-style / data-chrome-style.
    document.documentElement.dataset.canvasStyle = canvasVisualStyle;
    document.documentElement.dataset.chromeStyle = chromeVisualStyle;
    document.documentElement.dataset.generationEffect = generationEffectStyle;
    document.documentElement.dataset.cursorStyle = cursorStyle;
    document.documentElement.dataset.edgePathStyle = edgePathStyle;
    document.documentElement.dataset.edgeFlowStyle = edgeFlowStyle;
  }, [
    canvasVisualStyle,
    chromeVisualStyle,
    colorScheme,
    cursorStyle,
    edgeFlowStyle,
    edgePathStyle,
    generationEffectStyle,
  ]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    persistTheme(theme);
  }, [theme]);

  // 主题切换统一入口：整页换色走 View Transition 交叉淡化，避免生硬闪眼。
  // flushSync 让 React 提交（.wc-app 的 data-theme 等）发生在过渡回调内，
  // 新快照拿到的才是换色后的 DOM；不支持或用户要求减少动效时直接切换。
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const applyTheme = useCallback((next: ThemeMode) => {
    persistTheme(next);
    const commit = () => {
      document.documentElement.dataset.theme = next;
      flushSync(() => setTheme(next));
    };
    const doc = document as Document & { startViewTransition?: (callback: () => void) => unknown };
    if (
      doc.startViewTransition &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      doc.startViewTransition(commit);
    } else {
      commit();
    }
  }, []);

  useEffect(() => {
    void hydrateIdentity();
  }, [hydrateIdentity]);

  // 自动日夜：auto 模式按日程（08:00 白天 / 19:00 黑夜）跟随；manual 模式
  // 完全粘住——用户显式选择的主题不被任何轮询/唤醒覆盖（修复：此前
  // visibilitychange 会在翻段前就把手选值强制打回日程值并重置为 auto，
  // 首屏选了浅色一进工作台又变黑夜）。定时器仅用于 auto 模式的翻段校正。
  useEffect(() => {
    let timer = 0;
    const sync = () => {
      if (readThemeMode() === "auto") {
        const scheduled = autoThemeNow();
        if (scheduled !== themeRef.current) applyTheme(scheduled);
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(sync, msUntilNextThemeFlip());
    };
    timer = window.setTimeout(sync, msUntilNextThemeFlip());
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [applyTheme]);

  // 手动切换写入偏好并标记为手动模式： sticky，直到用户再次切换。
  // auto（默认，从未手选过）继续按日程自动日夜。
  const toggleTheme = () => {
    const next = theme === "light" ? "dark" : "light";
    persistThemeMode("manual");
    applyTheme(next);
  };

  // Agent 的 ui_set_theme 通过命令桥请求切主题：App 是主题落地的唯一 owner，
  // 这里订阅意图并复用手动的 applyTheme（保留 View Transition 与持久化）。
  const themeCommand = useThemeCommandStore((state) => state.command);
  useEffect(() => {
    if (!themeCommand) return;
    if (themeCommand.action === "auto") {
      persistThemeMode("auto");
      applyTheme(autoThemeNow());
      return;
    }
    persistThemeMode("manual");
    applyTheme(
      themeCommand.action === "toggle"
        ? themeRef.current === "light"
          ? "dark"
          : "light"
        : themeCommand.action,
    );
  }, [themeCommand, applyTheme]);

  useEffect(() => {
    if (accountDialogOpen) setAccountDialogLoaded(true);
  }, [accountDialogOpen]);

  // 动效档位由 index.html 的引导脚本在首帧前打标（data-wc-motion）。2026-11-03
  // 起「全设备无条件 lite」回调为按设备能力降级：正常设备 full（电影引擎、
  // 星空/光晕、毛玻璃全开），仅低核数/低内存/省流或系统减少动效时 lite。
  // 运行时帧率采样不再引入——弱机在引导脚本同步 sniff，不为强机付出卡顿。

  useEffect(() => {
    const syncPath = () => {
      const nextRoute = routeFromPath();
      const previousRoute = routeRef.current;
      routeRef.current = nextRoute;
      setRoute(nextRoute);
      setEntryState(nextRoute.view === "home" ? "idle" : "inside");
      setCanvasBootVisible(nextRoute.view === "canvas");
      if (previousRoute.view === "generate") setWorkspaceReady(false);
    };
    window.addEventListener("popstate", syncPath);
    return () => window.removeEventListener("popstate", syncPath);
  }, []);

  const handleCanvasReady = useCallback(() => {
    setWorkspaceReady(true);
  }, []);

  const finishCanvasBoot = useCallback(() => {
    setCanvasBootVisible(false);
  }, []);

  // 画布不再要求先登录：匿名访客走本地项目 + BYOK 直连（lib/canvas-api-access.ts
  // 的 local 分支），云端资产、云项目、钱包等能力各自在用到时再打开账号层。
  const enterCanvas = () => {
    if (routeRef.current.view === "canvas") return;
    // 入口首屏与生成工作台的「打开画布」都走这一条：SPA 切路由，不做整页刷新
    // ——新手教程正跨着这几个界面走，刷新会把它的内存状态清掉。
    window.history.replaceState(null, "", "/canvas");
    setWorkspaceReady(false);
    setRoute({ view: "canvas" });
    setEntryState("inside");
    setCanvasBootVisible(true);
  };

  const search = new URLSearchParams(window.location.search);
  const loginRoute = route.view === "home" && search.get("view") === "login";
  const enterCanvasRef = useRef(enterCanvas);
  enterCanvasRef.current = enterCanvas;

  // The dashboard offers the tour on demand. Keep the workbench walkthrough
  // for direct visits, without covering a prompt coming from a template.
  useEffect(() => {
    if (route.view !== "generate") return;
    const query = new URLSearchParams(window.location.search);
    if (!query.has("prompt") && !query.has("autosubmit")) {
      useOnboardingStore.getState().start("workbench");
    }
  }, [route.view]);

  // 重看教程从首屏起步：人在画布上按了「重看新手教程」，先把人送回**首屏**
  // （用户：「画布引导先要引导用户去首屏，然后从里面再去画布」），首屏一步 +
  // 工作台两步走完，由「打开画布」再把人带回来。
  //
  // 只在教程还停在首屏第一步时回送：开始走首屏之后就不再拉人，否则用户刚点
  // 「进入画布」就被弹回入口页，两个方向当场打架。自动开跑（首访）也不走这条，
  // 登录后直接进画布的访客照样从画布步骤接上。
  useEffect(() => {
    if (!onboardingEntryReplay || onboardingStatus !== "running") return;
    if (route.view === "home") return;
    const step = ONBOARDING_STEPS[onboardingStepIndex];
    if (!step || onboardingStepIndex !== FIRST_HOME_STEP) return;
    if (route.view === "generate") return;
    window.history.replaceState(null, "", "/");
    setRoute({ view: "home" });
    setEntryState("idle");
    setCanvasBootVisible(false);
  }, [onboardingEntryReplay, onboardingStatus, onboardingStepIndex, route.view]);

  // The product tour is public; sign-in is a separate, deliberate action.
  const forceLanding = new URLSearchParams(window.location.search).get("view") === "landing";

  // Browse the gallery and work locally while identity is restored. Only the
  // dedicated login URL waits for authentication before rendering its form.
  const enterAsGuest = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("view");
    window.history.replaceState(null, "", url);
    setRoute({ view: "home" });
  };
  const showLoginFirst =
    loginRoute && (identityStatus === "anonymous" || identityStatus === "unavailable");
  const homeAuthLoading = loginRoute && (identityStatus === "idle" || identityStatus === "loading");

  // 登录成功 → 自动进入画布，但仅限"刚从登录页走过来"的这一次；
  // 已登录用户访问 / 停在首页（项目库侧栏的「首页」链接因此能真正回首页，
  // 否则会被这里立刻弹回画布，永远回不了家）。?view=landing 预览同理不跳。
  const loginFirstShownRef = useRef(false);
  useLayoutEffect(() => {
    if (showLoginFirst) {
      loginFirstShownRef.current = true;
      return;
    }
    if (identityStatus !== "authenticated") {
      loginFirstShownRef.current = false;
      return;
    }
    if (!loginFirstShownRef.current) return;
    loginFirstShownRef.current = false;
    enterCanvasRef.current();
  }, [identityStatus, showLoginFirst]);

  // /generate/* 工作台对游客开放（与画布一致）：目录缺失时由演示目录兜底，
  // 未配置 API / 未登录时提交会被 studio 诚实拦截并指向设置，不再弹回登录。

  // 未认证直达 /canvas 不再弹回首页：画布对匿名访客开放（本地项目 + BYOK）。

  const returnHome = useCallback(() => {
    window.history.pushState(null, "", "/");
    setWorkspaceReady(false);
    setCanvasBootVisible(false);
    setEntryState("idle");
    setRoute({ view: "home" });
  }, []);

  const changeDirectModality = (modality: DirectModality, search = "") => {
    const path = `/generate/${modality}`;
    if (window.location.pathname !== path || (search && window.location.search !== search)) {
      if (routeRef.current.view === "home") {
        window.history.pushState(null, "", path + search);
        window.scrollTo({ top: 0, behavior: "instant" });
      } else {
        window.history.replaceState(null, "", path + search);
      }
    }
    setRoute({ view: "generate", modality });
  };

  // 教程第一步「去简易工作台」的主按钮：SPA 切到 /generate（默认落在图片生成，
  // 和顶部第一个导航入口一致），教程的步骤进度接着在工作台上走。
  const openWorkbenchFromTour = () => {
    if (routeRef.current.view !== "home") return;
    changeDirectModality("image");
  };

  if (route.view === "generate") {
    return (
      <div
        className="wc-app wc-app--direct-generation"
        data-theme={theme}
        data-canvas-style={canvasVisualStyle}
        data-node-style={canvasVisualStyle}
        data-chrome-style={chromeVisualStyle}
        data-generation-effect={generationEffectStyle}
        data-edge-path-style={edgePathStyle}
        data-edge-flow-style={edgeFlowStyle}
      >
        <PointerFeedback />
        {/* 自绘光标全局挂载：直出工作台与首页/画布共用一个实例。 */}
        <AppCursor key="studio-cursor" />
        <Suspense fallback={null}>
          <AccountDataController />
        </Suspense>
        <Suspense fallback={<RouteLoadingState label="正在打开生成工作区" />}>
          <DirectGenerationPage
            modality={route.modality}
            onModalityChange={changeDirectModality}
            theme={theme}
            onToggleTheme={toggleTheme}
            onEnterCanvas={enterCanvas}
            onReturnHome={returnHome}
          />
        </Suspense>
        {accountDialogOpen && !identitySession ? (
          <Suspense fallback={null}>
            <AuthScreen theme={theme} onToggleTheme={toggleTheme} />
          </Suspense>
        ) : accountDialogLoaded || accountDialogOpen ? (
          <Suspense fallback={<DialogLoadingState />}>
            <AccountDialog />
          </Suspense>
        ) : null}
        <Suspense fallback={null}>
          <CustomApiDialogHost />
        </Suspense>
        <GlobalConfirmDialog />
        <GlobalTooltip />
        <SiteAnnouncements />
        <ToastViewport />
        {/* 教程的工作台两步（认识 01/STILL → 点右上角「打开画布」）就长在工作台上，
            所以这一支也要挂教程浮层，否则直接从 /generate/* 进来的访客看不到它。 */}
        {onboardingStatus === "running" ? (
          <Suspense fallback={null}>
            <OnboardingTourLazy
              route={tourRoute}
              canvasBusy={false}
              onEnterCanvas={enterCanvas}
              onOpenWorkbench={openWorkbenchFromTour}
            />
          </Suspense>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={`wc-app wc-app--entry-${entryState} ${canvasBootVisible ? "wc-app--canvas-loading" : ""}`}
      data-theme={theme}
      data-canvas-style={canvasVisualStyle}
      data-node-style={canvasVisualStyle}
      data-chrome-style={chromeVisualStyle}
      data-generation-effect={generationEffectStyle}
      data-edge-path-style={edgePathStyle}
      data-edge-flow-style={edgeFlowStyle}
    >
      {route.view === "canvas" ? (
        <Suspense fallback={<SuspenseCanvasLoader />}>
          <CanvasRoute
            theme={theme}
            identityStatus={identityStatus}
            identityUserId={identityUserId}
            booting={canvasBootVisible}
            workspaceReady={workspaceReady}
            onToggleTheme={toggleTheme}
            onWorkspaceReady={handleCanvasReady}
            onReturnHome={returnHome}
            onBootFinished={finishCanvasBoot}
          />
        </Suspense>
      ) : null}
      {route.view === "home" ? <PointerFeedback /> : null}
      {/* 自绘光标全局挂载（首页/登录/画布共用，切路由不重挂）。旧注释里
          「首屏不挂、防主线程发黏」针对的是早期 DOM 逐帧跟随实现；现为
          rAF 合帧 + transform-only + 零尺寸锚点（app-cursor.css 有合成层
          断言守着），首屏成本可忽略。 */}
      <AppCursor key="studio-cursor" />
      {route.view === "canvas" || accountDialogOpen ? (
        <Suspense fallback={null}>
          <AccountDataController />
        </Suspense>
      ) : null}
      {route.view === "home" && entryState !== "inside" ? (
        showLoginFirst ? (
          <Suspense fallback={<RouteLoadingState label="正在打开登录页" />}>
            <AuthScreen
              theme={theme}
              onToggleTheme={toggleTheme}
              mandatory
              onStart={enterCanvas}
              onGuest={enterAsGuest}
            />
          </Suspense>
        ) : homeAuthLoading ? (
          <RouteLoadingState label="正在校验登录状态" />
        ) : (
          <Suspense fallback={<RouteLoadingState label="正在打开主页" />}>
            {forceLanding ? (
              <EntryGateLazy
                onEnter={enterCanvas}
                onOpenWorkbench={changeDirectModality}
                theme={theme}
                onToggleTheme={toggleTheme}
              />
            ) : (
              <HomeDashboardLazy
                onEnter={enterCanvas}
                onOpenWorkbench={changeDirectModality}
                theme={theme}
                onToggleTheme={toggleTheme}
              />
            )}
          </Suspense>
        )
      ) : null}
      {accountDialogOpen && !identitySession && !showLoginFirst ? (
        <Suspense fallback={null}>
          <AuthScreen theme={theme} onToggleTheme={toggleTheme} />
        </Suspense>
      ) : accountDialogLoaded || accountDialogOpen ? (
        <Suspense fallback={<DialogLoadingState />}>
          <AccountDialog />
        </Suspense>
      ) : null}
      {collaborationDialogOpen ? (
        <Suspense fallback={<DialogLoadingState />}>
          <CollaborationDialog />
        </Suspense>
      ) : null}
      {cloudResourceDialogOpen ? (
        <Suspense fallback={<DialogLoadingState />}>
          <CloudResourceDialog />
        </Suspense>
      ) : null}
      <GlobalConfirmDialog />
      <GlobalTooltip />
      <SiteAnnouncements />
      <ToastViewport />
      {onboardingStatus === "running" ? (
        <Suspense fallback={null}>
          <OnboardingTourLazy
            route={tourRoute}
            canvasBusy={canvasBootVisible}
            onEnterCanvas={enterCanvas}
            onOpenWorkbench={openWorkbenchFromTour}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

function DialogLoadingState() {
  return (
    <div className="wc-lazy-dialog-backdrop" role="status" aria-label="正在打开">
      <span />
    </div>
  );
}

function RouteLoadingState({ label, canvasBoot = false }: { label: string; canvasBoot?: boolean }) {
  return (
    <main
      className={`wc-route-loading ${canvasBoot ? "wc-canvas-entry-loader" : ""}`}
      role="status"
      aria-label={label}
    >
      <span />
      <small>{label}</small>
    </main>
  );
}
