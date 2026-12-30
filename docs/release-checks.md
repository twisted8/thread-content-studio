# Release checks — v1.1.0

Validated locally on macOS with Node.js 22.22.3 and Codex CLI 0.174.0.

- JavaScript syntax validation and 124 unit/API tests: passed.
- Seven isolated browser suites: writing/editor, Production Log scrolling, sample guide, strategy, approved style learning, results/history, and publishing recovery: passed.
- Browser checks include clipboard/TXT export, revision conflicts, undo/restore, responsive widths 320–1440, upload/cancel/reorder, partial/uncertain publishing reconciliation, token-free responses and JS errors.
- Real Codex using ChatGPT sign-in: angle → continuous draft → split into four posts, saved as three versions, passed in a temporary empty store. No Threads call was made.
- App lifecycle: detached start, reopen without duplicate process, save, snapshot backup, stop, restart and persistence: passed using a temporary profile and random port.
- First-run setup/doctor and subscription-only auth gate: passed. API-key auth is rejected before model execution.
- Distribution: fresh namespace and empty default log/style; no source production data, author credentials or original git history included.

All publishing and Cloudinary regression/browser checks use injected fixtures. Live connection onboarding and posting with a new recipient account have not been exercised. Interactive Windows/Linux launch/login is not manually validated; inspect GitHub Actions for automated OS/Node matrix results.
