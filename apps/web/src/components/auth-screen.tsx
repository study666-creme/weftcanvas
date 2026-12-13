import {
  AlertCircle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  ExternalLink,
  FlaskConical,
  KeyRound,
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
 * Full-screen entry with original 1080p shorts. One decoder is active
 * at a time, with a matching frame-zero still for low-motion/data users.
 * `?film=1` 仅预览旧的程序化 WebGL 引擎；默认入口不下载这部分代码。
 *
 * `mandatory`（首屏登录页）：登录页作为独立页面渲染时使用——直接展示登录/注册
 * 表单，表单下方提供与登录同权重的「游客访问」按钮：免登录进入首屏落地页
 * （本地项目 + BYOK），不要求凭据。账号层弹窗（非闸门）同样直接展示表单；
 * 渲染与进入逻辑见 App.tsx。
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
  // 只有 ?film=1 才启动程序化 WebGL 影片（dev 预览）；默认走预渲染视频。
  const filmPreview = new URLSearchParams(window.location.search).get("film") === "1";

  const effectiveMode = capabilities.registration === "native" ? mode : "login";

  const remembered = useRef(loadRememberedCredentials());
  const [email, setEmail] = useState(remembered.current?.email ?? "");
  const [password, setPassword] = useState(remembered.current?.password ?? "");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [remember, setRemember] = useState(() => remembered.current !== null);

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
      setDisplayName("");
    }
  };

  return (
    <div
      className={`wc-auth-screen ${filmLabels ? "is-film" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="登录纬线"
      data-wc-preserve-drawers
    >
      {filmPreview ? (
        <canvas ref={canvasRef} className="wc-auth-film" aria-hidden="true" />
      ) : (
        <AuthFilmBackground />
      )}
      <div className="wc-auth-veil" aria-hidden="true" />

      <header className="wc-auth-brand">
        <span className="wc-auth-brand-mark">
          <img src="/weftcanvas-logo-ui.webp" alt="" aria-hidden="true" />
        </span>
        <span className="wc-auth-brand-copy">
          <strong>纬线</strong>
          <small>Weftcanvas</small>
        </span>
      </header>

      <div className="wc-auth-actions">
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
            <span>稍后再说</span>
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

      <main className="wc-auth-panel">
        <div className="wc-auth-intro">
          <strong>{effectiveMode === "login" ? "登录你的创作空间" : "创建纬线账号"}</strong>
          <p>
            {effectiveMode === "login"
              ? "打开画布，继续上一次的灵感。"
              : "保存创意，与社区分享你的作品。"}
          </p>
        </div>

        {capabilities.registration === "native" ? (
          <div
            className="wc-auth-tabs"
            data-mode={effectiveMode}
            role="tablist"
            aria-label="账号方式"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === "login"}
              onClick={() => {
                setFormError(null);
                setMode("login");
              }}
            >
              登录
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === "register"}
              onClick={() => {
                setFormError(null);
                setMode("register");
              }}
            >
              注册
            </button>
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

        <form className="wc-auth-form" onSubmit={(event) => void submitIdentity(event)}>
          {effectiveMode === "register" ? (
            <label htmlFor="wc-auth-display-name">
              <span>昵称</span>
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
                  placeholder="选填，2-20 字"
                />
              </div>
            </label>
          ) : null}
          <label htmlFor="wc-auth-email">
            <span>邮箱</span>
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
                autoFocus
                autoComplete="email"
                onChange={(event) => {
                  setEmail(event.target.value);
                  setFormError(null);
                }}
                placeholder={capabilities.devTestAccount ? "账号或邮箱" : "邮箱地址"}
              />
            </div>
          </label>
          <label htmlFor="wc-auth-password">
            <span>密码</span>
            <div className="wc-auth-input-shell">
              <LockKeyhole aria-hidden="true" />
              <input
                id="wc-auth-password"
                aria-label="密码"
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
                placeholder={effectiveMode === "register" ? "至少 10 位" : "请输入密码"}
              />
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
          </label>
          {effectiveMode === "register" ? (
            <label htmlFor="wc-auth-password-confirm">
              <span>确认密码</span>
              <div className="wc-auth-input-shell">
                <LockKeyhole aria-hidden="true" />
                <input
                  id="wc-auth-password-confirm"
                  aria-label="确认密码"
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
              </div>
            </label>
          ) : (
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
              <span className="wc-auth-remember-text">
                <KeyRound aria-hidden="true" />
                在此设备记住账号和密码
              </span>
            </label>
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
            disabled={busy || status === "loading" || capabilities.registration === "disabled"}
          >
            {busy || status === "loading" ? (
              <LoaderCircle className="is-spinning" aria-hidden="true" />
            ) : (
              <ArrowRight aria-hidden="true" />
            )}
            <span>{effectiveMode === "login" ? "进入画布" : "创建账号"}</span>
          </button>

          {capabilities.registration === "external" ? (
            <div className="wc-auth-external">
              <span>注册与密码找回在官网完成</span>
              <div>
                {capabilities.registrationUrl ? (
                  <a
                    className="wc-auth-link"
                    href={capabilities.registrationUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    注册账号
                    <ExternalLink aria-hidden="true" />
                  </a>
                ) : null}
                {capabilities.passwordResetUrl ? (
                  <a
                    className="wc-auth-link"
                    href={capabilities.passwordResetUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    找回密码
                    <ExternalLink aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            </div>
          ) : capabilities.registration === "disabled" ? (
            <p className="wc-auth-note">当前部署暂不开放注册，请使用已有账号登录。</p>
          ) : effectiveMode === "login" && capabilities.passwordResetUrl ? (
            <div className="wc-auth-external">
              <a
                className="wc-auth-link"
                href={capabilities.passwordResetUrl}
                target="_blank"
                rel="noreferrer"
              >
                忘记密码？
                <ExternalLink aria-hidden="true" />
              </a>
            </div>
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
            className="wc-auth-submit wc-auth-submit--guest"
            onClick={() => (onGuest ? onGuest() : onStart ? onStart() : close())}
          >
            <ArrowRight aria-hidden="true" />
            <span>游客访问，免登录进入</span>
          </button>
        ) : null}
      </main>
    </div>
  );
}
