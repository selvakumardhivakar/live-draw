-- Checks the rules the schema must enforce. Run with psql -v ON_ERROR_STOP=1 on a migrated database.
CREATE FUNCTION pg_temp.refused(what text, sql text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE sql;
    SET CONSTRAINTS ALL IMMEDIATE;
  EXCEPTION WHEN integrity_constraint_violation OR foreign_key_violation OR unique_violation OR check_violation THEN
    SET CONSTRAINTS ALL DEFERRED;
    RAISE NOTICE 'ok   refused: %', what;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL accepted: %', what;
END $$;

BEGIN;
INSERT INTO liveboard.rooms (id) VALUES ('1'), ('2');
INSERT INTO liveboard.sheets (room_id, id, name, position) VALUES ('1', 'sheet-1', 'A', 1), ('2', 'sheet-1', 'B', 1), ('2', 'only-2', 'C', 2);
UPDATE liveboard.rooms SET current_sheet_id = 'sheet-1';
INSERT INTO liveboard.images (room_id, id, storage_key, mime, bytes, sha256)
  VALUES ('2', '00000000-0000-0000-0000-000000000002', 'r2/a', 'image/png', 10, repeat('a', 64));
INSERT INTO liveboard.items (room_id, sheet_id, id, position, type, data) VALUES
  ('1', 'sheet-1', 'first', 1, 'pen', '{"pts":[0,0]}'), ('1', 'sheet-1', 'last', 2, 'pen', '{"pts":[1,1]}');
INSERT INTO liveboard.items (room_id, sheet_id, id, position, type, data, image_id)
  VALUES ('2', 'only-2', 'pic', 1, 'image', '{"x":0}', '00000000-0000-0000-0000-000000000002');

SELECT pg_temp.refused('bad room id', $q$INSERT INTO liveboard.rooms (id) VALUES ('../x')$q$);
SELECT pg_temp.refused('current sheet from another room', $q$UPDATE liveboard.rooms SET current_sheet_id = 'only-2' WHERE id = '1'$q$);
SELECT pg_temp.refused('item on a sheet of another room', $q$INSERT INTO liveboard.items (room_id, sheet_id, id, position, type, data) VALUES ('1', 'only-2', 'x', 1, 'pen', '{}')$q$);
SELECT pg_temp.refused('image of another room', $q$INSERT INTO liveboard.items (room_id, sheet_id, id, position, type, data, image_id) VALUES ('1', 'sheet-1', 'x', 3, 'image', '{}', '00000000-0000-0000-0000-000000000002')$q$);
SELECT pg_temp.refused('image bytes inside an item', $q$INSERT INTO liveboard.items (room_id, sheet_id, id, position, type, data) VALUES ('1', 'sheet-1', 'x', 3, 'pen', '{"src":"data:image/png;base64,AA"}')$q$);
SELECT pg_temp.refused('unknown item type', $q$INSERT INTO liveboard.items (room_id, sheet_id, id, position, type, data) VALUES ('1', 'sheet-1', 'x', 3, 'script', '{}')$q$);
SELECT pg_temp.refused('deleting an image still in use', $q$DELETE FROM liveboard.images WHERE room_id = '2'$q$);
SELECT pg_temp.refused('deleting the current sheet without switching', $q$DELETE FROM liveboard.sheets WHERE room_id = '1'$q$);

INSERT INTO liveboard.code_runs (room_id, lang, code_hash) VALUES ('1', 'cpp', 'h');
SELECT pg_temp.refused('second running program in a room', $q$INSERT INTO liveboard.code_runs (room_id, lang, code_hash) VALUES ('1', 'python', 'h')$q$);
INSERT INTO liveboard.code_runs (room_id, lang, code_hash) VALUES ('2', 'cpp', 'h');
UPDATE liveboard.code_runs SET finished_at = now(), verdict = 'ok' WHERE room_id = '1';
INSERT INTO liveboard.code_runs (room_id, lang, code_hash) VALUES ('1', 'java', 'h');

-- A split stroke keeps its place in the drawing order.
INSERT INTO liveboard.items (room_id, sheet_id, id, position, type, data) VALUES ('1', 'sheet-1', 'piece', 1.5, 'pen', '{}');
DO $$ BEGIN
  IF (SELECT string_agg(id, ',' ORDER BY position) FROM liveboard.items WHERE room_id = '1') <> 'first,piece,last' THEN
    RAISE EXCEPTION 'FAIL draw order';
  END IF;
END $$;

-- Deleting a room removes everything in it and nothing else.
DELETE FROM liveboard.rooms WHERE id = '2';
SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM liveboard.items WHERE room_id = '2') OR EXISTS (SELECT 1 FROM liveboard.images)
     OR (SELECT count(*) FROM liveboard.items) <> 3 THEN
    RAISE EXCEPTION 'FAIL room delete';
  END IF;
  RAISE NOTICE 'ok   draw order and room delete';
END $$;
ROLLBACK;
