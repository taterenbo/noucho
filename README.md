# Noucho (農帖)

Noucho is a shared farm journal for tracking fieldwork and supplies. Record a job in the browser or ask an AI agent to log it through the same HTTP API. Each entry keeps a revision history, so you can check what changed after a correction.

The app is a prototype with a Japanese interface. Everyone on an instance shares the journal and catalog. Use a separate instance for each group that needs privacy.

## What you can record

- **Fieldwork** — date, task, weather, start and end times, location, tools, machinery, and notes.
- **Plantings** — track each sowing or batch of seedlings separately, even when the variety and start date match. Link an entry to one planting or leave it unassigned. Filter the journal by planting.
- **Supplies** — record seeds, seedlings, fertilizers, and other materials. Leave the quantity blank if it is unknown, or document how you calculated or estimated it.
- **Catalog details** — manage locations, crops, varieties, plantings, supplies, and equipment. Attach sources to individual fields.

Drafts stay in the browser. Opening the app offline and automatic synchronization are not supported.

## Run locally

Use Bun 1.4.2 or later. If you use Nix, run `nix develop` first to enter the development shell. For direnv, review `.envrc` before running `direnv allow`.

```sh
bun install --frozen-lockfile
bun run invite
bun run dev
```

Open the invitation link printed by the second command. Enter your email address and register a passkey for the first administrator. Use [localhost:5173](http://localhost:5173) consistently. Passkeys are tied to the host where you register them.

The default database is `./data/noucho.sqlite`. Set `DATABASE_PATH` to choose another file. A new database starts with units of measure and an empty journal and catalog. To populate an empty catalog with sample data, run `bun run demo`.

## Accounts and recovery

The initial invitation command works only while the database has no administrator. After setup, administrators can invite users and issue recovery links from the settings page.

Noucho uses email addresses as identifiers. It does not send invitations or verify email ownership. Confirm the recipient's identity and share the link privately. Each link works once and expires after 24 hours.

If all administrators lose access, run `bun run invite --recover user@example.com` with the same `ORIGIN` and `DATABASE_PATH` as the server. Completing recovery revokes that user's previous passkeys, sessions, and agent tokens.

## Connect an AI agent

Create a token in the AI agent section of the settings page. The token appears only once. Set `NOUCHO_URL` to the base URL and provide `NOUCHO_TOKEN` through the agent's secret settings.

Agents can read and update entries and catalog items using Bearer authentication. Creating or revoking a token requires a browser session and passkey confirmation.

- [Agent instructions and curl example](skills/noucho/SKILL.md) (Japanese)
- [OpenAPI specification on a local server](http://localhost:5173/api/openapi.json) — available at `/api/openapi.json` on any instance without authentication

## Test and build

```sh
bun test
bun run check
bun run build
```

Tests use temporary databases and cover journal edits, authentication, migrations, unit conversions, and backup restoration.

## Deploy

For NixOS, see the [service setup guide](docs/nixos.md) (Japanese). To run the server manually, start with a writable data directory and set the public HTTPS origin before issuing invitations.

```sh
bun install --frozen-lockfile
bun run build
export ORIGIN=https://noucho.example.com
export DATABASE_PATH=/var/lib/noucho/noucho.sqlite
HOST=127.0.0.1 PORT=3000 bun --no-install build/index.js
```

Run one application process with SQLite on persistent local storage. Configure an HTTPS reverse proxy to forward requests to `127.0.0.1:3000`. The browser's public origin must match `ORIGIN` exactly, without a trailing slash. See [example settings](.env.example). Bun loads `.env` from the working directory, so keep production and development settings separate.

## Back up and restore

Use a new destination for each snapshot. The command uses SQLite's `VACUUM INTO` and refuses to overwrite an existing file.

```sh
DATABASE_PATH=/var/lib/noucho/noucho.sqlite \
  bun run backup /path/to/backups/noucho-$(date +%Y%m%d-%H%M%S).sqlite
```

Keep backups private, schedule copies to separate storage, and test restoration regularly. Copying only the live database file can miss recent changes in the write-ahead log. To restore, stop the server, place the snapshot in an empty directory, point `DATABASE_PATH` at it, and restart the server.

## Current limits

- Plant transfers, splits, merges, and current plant counts are not tracked.
- Entries have no photo attachments, weather timeline, or break-adjusted work duration.
- The catalog cannot merge duplicates, and the UI cannot add units of measure.
- Updating the materials array replaces all its rows. Preserve unrelated rows when editing through the API. The app does not maintain a packaging catalog.

See the [architecture notes](docs/architecture.md) (Japanese) for the data model and API design.
