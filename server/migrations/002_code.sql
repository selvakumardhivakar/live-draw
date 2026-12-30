-- Code documents and run history.
BEGIN;

CREATE TABLE liveboard.code_docs (
  room_id    text        NOT NULL REFERENCES liveboard.rooms (id) ON DELETE CASCADE,
  lang       text        NOT NULL CHECK (lang IN ('cpp', 'java', 'python')),
  body       text        NOT NULL DEFAULT '' CHECK (char_length(body) <= 200000),
  stdin      text        NOT NULL DEFAULT '' CHECK (char_length(stdin) <= 16384),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, lang)
);

CREATE TABLE liveboard.code_runs (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id     text        NOT NULL REFERENCES liveboard.rooms (id) ON DELETE CASCADE,
  lang        text        NOT NULL CHECK (lang IN ('cpp', 'java', 'python')),
  code_hash   text        NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  -- NULL while running.
  finished_at timestamptz,
  verdict     text        CHECK (verdict IN ('ok', 'compile_error', 'runtime_error', 'timeout', 'error', 'cancelled')),
  stdout      text        NOT NULL DEFAULT '' CHECK (char_length(stdout) <= 32768),
  stderr      text        NOT NULL DEFAULT '' CHECK (char_length(stderr) <= 32768),
  message     text        NOT NULL DEFAULT '' CHECK (char_length(message) <= 1000),
  exit_code   integer,
  time_ms     integer     CHECK (time_ms >= 0),
  memory_kb   integer     CHECK (memory_kb >= 0),
  truncated   boolean     NOT NULL DEFAULT false,
  CHECK ((finished_at IS NULL) = (verdict IS NULL))
);

-- One running program per room, enforced across every app instance.
CREATE UNIQUE INDEX code_runs_one_active ON liveboard.code_runs (room_id) WHERE finished_at IS NULL;
CREATE INDEX code_runs_recent ON liveboard.code_runs (room_id, started_at DESC);

INSERT INTO liveboard.schema_migrations (version) VALUES (2);
COMMIT;
