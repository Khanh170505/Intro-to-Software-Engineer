# CampusShare correctness and contract completion

## Scope authorized on 11/12/2026
Fix all six independently reproduced defects in CampusShare_Retest_2026-12-11/REPORT.md, implement remaining contract items, test both portals and the full backend, then commit and push. Existing Express/PostgreSQL/React workspaces and the two portal sessions remain. No Render deployment is requested in this turn.

## Correctness requirements
- R1: no units/no loans/out-of-period loans contribute zero usage hours; real intervals are clipped to report period and current time.
- R2: replacement may transfer the same request's original root/child reservations to an equivalent kit sharing healthy parts; other requests still conflict and all changes are atomic.
- R3: READY cannot bypass OPEN/IN_REPAIR incidents. Repair completion remains the controlled path; no partial inventory update on refusal.
- R4: report, return, maintenance and schedule mutations use a consistent lock order; concurrent report and return do not deadlock or lose a committed incident/return.
- R5: upload must decode a complete JPEG/PNG/WebP, reject truncated/corrupt/mismatched or oversized images, preserve permissions and photo ownership.
- R6: recommendations expire holds and advance the queue consistently with availability before searching.

## Contract completion
- GET notifications exposes readAt; PATCH /notifications/:id {read:true|false} is student-owner-only, CSRF protected and idempotent. UI shows unread state and permits marking read.
- Lists expose items,total,page,pageSize with validated page/pageSize and stable order. Default page size 20, maximum 100. Full cross-page counts remain accurate; the UI can reach every page. Internal helper consumers that require all rows must not silently truncate.
- PostgreSQL audit_events captures committed business/inventory changes and the authenticated actor in the same transaction; excludes passwords, session tokens and image content. Managers can read/filter paginated history.
- outbox_events persists in-app notifications with unique dedupe keys in the business transaction; immediate delivery retains current behavior, failed delivery remains retryable by maintenance and manager action; concurrent workers do not duplicate notifications. No email/SMS provider is added.

## Architecture choices
Extend the current app. Use an additive migration 008 for notification state, audit, and outbox. Share pagination utilities and a common pager in React. Audit actor uses request AsyncLocalStorage and transaction-local PostgreSQL settings; row triggers capture changes atomically. A small transactional outbox module handles immediate delivery and durable retry. Use a maintained image decoder for validation with explicit resource limits. These are implementation choices within the authorized scope, not new user requirements.

## Validation
Regression tests first: watch each original failure before the production fix. PostgreSQL schemas remain isolated. Retain existing behavior tests and use real image fixtures. Test ownership/CSRF/rollback, page boundaries and totals, unread states, audit actors, failed delivery/restart/concurrent workers, old-data migration/rerun, and all six audit repros. Run full tests, lint, builds, dependency audit, desktop/mobile portal walkthrough; review the final diff before commits/push. No camera hardware, production rollback or load-test claim without evidence.
