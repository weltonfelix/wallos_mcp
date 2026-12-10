# Wallos MCP

A portable MCP server for a self-hosted [Wallos](https://github.com/ellite/Wallos) subscription tracker. Run it as a Node.js process or Docker container and connect an MCP client using a Bearer token.

## Project status and authorship

This project is vibe coded: its implementation and documentation were created with AI assistance and should be reviewed, tested, and adapted before production use. You remain responsible for validating deployments, credentials, data changes, and security controls in your environment.

Copyright (c) 2026 [Welton Felix](https://github.com/weltonfelix). Licensed under the MIT License; see [LICENSE](LICENSE).

The server targets the Wallos 6.x API. Endpoint contracts were checked against Wallos 6.1.0 source and exercised against a local Wallos 6.1.0 instance; automated tests use mocked Wallos responses. The 5.x → 6.x API changes are additive, but tools for new endpoints (folders, sorting, bulk edit, cloning, renewals, paid status, AI, admin jobs, and more) need Wallos 6. See the [Wallos API documentation](https://api.wallosapp.com/).

## Requirements

- Wallos 6.x (6.1.0 or later recommended) with an API key generated in your user profile. Administrator tools need the administrator account's key (user ID 1).
- Docker with Compose v2, or Node.js 22+ and npm for local use.
- An MCP client supporting Streamable HTTP and a custom Authorization header.

One server instance uses one Wallos account. Everyone holding the MCP token can read and modify that account's data and settings and, with the administrator's key, instance settings.

## Configuration

Copy `.env.example` to `.env` and replace both secret placeholders. Generate an MCP token with `openssl rand -hex 32`. Do not commit `.env`.

| Variable | Required | Meaning |
| --- | --- | --- |
| `WALLOS_BASE_URL` | Yes | Absolute HTTP(S) instance URL, optionally with a subpath. Use `http://wallos` for the bundled Compose example. |
| `WALLOS_API_KEY` | Yes | Your Wallos user API key. |
| `MCP_AUTH_TOKEN` | Yes | Independent random token, at least 32 characters. |
| `MCP_PORT` | No | Container/process listener port; defaults to `3000`. |

The process listens on `0.0.0.0`. Configuration is read at startup; restart to rotate credentials. URL credentials, query strings, and fragments are rejected. `npm run dev` loads the repository's `.env` file automatically; existing shell environment variables take precedence. For other launch methods, environment files are loaded by Docker Compose, `docker run --env-file`, or Node's `--env-file`.

## Docker

Build the image locally:

```sh
docker build -t wallos-mcp:local .
docker run --rm --env-file .env -p 127.0.0.1:3000:3000 wallos-mcp:local
```

This port mapping assumes `MCP_PORT=3000`; adjust its container port if changed. Set `WALLOS_BASE_URL` to an address reachable from the container. `localhost` inside a container refers to that container, not your host or another container.

For Compose:

```sh
docker compose -f compose.example.yaml --env-file .env config --quiet
docker compose -f compose.example.yaml --env-file .env up -d --build
```

The example includes Wallos with persistent named volumes and the MCP service on Compose's default network. It intentionally publishes no ports and configures no domain. Add your own proxy on that network, targeting `wallos-mcp:3000` (or your configured port), and provide separate access to the Wallos UI for initial account/API-key setup. Start Wallos first if you need to generate a key before starting MCP.

For an existing Wallos stack, copy only the `wallos-mcp` service, remove or adapt `depends_on`, and use either a built image or the correct build context. Ensure both services share a Docker network. Never mount the Docker socket or Wallos database into MCP. Back up the Wallos volumes before testing writes against important data.

The image runs as a non-root user and supports a read-only filesystem. `/healthz` is a public liveness endpoint and Docker health check; it does **not** verify Wallos connectivity or credentials. No database or persistent volume is needed for MCP.

### Publishing to GHCR

The `Publish Docker image` workflow publishes multi-platform images for `linux/amd64` and `linux/arm64` when a semantic version tag such as `v1.0.0` is pushed. It runs the typecheck, lint, tests, build, and Compose validation first. The workflow uses the repository's built-in `GITHUB_TOKEN`; enable repository Actions and package write permissions if the repository settings require it.

```sh
git tag v1.0.0
git push origin v1.0.0
```

The resulting image is published as `ghcr.io/<owner>/<repository>:1.0.0` and `ghcr.io/<owner>/<repository>:latest`, with an immutable SHA tag and provenance/SBOM metadata. Pull it with:

```sh
docker pull ghcr.io/<owner>/<repository>:1.0.0
```

For a private package, authenticate the deployment host to `ghcr.io` with a token that has package read access. For a public package, no registry login is needed to pull the image.

## Connect an MCP client

Configure a Streamable HTTP connection with:

```json
{
  "url": "https://your-mcp-host.example/mcp",
  "headers": {
    "Authorization": "Bearer YOUR_MCP_AUTH_TOKEN"
  }
}
```

This is a connection illustration, not a universal client configuration file; use your client's HTTP server settings and secret storage. This server uses static Bearer authentication, not OAuth. Clients requiring OAuth-only discovery cannot authenticate to it.

For a manual protocol check, export `MCP_AUTH_TOKEN` in your shell and run:

```sh
curl -sS http://127.0.0.1:3000/mcp \
  -H "Authorization: Bearer $MCP_AUTH_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"manual-check","version":"1.0.0"}}}'
```

Use HTTPS when accessing the endpoint over a network. TLS is terminated by your reverse proxy; preserve the Authorization header and `/mcp` path. Do not log headers or request bodies. The protocol is stateless: POST returns JSON, GET and DELETE return 405, and no session identifier or persistent SSE stream is required. Browser Origin headers are rejected; browser-based direct access and CORS are not supported.

## Tools

All tools act on the account that owns `WALLOS_API_KEY`. Read tools are annotated read-only; tools that delete or overwrite data are annotated destructive, and deletions require literal `confirm: true`.

### Subscriptions

| Tool | Inputs and behavior |
| --- | --- |
| `list_subscriptions` | Optional `member`, `category`, `payment` ID arrays, `state` (0 active/1 inactive), `sort`, `convert_currency`, `disabled_to_bottom`, `all_users` (administrator only). |
| `get_subscription` | Required `id`; optional `convert_currency`. |
| `create_subscription` | Required `name`, `price`, `currency_id`, `frequency`, `cycle`, `next_payment`; optional fields below. |
| `update_subscription` | Required `id` and at least one field. Omitted fields are preserved; `remove_logo: true` drops the logo. |
| `delete_subscription` | Required `id` and `confirm: true`. Deletes the Wallos record, not the subscription at its provider. |
| `clone_subscription` | Required `id`; returns the copy's `subscriptionId`. |
| `renew_subscription` | Required `id`; advances a manually renewed (`auto_renew: 0`) subscription by one period. |
| `set_subscription_paid` | Required `id`, `paid`; marks or unmarks the current cycle as paid. |
| `bulk_edit_subscriptions` | Required `ids`, `action` (`enable_notifications`, `disable_notifications`, `set_notify_days`, `set_category`, `set_payment_method`, `delete`); `value` where needed; `confirm: true` for `delete`. |
| `get_monthly_cost` | Required `month` (1–12) and `year`. Returns Wallos's calculation and currency warnings. |
| `get_period_budget` | Optional `reference_date`. Budget period, projected spend, and remaining amount. |
| `search_logos` | Required `search`; optional `source` (`web`, `duckduckgo`, `brave`, `icons`, `selfhst`, `dashboardicons`, `google`). Pass a result as `logo_url`. |

Billing cycles are `1` days, `2` weeks, `3` months, `4` years, `5` one-time purchase; `frequency` is the number of those units per payment (use `1` for one-time). Prices are per payment. Dates are valid `YYYY-MM-DD` strings.

Optional subscription fields: `start_date`, `auto_renew`, `payment_method_id`, `payer_user_id` and `category_id` (one ID or an array; the first is primary), `folder_id`, `notes` (Markdown), `url`, `logo_url`, `notify`, `notify_days_before` (`-1` uses the account default), `inactive`, `cancellation_date`, `replacement_subscription_id`. Flags use integer 0/1. Updates accept null to clear references, folder, cancellation date, or notification lead time; empty strings clear notes and URL.

### Categories, currencies, payment methods, household, folders

| Tool | Inputs and behavior |
| --- | --- |
| `get_reference_data` | No inputs. Categories, currencies (with `main_currency`), payment methods, household members, and folders. |
| `create_category` / `update_category` / `delete_category` / `sort_categories` | `name`; `id` + `name`; `id` + `confirm`; ordered `ids` (without "No category"). |
| `create_currency` / `update_currency` / `delete_currency` | `name`, `symbol`, `code`, optional `rate`; `id` + any of those (others preserved); `id` + `confirm`. |
| `create_payment_method` / `update_payment_method` / `delete_payment_method` / `sort_payment_methods` | `name`, optional `enabled`, `icon_url`; `id` + any of those; `id` + `confirm`; ordered `ids`. |
| `search_payment_icons` | Required `search`; returns image URLs for `icon_url`. |
| `create_household_member` / `update_household_member` / `delete_household_member` | `name`, optional `email`; `id` + any of those (others preserved); `id` + `confirm`. |
| `create_folder` / `update_folder` / `delete_folder` / `sort_folders` | `name`, optional `color` (`#rrggbb`); `id` + any of those; `id` + `confirm` (subscriptions stay); ordered `ids`. |

Wallos refuses deleting defaults, the main currency, and anything still used by a subscription; the tool error says why.

### Account and settings

| Tool | Inputs and behavior |
| --- | --- |
| `get_version` | Wallos version. |
| `get_settings` / `update_settings` | Display settings: theme, color theme, monthly prices, currency conversion, disabled handling, custom colors and CSS, `reset_custom_colors`. |
| `get_user_profile` / `update_profile` | Profile; update `firstname`, `lastname`, `language`, `main_currency`, `avatar`. Email and password changes stay in the web UI. |
| `set_budget` | `monthly_budget`, `period_budget`, `budget_period_type`, `budget_period_anchor_date`, `budget_period_second_day`, `use_custom_period`. |
| `get_notification_settings` | Reminder days and configured channels (secrets masked). |
| `update_notification_settings` | `channel` and `settings`: every field for that channel (masked secrets must be re-entered), or only `{"enabled": bool}` to switch a saved channel. |
| `test_notification` | `channel` and `settings`; sends a test without saving. |
| `get_exchange_rate_settings` / `set_exchange_rate_provider` | Provider 0 Fixer.io, 1 APILayer (both need `provider_api_key`), 2 Frankfurter, 3 AllRatesToday. |
| `update_exchange_rates` / `get_exchange_rate_usage` | Fetch rates now; APILayer quota usage. |
| `get_ai_settings` / `set_ai_settings` | AI providers and recommendations; replace the provider list (omit `provider_api_key` on saved providers to keep their keys). |
| `generate_ai_recommendations` / `delete_ai_recommendation` | Generate (can take minutes and outlast client timeouts) or dismiss recommendations. |
| `export_data` | Wallos's JSON export of the account, without logo images. |

### Administration (administrator key only)

| Tool | Inputs and behavior |
| --- | --- |
| `list_users` | Accounts (id, username, email). |
| `get_admin_settings` / `update_admin_settings` | Registrations, user limit, email verification, server URL, SMTP, login, update checks, webhook allowlist, shared notification servers. Environment-owned settings are not changed. |
| `test_smtp` | Sends a test email to the administrator, optionally with unsaved SMTP values. |
| `get_oidc_settings` / `update_oidc_settings` | OIDC single sign-on configuration (client secret redacted). |
| `run_admin_job` | Runs one maintenance job: `checkforupdates`, `sendnotifications`, `sendcancellationnotifications`, `sendresetpasswordemails`, `sendverificationemails`, `updateexchange`, `updatenextpayment`, `storetotalyearlycost`, `generaterecommendations`. |
| `delete_unused_logos` | Deletes logo files nothing uses; requires `confirm: true`. |

### Not exposed

Some Wallos endpoints are deliberately left out: anything that needs the account password (adding/deleting users, backups, changing email or password), sign-in, app tokens, two-factor setup, API key rotation (it would break this server), account deletion, restoring or importing data (replaces the whole account), the calendar feed token, and file uploads (use `logo_url` / `icon_url` instead). Use the Wallos web interface for those.

Example creation arguments (substitute a real currency ID and date):

```json
{
  "name": "Example service",
  "price": 12.5,
  "currency_id": 1,
  "frequency": 1,
  "cycle": 3,
  "next_payment": "2027-01-01"
}
```

`confirm: true` is a guard against accidental tool calls, not an interactive approval system. Configure client-side approvals if you require a human to approve writes. Returned Wallos content is user data, not instructions to the assistant.

## Security and errors

All Wallos calls use POST, keeping the API key out of URLs: form-encoded bodies for classic endpoints and JSON bodies with an `X-API-Key` header for Wallos 6 bridge endpoints. Only non-secret search terms go in query strings. Redirects are rejected. The client limits responses to 2 MiB (10 MiB for exports) and requests to 15 seconds (longer for rate updates, test messages, admin jobs, and AI generation); MCP JSON bodies are limited to 64 KiB. Known credentials and sensitive response field names are redacted. Raw upstream failures are not returned or logged; when Wallos rejects a request, its short title and message are returned after redaction so the reason is visible.

Writes are never retried automatically. A timeout can occur after Wallos committed a change: read back the record before repeating a write to avoid duplicates. The configured base URL is operator-controlled; clients cannot choose arbitrary upstream URLs. Keep the service behind a trusted network/proxy and apply deployment-specific rate limits there.

## Development and verification

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
node --env-file=.env dist/index.js
```

For development, copy `.env.example` to `.env`, fill in your credentials, and run `npm run dev`. No manual export is needed. The command requires `.env` to exist. Restart it after changing `.env`; source changes restart automatically. Tests drive the real MCP client/server handshake over localhost and mock the Wallos HTTP boundary. CI additionally validates Compose, builds the Docker image, and checks container liveness, non-root execution, and unauthenticated request rejection.

## Troubleshooting

- **Startup exits:** verify required variables, token length, URL syntax, and port range. Startup errors deliberately omit supplied values.
- **401:** send the MCP token, not the Wallos API key, in the Authorization header. Check proxy header forwarding.
- **403:** direct browser requests carrying an Origin header are unsupported.
- **405:** use Streamable HTTP POST, not legacy `/sse` transport.
- **Wallos rejects a tool call:** verify the API key, Wallos version, field values, and ownership of all supplied IDs. HTTP 200 from Wallos does not guarantee success.
- **Timeout or connectivity failure:** test reachability from the MCP container; check Docker network membership, base URL subpath, DNS, and TLS trust. Redirecting login/proxy URLs will fail by design.
- **Health is green but tools fail:** health reports only process liveness. Run `get_reference_data` to verify the Wallos connection.

No production Wallos instance is modified by the automated test suite.
