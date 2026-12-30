# Security

This is a local, single-user application. Keep its HTTP listener bound to loopback; do not expose it through a public tunnel or reverse proxy. The current version does not implement hosted authentication or tenant isolation.

- App data and local backups belong to the OS user and live outside the checkout.
- ChatGPT login remains managed by the official Codex CLI. Never commit or redistribute `~/.codex/auth.json`.
- macOS uses Keychain under `thread-content-studio.*`, separate from the author's original tool. Windows/Linux use the user's local `credentials.json` (plaintext; Unix mode 0600). Do not place this directory in a shared or public folder. Windows protection depends on the user-profile ACL.
- Server API responses do not return Threads tokens or Cloudinary API secrets. Diagnostics report only connection mode/version, never raw CLI output.
- Requests reject foreign Origins, cross-site fetches and non-localhost Host headers. Static files are explicitly allowlisted.
- Credential configuration requires the app to be stopped. The Threads token is verified with the platform before saving. Configuration-write failures attempt rollback; an unresolved rollback requires reconfiguration before publishing.
- AI calls disable tools and filesystem access in the prompt and run under a read-only Codex sandbox; source material is treated as untrusted input. Keep Codex updated and do not load untrusted plugins into this workflow.
- Publishing requires explicit review and confirmation. Unknown publish outcomes require reconciliation before a retry.

To report a problem, contact the repository owner privately. Include reproduction steps and versions; omit tokens, personal stories and credentials. If a secret was exposed, revoke it at the provider before replacing it locally.
