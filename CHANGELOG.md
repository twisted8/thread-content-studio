# Changelog

## 1.1.0 — 2026-12-30

First standalone GitHub distribution of the latest local Thread Content Studio.

- Preserved writing, strategy, approved style learning, Production Log, version history, results tracking and root-media Threads publishing.
- New install/setup, environment diagnostics, launch/stop, backup and update scripts.
- Own ChatGPT/Codex sign-in; no shared OpenAI API key or author authentication.
- User data moved outside the checkout, with a separate localhost port (4188).
- Empty first-run story log and style profile, neutral explanatory samples.
- Configurable Threads and Cloudinary credentials under a fresh namespace, with verification of the Threads account and rollback on credential-write failures.
- Regression tests and isolated browser suites; GitHub Actions without live credentials.

macOS tested locally. Windows/Linux launchers included; their interactive login and live integrations require platform validation. Direct posting remains manual-confirmation, with media on the root post. No scheduling, per-reply media editor or multi-user collaboration in this release.
