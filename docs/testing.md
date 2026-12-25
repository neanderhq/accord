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
