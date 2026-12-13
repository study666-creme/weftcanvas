import { forwardRef, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, FileUp, Image as ImageIcon, Music2, Video } from "lucide-react";
import { HomeQuote } from "./home-quote";
import {
  filterWorks,
  type HomeWork,
  type ProjectDigest,
  type WorkFilter,
} from "../../lib/home-data";
import type { DirectModality } from "../direct-generation-studio";
import type { ProjectSummary } from "../../lib/project-summary-storage";
import { HomeComposer, type HomeComposerHandle, type HomeDraft } from "./home-composer";
import { HomeInspiration, type GalleryFilters } from "./home-inspiration";
import { WorkCard, WorkFilterTabs, WorkSkeletons, countWorks } from "./home-history";
import { NewProjectCard, ProjectCard, type ProjectCardActions } from "./home-projects";
import type { HomeTab } from "./home-sidebar";

const RECENT_PROJECT_LIMIT = 3;
const RECENT_WORK_LIMIT = 6;

function SectionHead({
  title,
  count,
  onMore,
  moreLabel = "查看全部",
  children,
}: {
  title: string;
  count?: number;
  onMore?: () => void;
  moreLabel?: string;
  children?: ReactNode;
}) {
  return (
    <header className="wc-home-section-head">
      <h2>
        {title}
        {count ? <span className="wc-home-count">{count}</span> : null}
      </h2>
      {children}
      {onMore ? (
        <button type="button" className="wc-home-link" onClick={onMore}>
          {moreLabel}
          <ArrowRight aria-hidden="true" />
        </button>
      ) : null}
    </header>
  );
}

export const HomeOverview = forwardRef<
  HomeComposerHandle,
  {
    displayName: string | null;
    draft: HomeDraft;
    projects: ProjectSummary[];
    digests: ReadonlyMap<string, ProjectDigest>;
    activeProjectId: string | null;
    works: HomeWork[];
    worksLoading: boolean;
    projectActions: ProjectCardActions;
    onCreateProject: () => void;
    onImportProject: () => void;
    onNavigate: (tab: HomeTab) => void;
    onOpenWorkbench: (modality: DirectModality, search?: string) => void;
    onOpenWork: (work: HomeWork, list: HomeWork[]) => void;
    onFill: (prompt: string, mode?: DirectModality) => void;
    onEnter: () => void;
    /** 灵感广场是独立页：首页只做橱窗，不在这里无限展开。 */
    onExplore: (filters: GalleryFilters) => void;
    /** 窄屏时新手教程「去工作台」的锚点挂在这里的生成卡上。 */
    tourAnchors?: boolean;
  }
>(function HomeOverview(
  {
    displayName,
    draft,
    projects,
    digests,
    activeProjectId,
    works,
    worksLoading,
    projectActions,
    onCreateProject,
    onImportProject,
    onNavigate,
    onOpenWorkbench,
    onOpenWork,
    onFill,
    onEnter,
    onExplore,
    tourAnchors = false,
  },
  composerRef,
) {
  const [workFilter, setWorkFilter] = useState<WorkFilter>("all");
  const counts = useMemo(() => countWorks(works), [works]);
  const recentWorks = useMemo(
    () => filterWorks(works, workFilter).slice(0, RECENT_WORK_LIMIT),
    [workFilter, works],
  );
  const recentProjects = projects.slice(0, RECENT_PROJECT_LIMIT);
  return (
    <div className="wc-home-overview">
      <section className="wc-home-hero" aria-labelledby="wc-home-quote">
        <HomeQuote displayName={displayName} onUse={onFill} />
        <HomeComposer ref={composerRef} draft={draft} onOpenWorkbench={onOpenWorkbench} />
        {tourAnchors && (
          <nav className="wc-home-quick" aria-label="工作台快捷入口">
            <a href="/generate/image" data-wc-tour="goto-workbench">
              <ImageIcon />
              图片生成
            </a>
            <a href="/generate/video" data-wc-tour="goto-workbench">
              <Video />
              视频生成
            </a>
            <a href="/generate/audio" data-wc-tour="goto-workbench">
              <Music2 />
              音频生成
            </a>
          </nav>
        )}
      </section>
      <HomeInspiration onExplore={onExplore} onFill={onFill} onEnter={onEnter} />
      {recentProjects.length > 0 && (
        <section className="wc-home-section" aria-label="选择要进入的项目">
          <SectionHead
            title="最近项目"
            count={projects.length}
            onMore={() => onNavigate("projects")}
          >
            <button type="button" className="wc-home-button" onClick={onImportProject}>
              <FileUp />
              导入项目
            </button>
          </SectionHead>
          <div className="wc-home-projects is-grid is-overview" role="list">
            <div role="listitem">
              <NewProjectCard onCreate={onCreateProject} />
            </div>
            {recentProjects.map((project) => (
              <div key={project.id} role="listitem">
                <ProjectCard
                  project={project}
                  digest={digests.get(project.id)}
                  active={project.id === activeProjectId}
                  layout="grid"
                  actions={projectActions}
                />
              </div>
            ))}
          </div>
        </section>
      )}
      {(works.length > 0 || worksLoading) && (
        <section className="wc-home-section" aria-label="最近作品">
          <SectionHead
            title="创作历史"
            count={works.length}
            onMore={works.length ? () => onNavigate("history") : undefined}
          >
            {works.length ? (
              <WorkFilterTabs value={workFilter} onChange={setWorkFilter} counts={counts} />
            ) : null}
          </SectionHead>
          {recentWorks.length ? (
            <div className="wc-home-works is-strip">
              {recentWorks.map((work) => (
                <WorkCard
                  key={work.key}
                  work={work}
                  onOpen={(item) => onOpenWork(item, recentWorks)}
                />
              ))}
            </div>
          ) : worksLoading ? (
            <div className="wc-home-works is-strip">
              <WorkSkeletons count={6} />
            </div>
          ) : (
            <p className="wc-home-hint">
              {works.length
                ? "这个类型下还没有作品。"
                : "生成完成的图片、视频和音频会自动汇总到这里，点开即可预览、下载或复用提示词。"}
            </p>
          )}
        </section>
      )}
    </div>
  );
});
