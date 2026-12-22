# Test scripts

The **Test scripts** page (`/scripts`) stores TypeScript helpers for flows that are awkward to click through by hand — multi-step API calls, setup data, teardown. Each script has its own env map (same editor as instances) and a **Run** button. stdout/stderr appear in a terminal under the code while the process is running.

## Register

Admins create a script with:

- **Slug** — lowercase letters, numbers, hyphens (`create-order-flow`)
- **Label** — display name
- **TypeScript** — the source executed with `tsx` on the Previa API host (ESM: top-level `await` and `fetch` are available)
- **Environment** — `KEY → value` pairs injected as `process.env`

Operators can open a script and run it. Env values stay hidden from operators, same as instance env.

## Run and logs

**Run** starts the script asynchronously. The detail page polls logs until the process exits. Status is `idle`, `running`, `success`, or `error`. A non-zero exit or a timeout is `error`.

Save edits before running. The API rejects edits and deletes while a script is running.

Scripts execute with a restricted environment: `PATH`, `HOME`, `USER`, `LANG`, `TZ`, `NODE_ENV`, plus the env vars registered on the script. API secrets from `api/.env` are not copied into the child process.

Working files live under `$PREVIA_WORK_ROOT/.previa-state/scripts/<slug>/`. Default timeout is 10 minutes (`PREVIA_SCRIPT_TIMEOUT_MS`).

## Host requirements

The API package depends on `tsx`. After upgrading Previa, reinstall API dependencies (`pnpm install` in `api/`, or `previa update`) so `node_modules/.bin/tsx` is present.

These scripts run on the machine that hosts the API. They are not forwarded to cluster nodes.

[← Back to README](../README.md)
