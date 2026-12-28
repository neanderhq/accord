# Source provenance

Accord was built by Ibrahim Abdelrahman using Neander. This repository begins with a file snapshot from Neander-managed project `proj_50477744bb2b`, commit `098df1bec55fd992fd6ac0f5b9ffd067ca11b69c`, used by the latest delivered live app `team-esignature-wdny.apps.neander.ai` on 22 November 2026. The platform-verified deployment was `dep_f24086a0c0e473699bdfa1a5fc3be6ff` / revision `team-esignature-wdny-00018-jln`.

The source includes the Active/Archived/Deleted envelope UI and matching CSV visibility filter. Upstream Git history, production records, customer documents, actual signing evidence, private credentials and external scheduler jobs are not imported. Delivery-specific acceptance notes were removed before the first commit.

Accord is inspired by DocuSign workflows and is not affiliated with DocuSign. Existing third-party foundation notices are retained in `public/neander-foundation-LICENSE.txt`.

Typed signatures use the unmodified font Mr De Haviland by Alejandro Paul from [Google Fonts](https://fonts.google.com/specimen/Mr+De+Haviland), under the SIL Open Font License 1.1 in `public/fonts/MrDeHaviland-OFL.txt`. The font is embedded in the signed PDFs. `lib/script-font.ts` holds its glyph measurements; update both together.
