# Security and deployment

Keep evaluation on an isolated network. Use synthetic data. Report issues privately to the maintainer with the affected revision and a redacted reproduction.

- Variables prefixed VITE_ reach browsers. Use them only for public endpoint URLs. Never put credentials in public assets or firmware examples.
- Set SEED_ADMIN_PASSWORD and SEED_USER_PASSWORD before creating a store. Omitted passwords are randomized. Changing seed variables does not update existing accounts. Reset those accounts separately and invalidate old sessions.
- Express console and developer unlocks require ADMIN_CONSOLE_PASSWORD and DEVELOPER_OPTIONS_PASSWORD respectively. Leave ADMIN_REGISTRATION_KEY unset to disable new admin registration. Only trusted provisioning clients should send the key via the x-admin-registration-key header over TLS.
- Production Express startup requires JWT_SECRET and HARDWARE_DEVICE_KEY. Issue fresh values and reprovision devices before connecting. Use an explicit CORS_ORIGIN. Protect persistent stores and backups. Disable unused cloud adapters.
- FastAPI uses its own environment. Set a persistent JWT_SECRET for multiple workers and restarts. Public admin signup is disabled. Review device authentication before deployment.

## Review checklist

Check cross-account isolation, rejected registration, failed unlocks and unauthenticated hardware messages in a disposable environment. Inspect generated bundles and release artifacts before distributing them. Never attach operational data to an issue.
