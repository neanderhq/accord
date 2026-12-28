# Neander E-Signatures

A DocuSign-inspired e-signature workspace built by Ibrahim Abdelrahman with [Neander](https://neander.ai).

![Neander E-Signatures workspace](.neander/screenshots/cover.png)

Upload PDFs, place signature/initial/name/text/checkbox/date fields, route to signers sequentially or in parallel, and track each envelope. Neander E-Signatures includes company roles, contacts, reusable document templates, archived/deleted views, CSV exports, signed PDFs and SHA-256 evidence receipts. Signers use a secure link without creating an account.

This is a Next.js e-signature template for Neander. Using it in Neander seeds a normal project from a registered source revision with fresh Git history. Normal Publish deploys the app, migrations and fictional sample data; subsequent code changes and republishing follow the regular project workflow. Template updates do not overwrite existing projects.

Neander E-Signatures is not affiliated with DocuSign. [Source provenance](docs/source-provenance.md) identifies the delivered project/revision, including the archived-filter/export fix. No customer records, documents, private accounts, actual signing evidence or provider credentials are included.

## Start a company in Neander

From Neander E-Signatures sign-in, choose **Set up a new company**. Enter the email you used to publish in Neander. Open the sign-in link, name your company and create your admin password. The first verified administrator can send envelopes and invite staff. An intended signer opens the separate signing link and needs only the access assigned to that envelope.

Existing Neander E-Signatures staff can choose **Set up staff sign-in** with their current workspace email, verify it and sign in. Neander E-Signatures links their staff record and preserves company roles, documents and activity. Previous local passwords do not become managed credentials. Use **Forgot password?** thereafter.

## Runtime and local verification

The production recipe is `.neander/compose.yaml`. Neander provisions its PostgreSQL connection and migrations, the Firebase tenant, SES sender and configuration set, and the managed scheduler’s group and callback function. The web app retains its durable outbox. Settings shows pending, provider accepted, retryable, failed and uncertain outcomes. Provider acceptance is distinct from inbox arrival. Existing outbox encryption uses the stable generated secret and application links use Neander’s provisioned origin.

Local and CI verification require Node 24.22.3, pnpm 11.18.0 and a disposable PostgreSQL database. Use `pnpm db:migrate`, `pnpm verify` and `pnpm test:integration`. The integration runner starts the official isolated Firebase Auth emulator. Use `pnpm db:seed` for the fictional Northstar Studio data. This creates sample records without installing staff credentials. The production verifier creates the corresponding native accounts only in its disposable emulator. Repeating the seed preserves sample edits.

The goal is company signing on Neander. [Operations](docs/operations.md) describes the deployment and migration boundary.

## Document conversion limits

PDF uploads preserve the supplied presentation. Web, mail and page links stay; form entries and comments become part of the page, and the uploaded file is kept beside that copy. PDFs with a password, scripts, actions that start by themselves, embedded files, XFA forms or an existing digital signature are refused. DOCX is converted to A4 PDF with basic paragraphs/headings, table grids and column widths, horizontal cell spans, list text and explicit page breaks.

DOCX does **not** reproduce images/charts/shapes/text boxes; headers/footers/footnotes; bold/italic/underline, fonts, sizes or colours; paragraph alignment/custom indentation; row-merged cells; multiple columns/comments; clickable links (text only); or exact pagination apart from explicit breaks. Use a PDF exported from Word when presentation must be preserved.

Unsupported non-Western scripts, unaccepted tracked deletions, embedded objects and files over **8 MB or 50 pages** are refused. Western European accented signing text is supported; other scripts are refused when the PDF fonts cannot render them. These limits are part of the delivered product, not full Word fidelity.

Neander E-Signatures records consent, timestamps, signatures and digests, but has no certification against legal e-signature standards. The deployment owner is responsible for its use and compliance requirements.

## Verify changes

```sh
pnpm check
pnpm test
pnpm build
```

Run `pnpm test:integration` only against a separately migrated disposable PostgreSQL database with `TEAM_ESIGN_DEV_DATABASE=1`. The original suite creates synthetic fixtures and checks real password sessions, company/role boundaries, both signing routes, evidence integrity, templates, jobs, lifecycle and setup. It does not use the delivered client database. A recovery drill is available via `pnpm recovery:verify`; its documented development restrictions apply.

`pnpm test:template` requires the shared verifier's disposable database, built `NEANDER_TEMPLATE_IMAGE` and generated environment. It checks real browser login/PDF rendering, seeded content, archived-filter CSV behavior, permissions, retry-preserving seeding and edit persistence across a container restart.

Public GitHub CI runs app tests/integration and native Linux/amd64 image verification without cloud credentials. Neander's existing private publisher additionally verifies the exact committed source and publishes images/catalog metadata. Private publishing tooling is not in this repository. See [verification scope](docs/team-esignature-status.md).

## Screenshots

![Archived envelopes](.neander/screenshots/archived.png)
![Agreement composer](.neander/screenshots/agreement.png)

## License

MIT. Third-party UI foundation notices remain in [public/neander-foundation-LICENSE.txt](public/neander-foundation-LICENSE.txt).

## Security

See [SECURITY.md](SECURITY.md) for private vulnerability reporting and the automated security checks.

## Contributing and checks

Use the pinned tools in `mise.toml`. Run `pnpm verify` for source validation;
see [development setup](docs/development.md) and [verification coverage](docs/testing.md)
for production-image tests and CI. Work through a feature branch and PR; preserve
the existing application, deployment recipe, fictional seeds and MIT license.
