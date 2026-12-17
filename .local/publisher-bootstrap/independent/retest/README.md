# Accord onboarding independent retest

**Passed** at exact commit `3b67e460c78e62cacf08995c4c903f01a584888d` on the fresh standalone production build at port 3164. Used the isolated Firebase tenant and fictional publisher only.

- At 1280×600 and 375×600, keyboard focus reveals Password with 7.64px clearance at the viewport edge. An invalid code returns HTTP 401 and focuses the fully visible alert. Shift+Tab returns to visible Password.
- The five required completion viewports passed visual fit and keyboard focus checks. No axe violations, horizontal overflow, or browser/asset errors were observed in captured states.
- The short phone showed the same generic notice for both email addresses. Only the publisher received an emulator email. A single successful keyboard claim returned HTTP 201, landed in the styled Overview, then reached Team through the keyboard-operated mobile menu and showed the administrator.
- The original review and paired screenshots remain under the parent directory. No real-provider delivery, physical-device, or screen-reader tests occurred during this retest.

See `accord-retest.json` and the matching captures. No tokens were recorded.
