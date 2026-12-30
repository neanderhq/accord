# Verification

Run `pnpm verify` after [development setup](development.md). This preserves the
existing app tests and build, and adds the common repository policy check.
TypeScript is the existing static gate; this migration does not introduce a new lint ruleset.

## CI gates

- **policy** checks repository identity/files, runtime pins, immutable action pins,
  read-only permissions and the production verification entry point.
- **app** runs the source checks and existing app-specific assertions.
- **Runtime security** (the `production` job) builds the real Docker image,
  scans it with checksum-verified Trivy, initializes a disposable PostgreSQL
  service and runs `pnpm test:production`. The alias preserves `test:template`.
- **Dependency audit**, **Dependency review** and GitHub CodeQL remain required.
  Runtime and dependency scans also run daily. Existing additional deployment
  checks remain in their separate workflow where present.

## Production smoke coverage

Signing workspace/login, fictional PDFs, archive/CSV workflows, role checks, seed preservation and edit persistence after restart. PostgreSQL integration tests remain in the app CI job.

CI supplies only fictional credentials and an isolated local PostgreSQL service.
`DATABASE_URL` and `NEANDER_TEMPLATE_TEST_DATABASE_URL` must identify the same
explicitly disposable database. Build the image and apply the existing recipe's
migration/seed commands before invoking the smoke suite. `.github/workflows/check.yml`
is the executable setup reference; test credentials there are CI fixtures.
The suite starts/stops its own local app container and writes synthetic records.
Never copy these commands onto an existing customer database.

## Your account and the company's logo

`tests/settings.browser.mjs` changes a name, a picture, email choices and the logo with fictional responses.
`tests/integration.test.ts` checks that only colleagues read a person's picture, that the logo is public because
emails, invitations and signing links are opened without a sign-in, that an email the owner turned off is not
queued, and that a new password ends every session.

## Gallery verification

With the locked dependencies and Playwright Chromium already available, run
`pnpm gallery` from a clean checkout on the Ubuntu capture runner. It builds
and serves the standalone app on loopback. Playwright supplies fictional
responses to the app's browser API calls and uses the app's own UI, PDF renderer,
and download verification. It needs no PostgreSQL instance, sign-in credentials
or email provider. It writes the cover and six ordered views to the paths in
`.neander/template.yaml`.

Run `pnpm gallery --verify` to compare decoded pixels in two fresh app and
browser sessions without writing images. This also checks that each image is
1600 × 1050, depicts the expected view and has distinct pixels. Project checks
exports the verified PNGs as the `accord-gallery` artifact, then checks the
capture order against the manifest and requires every declared file in the
checkout. Review the hosted captures in manifest order and include all seven PNGs
in the same application PR before approval. Verify the pinned release revision
and its public assets before reporting staging or production success.

Passing this CI establishes the assertions in the existing suites, not complete
product acceptance, physical-device/mobile coverage, managed Neon/Cloud Run
deployment, real email delivery or the desktop Neander Publish path. Keep the
README's product-specific limitations. Add regression tests for behavior changes;
do not replace real app checks with boilerplate-only assertions.

## Drawn signature orientation (#578)

`pnpm test` renders PDFs with PDF.js and its locked optional `@napi-rs/canvas`
dependency. The asymmetric fictional signatures and initials are compared with
independent screen-coordinate SVG rasters, over whole pages and each field, at
0/90/180/270 degrees with crop offsets. Comparisons allow one PDF point for
anti-aliasing and require over 98% coverage in both directions. Negative controls
reject mirrors, displaced/missing marks and swapped people; typed marks also
retain their orientation and field bounds.

`pnpm test:integration` additionally completes two sequential recipients through
the consent/submit handlers across two PDFs and four pages, then checks both
people's marks in the completion downloads. Use only the isolated database
described above. These checks do not exercise browser pointer input or establish
reproduction of the original reporter's browser/device incident.

## Managed session timezone regressions

New staff sessions store authentication and expiry instants as `timestamptz`.
Migration `0014_session_instants` adds nullable columns without converting or
rewriting historical timestamps, identities or evidence. Sessions without these
instants require a fresh managed login after rollout; their ambiguous timestamps
are never guessed. Apply migrations before deploying the updated app.

Run the full integration entry point on a fresh disposable database for each
app/database timezone pair, including `Asia/Kolkata`/`UTC`,
`UTC`/`Asia/Kolkata` and `America/Los_Angeles`/`UTC`. Set the app's `TZ` and
the disposable database's `TimeZone` independently; the runner prints both.
The session regression covers fresh login, the eight-hour lifetime, expiry,
legacy-session rejection, Firebase revocation and renewed login. Existing PDF
orientation and placement checks still run in each full suite.

The production smoke suite keeps browser/emulator configuration on loopback.
Its mounted test transport maps only demo-project Firebase REST calls to the
same official emulator host used by the Admin SDK, including Docker Desktop's
host address on macOS. This does not relax the application's emulator guards.
Setup failures report only HTTP status and a bounded public error code, never
response bodies, sign-in links or cookies. Deliberate transport failures must
return `503 AUTH_PROVIDER_UNAVAILABLE` without creating setup records.
