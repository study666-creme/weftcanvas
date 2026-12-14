import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import {
  ArrowUp,
  Shuffle,
  Image as ImageIcon,
  ImagePlus,
  Music2,
  Undo2,
  Video,
  X,
} from "lucide-react";

import { useToastStore } from "../../state/toast-store";
import {
  DIRECT_COMPOSER_PROMPT_MAX,
  useDirectComposer,
  type ComposerDraft,
} from "../../hooks/use-direct-composer";
import type { DirectModality } from "../direct-generation-studio";
import { CategorizedModelSelect } from "../categorized-model-select";
import { GenerationParameterField } from "../generation-parameter-field";
import { controlValue } from "../../lib/image-version-control";

const MODES: { value: DirectModality; label: string; icon: typeof ImageIcon }[] = [
  { value: "image", label: "图片生成", icon: ImageIcon },
  { value: "video", label: "视频生成", icon: Video },
  { value: "audio", label: "音频生成", icon: Music2 },
];

const PLACEHOLDERS: Record<DirectModality, string> = {
  image: "描述你想看到的画面，或拖入一张参考图…",
  video: "写下一个场景、镜头运动，或拖入参考素材…",
  audio: "描述一段旋律的节奏和情绪，或写下旁白…",
};

const IDEAS: Record<DirectModality, string[]> = {
  image: [
    "漂浮在海上的电影院",
    "透明玻璃里的春天",
    "月球上的便利店",
    "落日下的纸飞机",
    "低饱和胶片人像",
    "森林尽头的灯塔",
    "一场蓝色的雪",
    "雨夜的末班电车",
    "白鲸穿过云层",
  ],
  video: [
    "跟拍穿梭在街头的猫",
    "海浪在窗外倒流",
    "花朵在月光下绽放",
    "镜头穿过一面镜子",
    "慢镜头下的琉璃雨",
    "环绕飞行的纸鹤",
  ],
  audio: [
    "夏天傍晚的蝉鸣和钢琴",
    "雨夜车厢里的爵士",
    "迷幻电子合成器",
    "午后咖啡馆的吉他",
    "晨雾中的鸟鸣",
    "雪落在木屋顶的声音",
  ],
};

const SUBMIT_LABELS: Record<DirectModality, string> = {
  image: "生成图片",
  video: "生成视频",
  audio: "生成音频",
};

export type HomeComposerHandle = {
  /** 把模板/历史提示词放进输入框（可切换模式），并聚焦到末尾。 */
  fill: (prompt: string, modality?: DirectModality) => void;
  focus: () => void;
};
export type HomeDraft = { current?: ComposerDraft; previous?: ComposerDraft };

/**
 * 主页生成框：模式切换、提示词、参考素材（上传/拖拽/粘贴、@ 引用）、模型与参数。
 * 行为与原入口生成框一致（共用 useDirectComposer），只是换成主页的紧凑版式。
 */
export const HomeComposer = forwardRef<
  HomeComposerHandle,
  { draft: HomeDraft; onOpenWorkbench: (modality: DirectModality, search?: string) => void }
>(function HomeComposer({ draft, onOpenWorkbench }, ref) {
  const composer = useDirectComposer({ initialDraft: draft.current, onOpenWorkbench });
  const [previous, setPrevious] = useState(draft.previous);
  const [ideaPage, setIdeaPage] = useState(0);
  const {
    mode,
    changeMode,
    prompt,
    updatePrompt,
    promptRef,
    fileInputRef,
    mentionRange,
    mentionIndex,
    visibleMentionCandidates,
    chooseMention,
    mentionReference,
    references,
    removeReference,
    dragActive,
    uploadError,
    catalog,
    models,
    model,
    modelId,
    setModelId,
    parameters,
    setParameter,
    editableParameters,
    materialControls,
    acceptedMimes,
  } = composer;

  useEffect(() => {
    draft.current = { mode, prompt, modelId, parameters };
    draft.previous = previous;
  }, [draft, mode, prompt, modelId, parameters, previous]);

  const fill: HomeComposerHandle["fill"] = (value, modality) => {
    if (prompt.trim() && prompt !== value) setPrevious({ mode, prompt, modelId, parameters });
    if (modality) changeMode(modality);
    const next = value.slice(0, DIRECT_COMPOSER_PROMPT_MAX);
    if (value.length > next.length)
      useToastStore.getState().show("提示词过长，只填入前 4000 个字符", "info");
    updatePrompt(next, next.length);
    requestAnimationFrame(() => {
      const textarea = promptRef.current;
      if (!textarea) return;
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(next.length, next.length);
      if (textarea.getBoundingClientRect().top < 60)
        textarea.scrollIntoView({
          block: "center",
          behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth",
        });
    });
  };
  useImperativeHandle(ref, () => ({ fill, focus: () => promptRef.current?.focus() }));
  const ideas = IDEAS[mode];
  const offset = (ideaPage * 3) % ideas.length;

  const catalogLoading = catalog.status === "loading" && !models.length;
  const catalogUnavailable = catalog.status === "error" && !models.length;
  const canSubmit = Boolean(models.length) && !references.some((ref) => ref.status === "uploading");

  return (
    <>
      <div
        className={`wc-home-composer${dragActive ? " is-drag-active" : ""}`}
        data-mode={mode}
        onDragOver={composer.onDragOver}
        onDragLeave={composer.onDragLeave}
        onDrop={composer.onDrop}
      >
        <div className="wc-home-composer-heading">
          <div className="wc-home-composer-modes" role="tablist" aria-label="生成类型">
            <span aria-hidden="true" className="wc-home-mode-track" />
            {MODES.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                aria-label={label}
                className={mode === value ? "is-active" : undefined}
                onClick={() => changeMode(value)}
              >
                <Icon aria-hidden="true" />
                <span>{label.replace("生成", "")}</span>
              </button>
            ))}
          </div>
          {previous && (
            <button
              type="button"
              className="wc-home-link wc-home-undo"
              aria-label="恢复上次的提示词"
              title="恢复上次的提示词和生成设置"
              onClick={() => {
                composer.restoreDraft(previous);
                setPrevious(undefined);
                requestAnimationFrame(() => {
                  promptRef.current?.focus();
                  promptRef.current?.setSelectionRange(
                    previous.prompt.length,
                    previous.prompt.length,
                  );
                });
              }}
            >
              <Undo2 />
              <span>撤销替换</span>
            </button>
          )}
        </div>

        <div className="wc-entry-prompt-wrap wc-home-composer-prompt-wrap">
          <textarea
            ref={promptRef}
            className="wc-home-composer-prompt"
            rows={2}
            maxLength={DIRECT_COMPOSER_PROMPT_MAX}
            placeholder={PLACEHOLDERS[mode]}
            aria-label="生成提示词"
            value={prompt}
            onChange={(event) => {
              setPrevious(undefined);
              updatePrompt(
                event.target.value,
                event.target.selectionStart ?? event.target.value.length,
              );
            }}
            onKeyDown={(event) => {
              if (
                !canSubmit &&
                !mentionRange &&
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                return;
              }
              composer.handlePromptKeyDown(event);
            }}
            onPaste={composer.onPaste}
          />
          {mentionRange && visibleMentionCandidates.length ? (
            <div className="wc-entry-mention-menu" role="listbox" aria-label="引用素材">
              {visibleMentionCandidates.map((candidate, index) => (
                <button
                  key={candidate.id}
                  type="button"
                  role="option"
                  aria-selected={index === mentionIndex}
                  className={index === mentionIndex ? "is-active" : undefined}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    chooseMention(candidate);
                  }}
                >
                  <span className="wc-entry-mention-label">@{candidate.label}</span>
                  <span>{candidate.name}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {references.length ? (
          <div className="wc-entry-references wc-home-composer-references" aria-label="参考素材">
            {references.map((reference) => (
              <figure
                key={reference.id}
                className={`wc-entry-reference is-${reference.status} is-${reference.kind}`}
                title={
                  reference.status === "ready"
                    ? `${reference.name}（点击引用到提示词）`
                    : (reference.error ?? reference.name)
                }
              >
                <button
                  type="button"
                  className="wc-entry-reference-mention"
                  aria-label={
                    reference.status === "ready" ? `引用素材 ${reference.name}` : reference.name
                  }
                  disabled={reference.status !== "ready"}
                  onClick={() => mentionReference(reference)}
                >
                  {reference.kind === "video" ? (
                    reference.previewUrl ? (
                      <video src={reference.previewUrl} muted playsInline preload="metadata" />
                    ) : (
                      <Video aria-hidden="true" className="wc-entry-reference-kind-icon" />
                    )
                  ) : reference.kind === "audio" ? (
                    <span className="wc-entry-reference-kind-icon" aria-hidden="true">
                      <Music2 />
                    </span>
                  ) : reference.previewUrl ? (
                    <img src={reference.previewUrl} alt={reference.name} />
                  ) : (
                    <span className="wc-entry-reference-loading" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`移除素材 ${reference.name}`}
                  onClick={() => removeReference(reference)}
                >
                  <X aria-hidden="true" />
                </button>
                {reference.status === "uploading" ? (
                  <i className="wc-entry-reference-progress" aria-hidden="true" />
                ) : null}
                {reference.status === "error" ? (
                  <em className="wc-entry-reference-error" aria-hidden="true">
                    !
                  </em>
                ) : null}
              </figure>
            ))}
          </div>
        ) : null}
        {uploadError ? (
          <p className="wc-home-composer-error" role="alert">
            {uploadError}
          </p>
        ) : null}

        <div className="wc-home-composer-foot">
          <div className="wc-home-composer-controls">
            <input
              ref={fileInputRef}
              type="file"
              accept={acceptedMimes || "image/*,video/*,audio/*"}
              multiple
              hidden
              onChange={composer.onFileInput}
              aria-hidden="true"
              tabIndex={-1}
            />
            <button
              type="button"
              className="wc-home-icon-button"
              title={
                model && materialControls.length
                  ? `添加参考素材（支持${materialControls
                      .map((control) => control.label.replace("素材", ""))
                      .join("、")}，可拖拽或粘贴）`
                  : "当前模型不支持参考素材"
              }
              aria-label="添加参考素材"
              disabled={!model || !materialControls.length}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus aria-hidden="true" />
            </button>
            <span className="wc-home-composer-divider" aria-hidden="true" />
            {catalogLoading ? (
              <span className="wc-home-composer-status">正在加载模型…</span>
            ) : catalogUnavailable ? (
              <span className="wc-home-composer-status is-error">
                模型暂不可用，<a href={`/generate/${mode}`}>去工作台配置</a>
              </span>
            ) : (
              <div className="wc-entry-model wc-home-composer-model">
                <CategorizedModelSelect
                  value={model?.id ?? ""}
                  models={models}
                  onChange={setModelId}
                  ariaLabel="模型"
                />
              </div>
            )}
            {editableParameters.length ? (
              <div className="wc-entry-params wc-home-composer-params" aria-label="生成参数">
                {editableParameters.map((parameter) => (
                  <GenerationParameterField
                    key={`${model?.id ?? "model"}:${parameter.name}`}
                    parameter={parameter}
                    value={controlValue(parameter, parameters)}
                    disabled={false}
                    boundedDuration={mode === "video"}
                    onChange={(value) => setParameter(parameter.name, value)}
                    onValidityChange={() => undefined}
                    menuClassName="wc-entry-select-menu"
                  />
                ))}
              </div>
            ) : null}
          </div>
          <span className="wc-home-composer-count" aria-hidden="true">
            {prompt.length ? `${prompt.length} / ${DIRECT_COMPOSER_PROMPT_MAX}` : ""}
          </span>
          <button
            type="button"
            className="wc-home-composer-submit"
            onClick={composer.submit}
            disabled={!canSubmit}
            aria-label={SUBMIT_LABELS[mode]}
            title={`${SUBMIT_LABELS[mode]}（Enter）`}
          >
            <span>生成</span>
            <ArrowUp aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="wc-home-inspirations" role="group" aria-label="提示词灵感">
        {ideas.slice(offset, offset + 3).map((idea) => (
          <button
            key={idea}
            type="button"
            onClick={() => fill(prompt.trim() ? prompt + "，" + idea : idea)}
          >
            {idea}
          </button>
        ))}
        <button
          type="button"
          aria-label="换一组灵感"
          title="换一组灵感"
          className="wc-home-shuffle"
          onClick={() => setIdeaPage((i) => i + 1)}
        >
          <Shuffle />
        </button>
      </div>
    </>
  );
});
