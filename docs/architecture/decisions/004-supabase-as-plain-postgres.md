# Decision 4: Supabase only as plain Postgres

Date: 2026-12-30. Status: accepted.

## Context

The owner is happy to start on Supabase but wants to move later.

## Decision

Use standard SQL, migrations and `DATABASE_URL`. No Supabase client library, Auth or Realtime.

## Rejected

Using the whole Supabase platform.

## Cost of this choice

Login and live delivery have to be built here.
