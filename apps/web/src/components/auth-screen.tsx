import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Eye,
  EyeOff,
  FlaskConical,
  LoaderCircle,
  LockKeyhole,
  Mail,
  Moon,
  Sun,
  UserRoundPen,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import "./auth-screen.css";
import { DEV_TEST_ACCOUNT_EMAIL, DEV_TEST_ACCOUNT_PASSWORD } from "@weftcanvas/contracts";
import type { InterstellarChapter, InterstellarFilm } from "../lib/interstellar-film";
import { StudioPalette } from "./studio-palette";
import { AuthFilmBackground } from "./auth-film-background";
import { checkIdentityForm } from "../lib/identity-form";
import { useIdentityStore } from "../state/identity-store";

// Remembered credentials live only in this browser's localStorage, lightly
// obfuscated (base64) so they are not sitting in plain text; the user opts in
// explicitly via the checkbox. Session expiry then costs a single click.
const REMEMBER_KEY = "weftcanvas:remembered-credentials";

function loadRememberedCredentials(): { email: string; password: string } | null {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(decodeURIComponent(escape(atob(raw))));
    if (typeof parsed?.email === "string" && typeof parsed?.password === "string" && parsed.email) {
      return { email: parsed.email, password: parsed.password };
    }
  } catch {
    // Corrupted or unreadable payload: treat as "nothing remembered".
  }
  return null;
}

function saveRememberedCredentials(email: string, password: string) {
  try {
    localStorage.setItem(
      REMEMBER_KEY,
      btoa(unescape(encodeURIComponent(JSON.stringify({ email, password })))),
    );
  } catch {
    // Storage unavailable (private mode): remembering silently does nothing.
  }
}

function clearRememberedCredentials() {
  try {
    localStorage.removeItem(REMEMBER_KEY);
  } catch {
    // Ignore.
  }
}

/**
 * The standalone route offers guest entry. In the studio the same surface
 * closes back into the work in progress. Video never gates the form.
 */
export function AuthScreen({
  mandatory = false,
  theme,
  onToggleTheme,
  onStart,
  onGuest,
}: {
  mandatory?: boolean;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  onStart?: () => void;
  onGuest?: () => void;
}) {
  useEffect(() => {
    document.body.classList.add("wc-auth-open");
    return () => document.body.classList.remove("wc-auth-open");
  }, []);
  const status = useIdentityStore((state) => state.status);
  const capabilities = useIdentityStore((state) => state.capabilities);
  const mode = useIdentityStore((state) => state.mode);
  const busy = useIdentityStore((state) => state.busy);
  const identityError = useIdentityStore((state) => state.error);
  const verificationEmail = useIdentityStore((state) => state.verificationEmail);
  const close = useIdentityStore((state) => state.closeDialog);
  const setMode = useIdentityStore((state) => state.setMode);
  const login = useIdentityStore((state) => state.login);
  const register = useIdentityStore((state) => state.register);
  const hydrate = useIdentityStore((state) => state.hydrate);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [filmLabels, setFilmLabels] = useState<readonly string[] | null>(null);
  const [chapter, setChapter] = useState<InterstellarChapter>(0);
  const [screening, setScreening] = useState(false);
  // 只有 ?film=1 才启动程序化 WebGL 影片（dev 预览）；默认走预渲染视频。
  const filmPreview = new URLSearchParams(window.location.search).get("film") === "1";

  const effectiveMode = capabilities.registration === "native" ? mode : "login";

  const [remembered] = useState(loadRememberedCredentials);
  const [email, setEmail] = useState(remembered?.email ?? "");
  const [password, setPassword] = useState(remembered?.password ?? "");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [remember, setRemember] = useState(remembered !== null);
  const isLogin = effectiveMode === "login";
  const pending = busy || status === "loading";

  function switchMode(next: "login" | "register") {
    if (pending || next === effectiveMode) return;
    setFormError(null);
    setShowPassword(false);
    setPassword("");
    setConfirmPassword("");
    setMode(next);
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("film") !== "1") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let destroyed = false;
    let active: InterstellarFilm | null = null;
    void import("../lib/interstellar-film").then(
      ({ createInterstellarFilm, FILM_CHAPTER_LABELS }) => {
        if (destroyed) return;
        const created = createInterstellarFilm(canvas);
        if (!created) return;
        active = created;
        setFilmLabels(FILM_CHAPTER_LABELS);
        created.onChapter((next) => setChapter(next));
      },
    );
    return () => {
      destroyed = true;
      active?.destroy();
    };
  }, []);

  const submitIdentity = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || !capabilities.available) return;
    setFormError(null);
    const check = checkIdentityForm({
      mode: effectiveMode,
      email,
      password,
      confirmPassword,
      displayName,
      devTestAccount: Boolean(capabilities.devTestAccount),
    });
    if (!check.ok) {
      setFormError(check.message);
      return;
    }
    const completed =
      effectiveMode === "login"
        ? await login(check.email, password)
        : await register(check.email, password, check.displayName);
    if (completed) {
      if (effectiveMode === "login") {
        if (remember && check.email && password) saveRememberedCredentials(check.email, password);
        else clearRememberedCredentials();
      }
      setPassword("");
      setConfirmPassword("");
      setShowPassword(false);
      setDisplayName("");
    }
  };

  return (
    <div
      className={`wc-auth-screen ${filmLabels ? "is-film" : ""}${screening ? " is-screening" : ""}`}
      role="dialog"
      tabIndex={-1}
      aria-modal="true"
      aria-label={screening ? "沉浸观看短片" : "登录纬线"}
      data-wc-preserve-drawers
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        const root = event.currentTarget;
        if (event.key === "Escape" && screening) {
          event.preventDefault();
          event.stopPropagation();
          setScreening(false);
          root.querySelector<HTMLButtonElement>(".wc-auth-watch")?.focus({ preventScroll: true });
          return;
        }
        if (event.key === "Tab") {
          // The dashboard or a partially edited canvas can remain underneath.
          const stops = Array.from(
            root.querySelectorAll<HTMLElement>("button, input, a[href]"),
          ).filter(
            (el) =>
              el.tabIndex >= 0 &&
              !el.matches(":disabled") &&
              !el.closest("[inert]") &&
              el.getClientRects().length,
          );
          if (
            event.target === root ||
            event.target === (event.shiftKey ? stops[0] : stops.at(-1))
          ) {
            event.preventDefault();
            (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
          }
        }
        if (
          event.key === "Escape" &&
          !mandatory &&
          !(CSS.supports("selector(:popover-open)") && root.querySelector(":popover-open"))
        ) {
          event.stopPropagation();
          close();
        }
      }}
    >
      {filmPreview ? (
        <canvas ref={canvasRef} className="wc-auth-film" aria-hidden="true" />
      ) : (
        <AuthFilmBackground screening={screening} onScreeningChange={setScreening} />
      )}
      <div className="wc-auth-veil" aria-hidden="true" />

      <header className="wc-auth-brand" inert={screening}>
        <img src="/weftcanvas-logo-ui.webp" alt="" width={44} height={44} />
        <span className="wc-auth-brand-copy">
          <strong>纬线</strong>
          <small>Weftcanvas</small>
        </span>
      </header>

      <div className="wc-auth-actions" inert={screening}>
        <StudioPalette />
        {onToggleTheme ? (
          <button
            type="button"
            className="wc-auth-theme"
            aria-label={theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
            title={theme === "dark" ? "浅色模式" : "深色模式"}
            onClick={onToggleTheme}
          >
            {theme === "dark" ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
          </button>
        ) : null}
        {!mandatory ? (
          <button
            type="button"
            className="wc-auth-dismiss"
            aria-label="稍后再登录"
            title="稍后再说"
            onClick={close}
          >
            <X aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {filmLabels ? (
        <div className="wc-auth-scene" aria-hidden="true">
          <span className="wc-auth-scene-label" key={chapter}>
            {filmLabels[chapter]}
          </span>
          <span className="wc-auth-scene-dots">
            {filmLabels.map((label, index) => (
              <i
                key={label}
                className={index === chapter ? "is-active" : undefined}
                title={label}
              />
            ))}
          </span>
        </div>
      ) : null}

      <main className="wc-auth-panel" data-mode={effectiveMode} inert={screening}>
        <div className="wc-auth-intro">
          <h1>{isLogin ? "欢迎回来" : "创建账号"}</h1>
          <p>{isLogin ? "登录你的创作空间" : "开启你的创作空间"}</p>
        </div>

        {capabilities.registration === "native" ? (
          <div
            className="wc-auth-tabs"
            role="tablist"
            aria-label="账号方式"
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? "login"
                  : event.key === "End" || isLogin
                    ? "register"
                    : "login";
              switchMode(next);
              event.currentTarget.querySelector<HTMLButtonElement>(`#wc-auth-tab-${next}`)?.focus();
            }}
          >
            {(["login", "register"] as const).map((item) => (
              <button
                type="button"
                key={item}
                role="tab"
                id={`wc-auth-tab-${item}`}
                aria-controls="wc-auth-fields"
                aria-selected={item === effectiveMode}
                tabIndex={item === effectiveMode ? 0 : -1}
                disabled={pending}
                onClick={() => switchMode(item)}
              >
                {item === "login" ? "登录" : "注册"}
              </button>
            ))}
          </div>
        ) : null}

        {/* 本地开发测试账号：只有 API 在非生产环境装配了测试通道
            （capabilities.devTestAccount）才会出现，线上不存在这个入口。 */}
        {capabilities.devTestAccount ? (
          <div className="wc-auth-dev-account">
            <FlaskConical aria-hidden="true" />
            <span>
              本地测试账号 {DEV_TEST_ACCOUNT_EMAIL} / {DEV_TEST_ACCOUNT_PASSWORD}
            </span>
            <button
              type="button"
              disabled={busy || status === "loading"}
              onClick={() => {
                setFormError(null);
                void login(DEV_TEST_ACCOUNT_EMAIL, DEV_TEST_ACCOUNT_PASSWORD);
              }}
            >
              {busy || status === "loading" ? (
                <LoaderCircle className="is-spinning" aria-hidden="true" />
              ) : (
                <ArrowRight aria-hidden="true" />
              )}
              一键登录
            </button>
          </div>
        ) : null}

        <form
          className="wc-auth-form"
          id="wc-auth-fields"
          role={capabilities.registration === "native" ? "tabpanel" : undefined}
          aria-labelledby={
            capabilities.registration === "native" ? `wc-auth-tab-${effectiveMode}` : undefined
          }
          onSubmit={(event) => void submitIdentity(event)}
        >
          {!isLogin ? (
            <div className="wc-auth-input-shell">
              <UserRoundPen aria-hidden="true" />
              <input
                id="wc-auth-display-name"
                value={displayName}
                maxLength={20}
                autoComplete="nickname"
                onChange={(event) => {
                  setDisplayName(event.target.value);
                  setFormError(null);
                }}
                placeholder="选填，2–20 字"
              />
              <label htmlFor="wc-auth-display-name">昵称</label>
            </div>
          ) : null}
          <div className="wc-auth-input-shell">
            <Mail aria-hidden="true" />
            {/* type=text + inputMode=email：不启用浏览器邮箱格式校验，
                  允许本地测试账号 admin（非邮箱格式）直接登录；线上只可能是邮箱，
                  格式检查在提交时按 contracts 的 schema 做。 */}
            <input
              id="wc-auth-email"
              type="text"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              maxLength={254}
              value={email}
              autoFocus={window.matchMedia("(pointer: fine)").matches}
              autoComplete="email"
              onChange={(event) => {
                setEmail(event.target.value);
                setFormError(null);
              }}
              placeholder={capabilities.devTestAccount ? "请输入账号或邮箱" : "请输入邮箱地址"}
            />
            <label htmlFor="wc-auth-email">
              {capabilities.devTestAccount ? "账号或邮箱" : "邮箱"}
            </label>
          </div>
          <div className="wc-auth-input-shell">
            <LockKeyhole aria-hidden="true" />
            <input
              id="wc-auth-password"
              type={showPassword ? "text" : "password"}
              required
              minLength={effectiveMode === "register" ? 10 : 1}
              maxLength={128}
              value={password}
              autoComplete={effectiveMode === "login" ? "current-password" : "new-password"}
              onChange={(event) => {
                setPassword(event.target.value);
                setFormError(null);
              }}
              placeholder={isLogin ? "请输入密码" : "至少 10 位"}
            />
            <label htmlFor="wc-auth-password">密码</label>
            <button
              type="button"
              className="wc-auth-password-toggle"
              aria-label={showPassword ? "隐藏输入内容" : "显示输入内容"}
              title={showPassword ? "隐藏密码" : "显示密码"}
              onClick={() => setShowPassword((visible) => !visible)}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          </div>
          {!isLogin ? (
            <div className="wc-auth-input-shell">
              <LockKeyhole aria-hidden="true" />
              <input
                id="wc-auth-password-confirm"
                type={showPassword ? "text" : "password"}
                required
                minLength={10}
                maxLength={128}
                value={confirmPassword}
                autoComplete="new-password"
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  setFormError(null);
                }}
                placeholder="再次输入密码"
              />
              <label htmlFor="wc-auth-password-confirm">确认密码</label>
            </div>
          ) : (
            <div className="wc-auth-options">
              <label className="wc-auth-remember" htmlFor="wc-auth-remember-check">
                <input
                  id="wc-auth-remember-check"
                  type="checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                />
                <span className="wc-auth-remember-box" aria-hidden="true">
                  <Check />
                </span>
                <span>记住账号和密码</span>
              </label>
              {capabilities.passwordResetUrl ? (
                <a
                  className="wc-auth-link"
                  href={capabilities.passwordResetUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {capabilities.registration === "external" ? "找回密码" : "忘记密码？"}
                  <ArrowUpRight aria-hidden="true" />
                </a>
              ) : null}
            </div>
          )}

          {verificationEmail ? (
            <div className="wc-auth-verification" role="status">
              <Check aria-hidden="true" />
              <span>注册已提交，请到 {verificationEmail} 查收验证邮件；验证后即可在这里登录。</span>
            </div>
          ) : null}
          {formError || identityError ? (
            <div className="wc-auth-error" role="alert">
              <AlertCircle aria-hidden="true" />
              {formError ?? identityError}
            </div>
          ) : null}

          <button
            type="submit"
            className="wc-auth-submit"
            disabled={pending || !capabilities.available}
          >
            <span>{isLogin ? "进入画布" : "创建账号"}</span>
            {pending ? (
              <LoaderCircle className="is-spinning" aria-hidden="true" />
            ) : (
              <ArrowRight aria-hidden="true" />
            )}
          </button>

          {capabilities.registration === "disabled" && capabilities.available ? (
            <p className="wc-auth-note">当前部署暂不开放注册，请使用已有账号登录。</p>
          ) : null}
          {status === "unavailable" ? (
            <button
              type="button"
              className="wc-auth-retry"
              onClick={() => void hydrate(true)}
              disabled={busy}
            >
              重新连接账号服务
            </button>
          ) : null}
        </form>
        {mandatory ? (
          <button
            type="button"
            className="wc-auth-guest"
            onClick={() => (onGuest ? onGuest() : onStart ? onStart() : close())}
          >
            游客访问
          </button>
        ) : null}
        {capabilities.registration === "external" && capabilities.registrationUrl ? (
          <p className="wc-auth-external">
            还没有账号？
            <a
              className="wc-auth-link"
              href={capabilities.registrationUrl}
              target="_blank"
              rel="noreferrer"
            >
              注册账号 <ArrowUpRight aria-hidden="true" />
            </a>
          </p>
        ) : null}
      </main>
    </div>
  );
}
