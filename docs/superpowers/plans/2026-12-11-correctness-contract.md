# CampusShare correctness and contract completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Resolve six verified defects and complete notification state, paging, audit and durable in-app notification delivery, then verify and push.
**Architecture:** Extend existing modules; isolate parallel bug fixes by file ownership. Integrate shared paging and additive migration after those edits. Keep current APIs and portal roles compatible while adding metadata and controls.
**Tech Stack:** Node 22+, Express 5, PostgreSQL, React/Vite; image decoder selected after checking current supported API.
**Spec:** `docs/superpowers/specs/2026-12-11-correctness-contract-design.md`

## Global Constraints
- Keep one-CLB scope, authenticated API/CSRF and existing waitlist/QR/renewal workflows.
- Preserve user .env and real databases; only temporary databases for verification.
- Agents do not commit/push. Root verifies the final combined tree and performs authorized Git operations.

## Review Focus
- Empty or disjoint reporting intervals must yield zero hours (Task 1).
- Shared kit components and concurrent mutation must retain other requests' reservations (Task 2).
- Truncated/corrupt image payloads and decompression limits must be checked by decoding (Task 3).
- Empty/out-of-range pages and unread counts must not hide records or other owners' data (Task 4).
- Failed notification delivery must survive rollback boundaries/restart and multiple workers (Task 5).

### Task 1: Analytics and recommendation consistency
Files: backend/src/reports.js, backend/src/recommendations.js; new backend/test/report-regressions.test.js.
- [x] Add independent regressions from AUDIT-04/AUDIT-06, plus empty/no-unit/disjoint intervals.
- [x] Run against current code and observe expected failures.
- [x] Filter real loans in duration aggregate; run shared maintenance before recommendation lookup.
- [x] Run affected analytics/upgrades tests and record result.

### Task 2: Kit replacement, incident state and lock ordering
Files: backend/src/borrowing/pickup-recovery.js, backend/src/catalog.js, backend/src/incidents.js; new backend/test/workflow-regressions.test.js.
- [x] Reproduce AUDIT-02/AUDIT-03 and report/return 40P01 using deterministic real-lock tests.
- [x] Exclude own root/children when transferring reservations; reject READY with unresolved incidents; coordinate scheduling locks before incident row locks.
- [x] Verify no partial edits, foreign holds remain blocked, all incident outcomes are durable, and existing kit/repair/recovery tests pass.

### Task 3: Real image validation
Files: backend/src/loans/inspection-photos.js, backend/package.json, package-lock.json; new backend/test/photo-validation.test.js and genuine test fixtures.
- [x] Add truncated PNG/JPEG/WebP, corrupt data, MIME mismatch, file/pixel limits and genuine supported-image cases; observe RED.
- [x] Validate with complete decode and explicit resource limits; keep photo ownership/CSRF/storage rules.
- [x] Replace preexisting fake header-only fixtures with real images without weakening business assertions; run all photo-related tests.

### Task 4: Read state and list pagination
Files: new backend/src/pagination.js, shared/ui/Pagination.jsx; existing list routers/helpers and list UI components; new backend/test/notification-pagination.test.js.
Interfaces: pagination(query,defaultSize=20) -> {page,pageSize,limit,offset}; paginatedQuery(db,query,params,paging) -> {items,total,page,pageSize}; complete internal list helpers remain separate from paginated HTTP responses; pager receives {page,pageSize,total,onPage}.
- [x] Write owner/CSRF/read-idempotency tests and validated boundary/page/total tests for all main lists; watch missing routes/metadata fail.
- [x] Implement shared paging and read endpoints; add UI controls, unread counts and independent paging for requests versus notices.
- [x] Verify list filters/counts use correct full totals and internal QR/return/report consumers remain complete.

### Task 5: Audit and transactional outbox
Files: backend/migrations/008_operations.sql; new backend/src/operations/{context,outbox,routes}.js; backend/src/db/db.js, app.js, auth/auth.js, notification producers, maintenance; admin/src/Operations.jsx; new backend/test/operations.test.js.
Interfaces: actorContext(next), setActor(id), currentActor(); queueNotification(client,event), runOutbox(pool,now), paginated manager audit/outbox endpoints.
- [x] Add failing schema/actor/rollback/retry/restart/deduplication/concurrent-worker tests.
- [x] Add migration and audit triggers; set actor within DB transactions, wrap remaining standalone business writes.
- [x] Queue notifications atomically, deliver immediately with savepoint isolation, persist retry metadata and dispatch in background; manager may inspect/retry pending delivery.
- [x] Expose paginated manager history, verify legacy migrations and no sensitive payloads.

### Task 6: Final integration, documentation and Git
- [x] Run complete test suite, all six external repros (update concurrency assertion to success), lint, builds, npm audit, and test old-to-new schema migration.
- [x] Walk both portals through booking/QR/renewal/return/incidents/new notices/pagination/audit/outbox; desktop and 390px; retry failures. Cover waitlist/policy and other boundary workflows through API integration tests.
- [x] Fresh review of final diff, fix confirmed important findings with RED->GREEN, rerun affected checks.
- [x] Update user docs and exact verification ledger; commit coherent changes, push without force, wait for GitHub CI, sync/verify remote SHA.
