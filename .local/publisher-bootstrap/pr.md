## Change

Accord verifies the first Neander publisher through a managed email sign-in link before opening the company. The claim creates the company and first admin in one transaction. Returning staff continue to use their existing sign-in flow.

## Verification

- `pnpm verify` passed (72 unit tests and the production build).
- `pnpm test:integration` passed against fresh PostgreSQL and the official Firebase Auth emulator (21 existing workflow checks and one first-admin integration test, including competing claims and rollback).
- Independent browser review is in progress. The hosted check remains pending the shared Neander staging deployment and a verified publisher inbox.

Tracks neanderhq/clone-lab#408. Depends on neanderhq/neander_backend#3019.
