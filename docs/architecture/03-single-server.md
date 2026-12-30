# 3. Option: one Node (or Go) server with a database

A stepping stone to [the chosen design](04-portable-docker.md).

```mermaid
flowchart LR
  b[Browsers] <-->|WebSocket| s[One Node server]
  s --> d[(SQLite or Postgres)]
  s --> f[Images: disk or object storage]
  s --> c[OnlineCompiler.io]
```

| Choice | Keep in mind |
| --- | --- |
| Node | Reuses `protocol.js`, `room-core.js` and the tests. `dev.js` is nearly this already. |
| Go | More connections per machine, but the server is rewritten and message rules live in two languages. The current problems are data volume, not CPU. |
| SQLite | Nothing extra to run. Off-machine backups are on you. |
| Postgres | Managed backups, accounts, more than one server. |

Removes the 10 MB save limit, idle-socket billing, forced 300 s disconnects, 7-day expiry and
split room state. It does not by itself stop whole-board saves, false `ack`s or images inside
the board. HTTPS, restarts, updates, backups and monitoring become your job.
