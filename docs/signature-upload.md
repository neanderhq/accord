# Signature image uploads (#580)

The existing signature/initials dialog offers Type, Draw and Upload. Upload accepts
PNG or JPEG files of **at most 128 KiB (131,072 bytes)** and **2048 × 2048 pixels**.
These limits appear before the chooser opens. An oversized file is refused with:
“This file is too large. Choose a PNG or JPEG up to 128 KiB (131,072 bytes).”
Selection prepares a local preview; only **Use this signature** (or **Use these
initials**) changes document answers. Cancel, Close and Escape discard unapplied
changes and restore field focus. Replacing an applied mark updates already-filled
fields of that kind through the existing signing flow. Empty, loading and error
states remain inside the dialog; a failed replacement does not change the document.

The browser checks byte signatures and dimensions before decoding, converts JPEG
orientation to upright pixels, strips metadata and reduces the picture to a
non-interlaced RGB/RGBA PNG at most 512 × 512 pixels and **3 KiB**. It progressively
reduces resolution to meet this budget; the preview shows the resulting image.
Very detailed pictures that cannot fit are refused with an instruction to choose
a simpler signature. No SVG, external URL or original JPEG is stored or embedded.
The server independently validates normalized PNG chunk bounds, checksums,
dimensions, bounded decompressed scanlines and signature/initials field eligibility.

The existing answer JSON stores `image:v1:data:image/png;base64,…`. No schema
migration or evidence rewrite is needed. Both browser and PDF use the same centered,
aspect-preserving fit with three-point insets; PDF placement follows displayed page
rotation and the existing crop coordinates. New consent events record
`electronic-consent-v2` and mention uploaded marks; existing consent rows and
completion evidence remain immutable. Submit hashes and retry keys are unchanged.

There can be 200 fields. Each stored image uses at most 4096 base64 characters plus
its prefix, field key and JSON punctuation, so even 200 maximum-sized image answers
fit below the existing **1 MiB** submit body limit. Mixed answers that exceed the cap
are explicitly refused in the browser before sending, preserving all answers.

## Focused checks

Use the pinned Node 24.22.3 and pnpm 11.18.0:

```sh
pnpm check
node --import tsx --test --test-name-pattern='uploaded|drawn|typed signatures|signing|consent' tests/unit.test.ts
node tests/signature-upload.browser.mjs
```

The browser entry point bundles the real signing components, fonts and styles in
memory and runs the existing fictional signing harness. It opens no listening
server, database or external service. It blocks unknown API/external requests.
It covers 1440 × 960, 1280 × 800, 390 × 960 and 320 × 960, keyboard file selection,
loading, invalid content/dimensions, the file-size boundary, preview before explicit
apply, cancellation, replacement, repeated fields, uploaded initials retained alongside typed/drawn signatures and submission. An optional
`SHOTS` directory receives preview screenshots. An optional argument selects other
existing signer checks, e.g. `node tests/signature-upload.browser.mjs 'a filled signature'`.
This verifies components in Chromium, not Next HTTP routing or managed deployment.

The new isolated integration regression in `tests/integration.test.ts` covers real
consent/submit handlers, invalid-image rejection, JSON persistence, idempotent retries,
completion and immutable originals. Run `pnpm test:integration` only with an explicitly
disposable migrated PostgreSQL database and `TEAM_ESIGN_DEV_DATABASE=1`; its runner
starts the official Firebase emulator. Production image, CI, managed Neon/Cloud Run
and desktop Neander Publish checks remain separate.

## Ordinary managed-browser preview

Playwright's test routes exist only in its own browser context. A normal tab cannot
use `/sign/fictional-signing-token` directly. Instead, the parent can launch the
opt-in loopback proxy below. It returns fictional signer API/PDF responses and
**never forwards API requests or writes to the app**. Finish deliberately reports
“This is a fictional preview. Nothing is submitted or saved.” No database is needed.

Both processes use this checkout as their working directory. Launch only when
requested by the parent; neither is started by the focused browser check:

- App executable: `pnpm`; args: `dev --port 56327`.
- Fixture executable: `node`; args: `scripts/signature-preview.mjs`.
- Working directory: `/Users/sourabh/checkouts/accord-neander-worktrees/wonder-solace-raven`.
- Open: `http://127.0.0.1:56328/sign/fictional-signature-upload`.
- Download the fictional test image: `http://127.0.0.1:56328/fixture-signature.png`.

`ACCORD_SIGNATURE_APP_ORIGIN` and `ACCORD_SIGNATURE_FIXTURE_PORT` can select other
unused loopback ports. The parent should use its managed preview tool for a desktop
HTTP smoke check against the current chat's app, then open the fixture URL and
exercise Upload, Cancel, Use and oversized-file rejection. This worker does not
manage the preview server, commit, push or publish.

The upload controls reuse the dialog, tab, button and paper-preview components;
no shared styles were changed. New text is 14 px. Token contrast on white is
17.93:1 for helper/empty/loading/chooser text, 4.83:1 for error text and 5.17:1 for
the primary action; the existing inactive tabs have 4.56:1 against their grey
surface. The new helper text uses the foreground token to exceed 5:1. Other
workspace/settings/navigation refinement checklist items are not applicable.
