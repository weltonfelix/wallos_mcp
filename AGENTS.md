# Agent guidance

- Keep code, comments, errors, and documentation in English.
- `src/tools/` defines tool schemas (`common.ts` helpers; `subscriptions.ts`, `catalog.ts`, `account.ts`, `admin.ts` by area); `src/wallos.ts` owns upstream requests and redaction; `src/server.ts` owns HTTP/authentication; `src/config.ts` validates environment settings.
- Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Tests need a localhost listener. Docker checks live in `.github/workflows/ci.yaml`.
- Target is the Wallos 6.x API (checked against 6.1.0 source). Most endpoints take form-encoded POST with `api_key`; Wallos 6 "bridge" endpoints (those including `includes/api_bridge.php`) take a JSON body, authenticated only by the `X-API-Key` header (`{ json: true }`). HTTP 200 can still contain `success: false`. Check upstream source before changing field mappings.
- Endpoints that edit by replacing every field (household, currencies) are merged with the current record so omitted fields are preserved.
- Out of scope on purpose: anything needing the account password (`current_password`), login/token/2FA/API-key rotation, account deletion, backup/restore/import, and file uploads.
- Preserve omitted update fields. Do not retry writes automatically. Deletion requires literal `confirm: true`.
- Never log credentials, Authorization headers, request bodies, or raw upstream errors; tool errors may carry Wallos's short `title`/`message` only after redaction and truncation. Never accept the Wallos URL or the Wallos API key through a tool argument (third-party service keys that Wallos stores, such as notification or exchange-rate keys, are settings and may be passed).
- Keep deployment examples portable and update README configuration/tool descriptions when behavior changes. Report Docker or live-Wallos checks as unverified when unavailable.
