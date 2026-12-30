# Decision 3: keep Node

Date: 2026-12-30. Status: accepted.

## Context

Protocol rules, room logic and tests exist in JavaScript and are shared in spirit with the browser.

## Decision

Stay on Node.

## Rejected

Go: a rewrite and two copies of the message rules, to solve a CPU limit the app does not have.

## Cost of this choice

Fewer connections per machine than Go could reach.
