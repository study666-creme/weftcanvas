import { publicGenerationJobSchema, type PublicGenerationJob } from "@weftcanvas/contracts";

export type DirectGenerationModality = "image" | "video" | "audio";

export type DirectGenerationHistory = Record<DirectGenerationModality, PublicGenerationJob[]>;

export const DIRECT_GENERATION_PROJECT_ID = "home-direct-generation";
export const DIRECT_GENERATION_NODE_IDS: Record<DirectGenerationModality, string> = {
  image: "home-direct-image",
  video: "home-direct-video",
  audio: "home-direct-audio",
};

const STORAGE_PREFIX = "weftcanvas:direct-generation:v1:";
const HIDDEN_ARTIFACTS_STORAGE_PREFIX = "weftcanvas:direct-generation:hidden-artifacts:v1:";
const DELETED_MEDIA_STORAGE_PREFIX = "weftcanvas:direct-generation:deleted-media:v1:";
const STORAGE_SCHEMA_VERSION = 1;
const MAX_JOBS_PER_MODALITY = 40;
const MAX_HIDDEN_ARTIFACTS = 200;
const MAX_DELETED_MEDIA = 500;

export function emptyDirectGenerationHistory(): DirectGenerationHistory {
  return { image: [], video: [], audio: [] };
}

export function readDirectGenerationHistory(userId: string): DirectGenerationHistory {
  if (typeof localStorage === "undefined") return emptyDirectGenerationHistory();
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(userId)) || "null") as {
      schemaVersion?: unknown;
      image?: unknown;
      video?: unknown;
      audio?: unknown;
    } | null;
    if (value?.schemaVersion !== STORAGE_SCHEMA_VERSION) return emptyDirectGenerationHistory();
    return {
      image: normalizeJobs(value.image, "image"),
      video: normalizeJobs(value.video, "video"),
      audio: normalizeJobs(value.audio, "audio"),
    };
  } catch {
    return emptyDirectGenerationHistory();
  }
}

export function writeDirectGenerationHistory(userId: string, history: DirectGenerationHistory) {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(
      storageKey(userId),
      JSON.stringify({
        schemaVersion: STORAGE_SCHEMA_VERSION,
        image: normalizeJobs(history.image, "image"),
        video: normalizeJobs(history.video, "video"),
        audio: normalizeJobs(history.audio, "audio"),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function directGenerationArtifactKey(jobId: string, artifactId: string) {
  return `${jobId}:${artifactId}`;
}

export function readDirectGenerationHiddenArtifacts(userId: string) {
  if (typeof localStorage === "undefined") return new Set<string>();
  try {
    const value = JSON.parse(localStorage.getItem(hiddenArtifactsStorageKey(userId)) || "null") as {
      schemaVersion?: unknown;
      keys?: unknown;
    } | null;
    if (value?.schemaVersion !== STORAGE_SCHEMA_VERSION || !Array.isArray(value.keys))
      return new Set<string>();
    return new Set(
      value.keys
        .filter(
          (key): key is string => typeof key === "string" && key.length > 0 && key.length <= 512,
        )
        .slice(-MAX_HIDDEN_ARTIFACTS),
    );
  } catch {
    return new Set<string>();
  }
}

export function writeDirectGenerationHiddenArtifacts(userId: string, keys: ReadonlySet<string>) {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(
      hiddenArtifactsStorageKey(userId),
      JSON.stringify({
        schemaVersion: STORAGE_SCHEMA_VERSION,
        keys: [...keys].slice(-MAX_HIDDEN_ARTIFACTS),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * 已删除产物的墓碑（按媒体 id）。
 *
 * 只写「隐藏产物键」不够：用户删的是资产库里的作品，而归一化后的历史里可能没有
 * 对应 artifact（换设备、历史只留 40 条、或任务只在服务端），下次进快速生成从
 * 服务端拉任务时就会把同一份媒体重新入库。墓碑与 job 无关，只要媒体 id 被删过，
 * 生成产物的回填就必须跳过它。
 */
export function readDirectGenerationDeletedMedia(userId: string) {
  if (typeof localStorage === "undefined") return new Set<string>();
  const ids = readStoredDeletedMedia(userId);
  // 兼容旧版首页删除留下的隐藏键：老格式是 `${jobId}:${mediaId}`（产物 id 形如
  // `artifact:<jobId>:<n>`，带 ":artifact:" 前缀，不能当成媒体 id）。把它们
  // 一并视为墓碑，升级后不用再删一遍，回填也立刻被挡住。
  for (const key of readDirectGenerationHiddenArtifacts(userId)) {
    if (key.includes(":artifact:")) continue;
    const separator = key.indexOf(":");
    if (separator <= 0 || separator >= key.length - 1) continue;
    ids.add(key.slice(separator + 1));
  }
  return ids;
}

function readStoredDeletedMedia(userId: string) {
  try {
    const value = JSON.parse(localStorage.getItem(deletedMediaStorageKey(userId)) || "null") as {
      schemaVersion?: unknown;
      ids?: unknown;
    } | null;
    if (value?.schemaVersion !== STORAGE_SCHEMA_VERSION || !Array.isArray(value.ids)) {
      return new Set<string>();
    }
    return new Set(
      value.ids
        .filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 512)
        .slice(-MAX_DELETED_MEDIA),
    );
  } catch {
    return new Set<string>();
  }
}

export function writeDirectGenerationDeletedMedia(userId: string, ids: ReadonlySet<string>) {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(
      deletedMediaStorageKey(userId),
      JSON.stringify({
        schemaVersion: STORAGE_SCHEMA_VERSION,
        ids: [...ids].slice(-MAX_DELETED_MEDIA),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function addDirectGenerationDeletedMedia(userId: string, mediaIds: Iterable<string>) {
  const merged = readDirectGenerationDeletedMedia(userId);
  let changed = false;
  for (const id of mediaIds) {
    if (!id || merged.has(id)) continue;
    merged.add(id);
    changed = true;
  }
  return changed ? writeDirectGenerationDeletedMedia(userId, merged) : true;
}

export function mergeDirectGenerationJobs(
  local: DirectGenerationHistory,
  remote: readonly PublicGenerationJob[],
): DirectGenerationHistory {
  return {
    image: normalizeJobs(
      [...remote.filter((job) => job.modality === "image"), ...local.image],
      "image",
    ),
    video: normalizeJobs(
      [...remote.filter((job) => job.modality === "video"), ...local.video],
      "video",
    ),
    audio: normalizeJobs(
      [...remote.filter((job) => job.modality === "audio"), ...local.audio],
      "audio",
    ),
  };
}

function normalizeJobs(value: unknown, modality: DirectGenerationModality) {
  if (!Array.isArray(value)) return [];
  const jobs = new Map<string, PublicGenerationJob>();
  for (const candidate of value) {
    const parsed = publicGenerationJobSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const job = parsed.data;
    if (
      job.projectId !== DIRECT_GENERATION_PROJECT_ID ||
      job.nodeId !== DIRECT_GENERATION_NODE_IDS[modality] ||
      job.modality !== modality
    )
      continue;
    const current = jobs.get(job.id);
    if (!current || current.version < job.version) jobs.set(job.id, job);
  }
  return [...jobs.values()]
    .sort(
      (left, right) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id),
    )
    .slice(0, MAX_JOBS_PER_MODALITY);
}

function storageKey(userId: string) {
  return `${STORAGE_PREFIX}${encodeURIComponent(userId)}`;
}

function hiddenArtifactsStorageKey(userId: string) {
  return `${HIDDEN_ARTIFACTS_STORAGE_PREFIX}${encodeURIComponent(userId)}`;
}

function deletedMediaStorageKey(userId: string) {
  return `${DELETED_MEDIA_STORAGE_PREFIX}${encodeURIComponent(userId)}`;
}
