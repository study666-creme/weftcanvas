import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  videoPostSchema,
  videoPostDetailSchema,
  type PublicCanvas,
  type MediaKind,
  type VideoWorkflow,
  type VideoPostPage,
  type VideoPost,
  type VideoPostDetail,
} from "@weftcanvas/contracts";

export type Publication = {
  ownerId: string;
  mediaId: string;
  title: string;
  author: string;
  hasPoster: boolean;
  workflow: VideoWorkflow | null;
  updatePostId?: string;
  // This mapping is server-side only. No raw JSONB value is returned over HTTP.
  canvas?: { snapshot: PublicCanvas; files: Record<string, string> };
};
export type VideoListing = { limit: number; offset: number; ownerId?: string; workflow: boolean };
type AssetLocation = {
  hasPoster: boolean;
  ownerId: string;
  mediaId: string;
  kind: MediaKind;
  size: number;
  projectId: string | null;
};
// The storage key is resolved from the locked publication, never from the request.
type WriteCover = (sourceObjectKey: string) => Promise<void>;
export interface ShowcaseStore {
  lookupAsset(id: string, revision: string, key: string): Promise<AssetLocation | null>;
  publish(value: Publication, writeCover?: WriteCover): Promise<VideoPost | null>;
  updatePoster(ownerId: string, id: string, writeCover: WriteCover): Promise<VideoPost | null>;
  list(input: VideoListing): Promise<VideoPostPage>;
  read(id: string): Promise<VideoPostDetail | null>;
  lookup(id: string): Promise<{ mediaId: string; hasPoster: boolean; size: number } | null>;
  remove(ownerId: string, id: string, workflowOnly: boolean): Promise<boolean>;
}

const summary = `p.id,p.title,p.author,p.has_poster AS "hasPoster",
 (p.workflow IS NOT NULL) AS "hasWorkflow",
 floor(extract(epoch FROM p.published_at)*1000)::float8 AS "publishedAt",
 m.width,m.height,m.duration_ms AS "durationMs"`;
const readyMedia = `JOIN canvas_media m ON m.owner_id=p.owner_id AND m.id=p.media_id
 AND m.status='ready' AND m.kind='video'`;

export class PostgresShowcaseStore implements ShowcaseStore {
  constructor(private readonly pool: Pool) {}

  // Validate and lock the post before replacing any bytes. A missing, withdrawn
  // or mismatched post must not change a different video's cover. Keep graph,
  // title, author, source and published_at completely out of a cover edit.
  async updatePoster(ownerId: string, id: string, writeCover: WriteCover) {
    return this.savePost(
      `WITH saved AS (
        UPDATE canvas_video_posts p SET has_poster=TRUE
        WHERE p.id=$1 AND p.owner_id=$2 RETURNING p.*
      ) SELECT ${summary},m.object_key FROM saved p ${readyMedia}`,
      [id, ownerId],
      writeCover,
    );
  }

  private async savePost(sql: string, values: unknown[], writeCover?: WriteCover) {
    const client = await this.pool.connect();
    try {
      if (writeCover) await client.query("BEGIN");
      const { rows } = await client.query(sql, values);
      if (!rows.length) {
        if (writeCover) await client.query("ROLLBACK");
        return null;
      }
      const { object_key, ...fields } = rows[0];
      const post = videoPostSchema.parse(fields);
      if (writeCover) {
        await writeCover(object_key);
        await client.query("COMMIT");
      }
      return post;
    } catch (cause) {
      if (writeCover) await client.query("ROLLBACK").catch(() => undefined);
      throw cause;
    } finally {
      client.release();
    }
  }

  async publish(
    { ownerId, mediaId, title, author, hasPoster, workflow, canvas, updatePostId }: Publication,
    writeCover?: WriteCover,
  ) {
    const stored = canvas
      ? JSON.stringify({ version: 2, legacy: workflow, ...canvas })
      : workflow
        ? JSON.stringify(workflow)
        : null;
    // Explicit updates may never create a post, including after a concurrent withdrawal.
    if (updatePostId) {
      return this.savePost(
        `WITH saved AS (
          UPDATE canvas_video_posts p SET author=$5,title=$4,workflow=$7::jsonb,
            media_id=$3,has_poster=$6 OR (p.has_poster AND p.media_id=$3)
          FROM canvas_media candidate WHERE p.id=$1 AND p.owner_id=$2
            AND candidate.id=$3 AND candidate.owner_id=p.owner_id AND candidate.status='ready'
            AND candidate.kind='video' AND candidate.sha256=p.content_sha256
          RETURNING p.*
        ) SELECT ${summary},m.object_key FROM saved p ${readyMedia}`,
        [updatePostId, ownerId, mediaId, title, author, hasPoster, stored],
        writeCover,
      );
    }
    return this.savePost(
      `WITH saved AS (
     INSERT INTO canvas_video_posts (id,owner_id,media_id,content_sha256,title,author,has_poster,workflow)
     SELECT $1,owner_id,id,sha256,$4,$5,$6,$7::jsonb FROM canvas_media
       WHERE owner_id=$2 AND id=$3 AND status='ready' AND kind='video'
     ON CONFLICT(owner_id,content_sha256) DO UPDATE SET
       media_id=EXCLUDED.media_id,
       title=EXCLUDED.title,author=EXCLUDED.author,workflow=EXCLUDED.workflow,
       has_poster=EXCLUDED.has_poster OR
         (canvas_video_posts.has_poster AND EXCLUDED.media_id=canvas_video_posts.media_id)
     RETURNING *
   ) SELECT ${summary},m.object_key FROM saved p ${readyMedia}`,
      [randomUUID(), ownerId, mediaId, title, author, hasPoster, stored],
      writeCover,
    );
  }

  async list({ ownerId, workflow, limit, offset }: VideoListing) {
    const { rows } = await this.pool.query(
      `SELECT ${summary} FROM canvas_video_posts p ${readyMedia}
   WHERE ($1::text IS NULL OR p.owner_id=$1) AND (NOT $2::boolean OR p.workflow IS NOT NULL)
   ORDER BY p.published_at DESC,p.id DESC LIMIT $3 OFFSET $4`,
      [ownerId ?? null, workflow, limit + 1, offset],
    );
    return {
      posts: rows.slice(0, limit).map((row) => videoPostSchema.parse(row)),
      nextOffset: rows.length > limit ? offset + limit : null,
    };
  }

  async read(id: string) {
    const { rows } = await this.pool.query(
      // Select only the public graph and (optional) old text view. If any asset
      // disappears, never serve a deceptively complete/forkable canvas.
      `SELECT ${summary},
        CASE WHEN p.workflow->>'version'='2' THEN p.workflow->'legacy' ELSE p.workflow END AS workflow,
        CASE WHEN p.workflow->>'version'='2' AND NOT EXISTS (
          SELECT 1 FROM jsonb_each_text(p.workflow->'files') f
          WHERE NOT EXISTS (SELECT 1 FROM canvas_media a WHERE a.id=f.value
              AND a.owner_id=p.owner_id AND a.status='ready')
        ) THEN p.workflow->'snapshot' END AS canvas
        FROM canvas_video_posts p ${readyMedia} WHERE p.id=$1`,
      [id],
    );
    if (!rows.length) return null;
    const row = rows[0];
    return videoPostDetailSchema.parse({
      ...row,
      canvas: row.canvas ?? undefined,
      hasWorkflow: !!(row.canvas || row.workflow),
    });
  }

  async lookupAsset(id: string, revision: string, key: string) {
    const { rows } = await this.pool.query<AssetLocation>(
      `SELECT a.id AS "mediaId",a.owner_id AS "ownerId",a.kind,a.size::float8 AS size,a.project_id AS "projectId",
        EXISTS (SELECT 1 FROM jsonb_array_elements(p.workflow->'snapshot'->'assets') item
          WHERE item->>'key'=$3::text AND item->>'hasPoster'='true') AS "hasPoster"
        FROM canvas_video_posts p ${readyMedia}
        JOIN canvas_media a ON a.owner_id=p.owner_id AND a.status='ready'
          AND a.id=(p.workflow->'files'->>$3::text)
        WHERE p.id=$1 AND p.workflow->>'version'='2' AND p.workflow->'snapshot'->>'revision'=$2`,
      [id, revision, key],
    );
    return rows[0] ?? null;
  }

  async lookup(id: string) {
    const { rows } = await this.pool.query<{ mediaId: string; hasPoster: boolean; size: number }>(
      `SELECT p.media_id AS "mediaId",
    p.has_poster AS "hasPoster",m.size::float8 AS size FROM canvas_video_posts p ${readyMedia} WHERE p.id=$1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async remove(ownerId: string, id: string, workflowOnly: boolean) {
    const operation = workflowOnly
      ? "UPDATE canvas_video_posts SET workflow=NULL"
      : "DELETE FROM canvas_video_posts";
    const result = await this.pool.query(operation + " WHERE owner_id=$1 AND id=$2", [ownerId, id]);
    return result.rowCount === 1;
  }
}
