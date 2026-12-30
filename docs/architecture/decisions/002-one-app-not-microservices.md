# Decision 2: one app, with the code runner separate

Date: 2026-12-30. Status: accepted.

## Context

One developer and classroom-sized load.

## Decision

One Node codebase with clear module boundaries. Only the code runner is a separate service, because it runs untrusted code.

## Rejected

Microservices: network failures and deployment work with no present benefit.

## Cost of this choice

Parts cannot be scaled separately until they are split.
