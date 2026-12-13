-- The opaque publication UUID is the only public handle. Deleting the source
-- also removes its publication. No original project or media bytes are stored.
CREATE TABLE IF NOT EXISTS canvas_video_posts (
  id UUID PRIMARY KEY,
  owner_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  -- A cloud project can have its own copy of a personal video. Bind the link
  -- to the latest authorized copy without duplicating the author's work.
  content_sha256 TEXT NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 72),
  author TEXT NOT NULL CHECK (char_length(author) BETWEEN 1 AND 80),
  workflow JSONB CHECK (workflow IS NULL OR jsonb_typeof(workflow) = 'object'),
  has_poster BOOLEAN NOT NULL DEFAULT FALSE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, content_sha256),
  FOREIGN KEY (owner_id, media_id) REFERENCES canvas_media(owner_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS canvas_video_posts_recent ON canvas_video_posts (published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS canvas_video_posts_media ON canvas_video_posts (owner_id, media_id);
CREATE INDEX IF NOT EXISTS canvas_video_posts_author ON canvas_video_posts (owner_id, published_at DESC, id DESC);
ALTER TABLE canvas_video_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE canvas_video_posts FROM PUBLIC;
DO $$
DECLARE browser_role TEXT;
BEGIN
  FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE canvas_video_posts FROM %I', browser_role);
  END LOOP;
END $$;
