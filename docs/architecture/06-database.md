# 6. Database design

**Status: draft for review.** The app does not use it yet.

Migrations: [`001_boards.sql`](../../server/migrations/001_boards.sql),
[`002_code.sql`](../../server/migrations/002_code.sql). Checks:
[`tests/db/schema.sql`](../../tests/db/schema.sql).

```mermaid
erDiagram
  rooms ||--o{ sheets : has
  sheets ||--o{ items : has
  rooms ||--o{ images : owns
  images |o--o{ items : "shown by"
  rooms ||--o{ code_docs : has
  rooms ||--o{ code_runs : has
```

| Table | One row per | Replaces |
| --- | --- | --- |
| `rooms` | room | `rev`, `cur`, `bg`, code open/language |
| `sheets` | sheet | `sheets[]` |
| `items` | stroke, shape, text or image | `sheets[].items[]` |
| `images` | uploaded file | base64 `src` inside items |
| `code_docs` | room and language | `code.docs`, `code.io[].stdin` |
| `code_runs` | program run | `code.io[].result` (latest row), in-memory run lock and rate limit |

## Choices

| Choice | Why |
| --- | --- |
| Item fields in `jsonb` | The browser adds fields often; only identity, order, type and image are queried or constrained. |
| Keys start with `room_id` | Room isolation is enforced by the database, and rows of a room sit together in indexes. |
| `numeric` positions | A split stroke goes between its neighbours without renumbering. |
| `teacher_epoch` | A replaced teacher on another instance cannot write. |
| Unique index on unfinished runs | One run per room across all instances. |
| Own schema `liveboard` | Keeps tables off Supabase's web API. Also check that the schema is not listed as exposed. |
| No expiry | Boards are kept until deleted. |

## How messages become writes

Each write is one transaction. `ack` is sent only after it commits.

```sql
BEGIN;
-- Locks the room and refuses a replaced teacher. Zero rows means: roll back.
UPDATE liveboard.rooms SET rev = greatest($rev, rev + 1), updated_at = now()
 WHERE id = $room AND teacher_epoch = $epoch RETURNING rev;
-- ... the change ...
COMMIT;
```

| Message | Change |
| --- | --- |
| `add` | insert one item at the last position plus 1 |
| `update` | update one item |
| `remove` | delete one item |
| `items` | compare with stored rows; insert, update and delete only the differences |
| `init` | the same comparison for every sheet |
| `sheet-new` / `-rename` / `-del` / `-cur` | one change to `sheets` or `rooms` |
| `background`, `code-open`, `code-lang` | update `rooms` |
| `code`, `code-stdin` | upsert `code_docs` |
| `code-run` | insert `code_runs`; a unique violation means one is already running |
| `view` | update `sheets.view`, at most every few seconds, without raising `rev` |

No protocol change is needed: the storage adapter does the comparing.

## Work the adapter must do

- Turn `src` data URLs into files in object storage (same file stored once per room), and back
  into URLs on load. Old `data:` images keep working during the change.
- Remove NUL characters; Postgres cannot store them in `text` or `jsonb`.
- Give an id to any item that lacks one.
- Close runs left unfinished by a crashed instance before starting a new one.
- Delete image files no item refers to, after a delay so undo still works.

## Running the migrations

Applied in number order, each in one transaction, recorded in `liveboard.schema_migrations`.
They only move forward; a mistake is fixed by a new migration. The runner that skips applied
versions comes with stage 1.

## Questions for review

1. Should deleted sheets be recoverable (BUGS.md B17)? That adds `deleted_at` to `sheets`.
2. Will students draw or type? Then items need an author, and permissions need a design.
3. Accounts and private rooms are left out; today's single teacher password stays.
4. How long should run history be kept?
