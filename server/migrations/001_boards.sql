-- Rooms, sheets, images and items. Plain PostgreSQL 15+, no extensions.
-- Everything lives in its own schema: Supabase serves `public` over its web API.
BEGIN;

CREATE SCHEMA liveboard;

CREATE TABLE liveboard.schema_migrations (
  version    integer     PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE liveboard.rooms (
  id               text        PRIMARY KEY CHECK (id = 'main' OR id ~ '^[0-9]{1,12}$'),
  rev              bigint      NOT NULL DEFAULT 0 CHECK (rev >= 0),
  -- Raised on every teacher takeover; writes from an older teacher are refused.
  teacher_epoch    bigint      NOT NULL DEFAULT 0,
  current_sheet_id text,
  background       text        NOT NULL DEFAULT 'gray'
                   CHECK (background IN ('white', 'gray', 'dustyblue', 'dustygreen', 'black')),
  code_open        boolean     NOT NULL DEFAULT false,
  code_lang        text        NOT NULL DEFAULT 'cpp' CHECK (code_lang IN ('cpp', 'java', 'python')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE liveboard.sheets (
  room_id    text        NOT NULL REFERENCES liveboard.rooms (id) ON DELETE CASCADE,
  -- Chosen by the browser, so only unique inside its room.
  id         text        NOT NULL CHECK (char_length(id) BETWEEN 1 AND 80),
  name       text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  position   numeric     NOT NULL,
  view       jsonb       CHECK (jsonb_typeof(view) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, id)
);

ALTER TABLE liveboard.rooms
  ADD CONSTRAINT rooms_current_sheet
  FOREIGN KEY (id, current_sheet_id) REFERENCES liveboard.sheets (room_id, id)
  DEFERRABLE INITIALLY DEFERRED;

-- The file itself is in object storage; only its description is here.
CREATE TABLE liveboard.images (
  room_id     text        NOT NULL REFERENCES liveboard.rooms (id) ON DELETE CASCADE,
  id          uuid        NOT NULL DEFAULT gen_random_uuid(),
  storage_key text        NOT NULL UNIQUE,
  mime        text        NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  bytes       integer     NOT NULL CHECK (bytes BETWEEN 1 AND 5000000),
  sha256      text        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, id),
  UNIQUE (room_id, sha256)
);

CREATE TABLE liveboard.items (
  room_id    text        NOT NULL,
  sheet_id   text        NOT NULL,
  id         text        NOT NULL CHECK (char_length(id) BETWEEN 1 AND 80),
  -- Drawing order. numeric lets a split stroke be placed between neighbours without renumbering.
  position   numeric     NOT NULL,
  type       text        NOT NULL CHECK (type IN (
               'pen', 'marker', 'eraser', 'supereraser', 'redlaser',
               'line', 'arrow', 'rect', 'ellipse', 'text', 'image')),
  -- All other item fields, exactly as the browser names them.
  data       jsonb       NOT NULL CHECK (jsonb_typeof(data) = 'object'
               AND NOT data ?| ARRAY['id', 'type', 'src']
               AND octet_length(data::text) <= 2000000),
  image_id   uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, sheet_id, id),
  FOREIGN KEY (room_id, sheet_id) REFERENCES liveboard.sheets (room_id, id) ON DELETE CASCADE,
  -- Includes room_id, so an item can never show another room's image.
  FOREIGN KEY (room_id, image_id) REFERENCES liveboard.images (room_id, id),
  CHECK ((type = 'image') = (image_id IS NOT NULL))
);

CREATE INDEX items_draw_order ON liveboard.items (room_id, sheet_id, position);
CREATE INDEX items_image ON liveboard.items (room_id, image_id) WHERE image_id IS NOT NULL;

INSERT INTO liveboard.schema_migrations (version) VALUES (1);
COMMIT;
