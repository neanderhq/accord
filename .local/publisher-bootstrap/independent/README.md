# Independent Accord publisher onboarding review

**Failed pending two short-view keyboard issues.** Tested the production build at `7c28465561068d58ddc16b0aad6e9234e38a23e4`. Compared the existing login design with the paired baseline images under `../before`. Five viewports were used in Chromium with reduced motion: 1440×900, 820×900, 375×812, 1280×600, and 375×600.

Onboarding request and real Firebase completion focused the heading. The next Tab reached Email and Company name respectively. Back to sign in returned focus to Welcome back in the tested sent flows. The same generic notice was returned for both a mistaken address and the publisher address, with only the authorized publisher receiving a fixture message. The real local link carried the expected application continuation. A keyboard-only completion at 375×600 returned HTTP 201 and opened the Overview at the normal workspace origin.

The full contents remained available with natural vertical scrolling at shorter sizes. No horizontal overflow, browser errors, or axe violations were observed in captured states. After the normal five-request limit, additional generic-message submissions stopped. The actual generic sent state was verified at 1440×900 and 820×900. Remaining sizes covered fresh request, real completion and invalid states. The invalid state was produced once and resized across all five sizes after correcting a test selector that had also matched Next.js's standard route announcer.

## Findings

- **Low** at 1280×600 and 375×600. The browser scrolls the newly focused Password input to the viewport edge rather than reserving space for its focus ring. At 375×600 the field bottom is y=600.36 and the lower ring is clipped. The next forward Tab reaches the visible create action. See `375x600-tab-3.png` and `accord-completion-focus.json`.
- **Medium** at 375×600. Pressing Enter from Password with an invalid fixture code renders the error completely below the viewport (y=620–708) with zero scroll; focus stays on Password. Sighted keyboard users get no visible feedback until they scroll. Reveal the error while preserving a logical focus position. See `375x600-invalid-keyboard-initial.png` and `accord-short-phone-error.json`.

No tracked source changed. Only the isolated fixture database was used for setup. No tokens were retained in the screenshots or reports.
