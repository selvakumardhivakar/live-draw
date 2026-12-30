# Decision 1: own the stack and keep it portable

Date: 2026-12-30. Status: accepted.

## Context

The owner wants to build and run every piece, be able to move to AWS or Azure, and use the project to show DevOps and architecture skill.

## Decision

Run everything in Docker behind standard interfaces. Define infrastructure in Terraform.

## Rejected

Cloudflare Durable Objects (ties the server to one platform), hosted messaging and collaboration services.

## Cost of this choice

More to build and operate: HTTPS, backups, monitoring, upgrades.
