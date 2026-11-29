# pi-opencode-providers

English | [简体中文](README.zh-CN.md)

Two OpenCode providers for [pi](https://pi.dev): **OpenCode Zen** and **OpenCode Go**, under
pi's own provider ids `opencode` and `opencode-go`.

- Login is the console device flow. One approval covers both providers; the access token is
  refreshed automatically, so a session does not have to be re-authenticated.
- The model catalog is the one the OpenCode client reads, `https://models.opencode.ai/experimental/v2.0/api.json`.
  It supplies the base models, each model's protocol and endpoint, limits and prices. The console V2
  config (`/console/api/v2/config`) only overlays workspace changes such as disabled models and route
  or metadata overrides. A model the overlay does not mention stays in the list. Nothing is bundled.
  `OPENCODE_MODELS_URL` points the catalog at a mirror; a mirror without the v2 path answers 404 there,
  and the v1 `/api.json` is then read and converted, as the OpenCode client does.
- `chat` entries become pi chat models. `decision` entries, the Jev models, become pi classifier
  models reachable through `classify()` only. `image` entries are not published, because pi would
  need an image endpoint this extension does not route.
- Reasoning flags and thinking levels come from the same catalog response (`capabilities.reasoning`
  and its `effort` values).
- Because the extension registers pi's own ids, the built-in definitions for those ids are
  replaced instead of duplicated.

## Requirements

- pi 1.3.0 or newer (peer of `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent`).
- An OpenCode account with access to Zen, Go, or both.

## Install

```bash
pi install /path/to/pi-opencode-providers
```

Then run `/login` and pick **Sign in with an account** → the provider → approve the device code in
the browser and choose the workspace. Do the same for each provider you use: each id keeps its own
credential, and a logout of one leaves the other signed in. The second login in the same session
reuses the token the first one obtained, so it finishes without a second approval. No API key entry
exists — neither provider asks for a pasted key.

## Commands

```
/opencode [status]       auth source, workspace and model counts
/opencode usage [range]  Go quota, per-model usage and catalog diff (range: 24h|7d|30d)
/opencode switch-org     pick another workspace (session only; re-login to keep it)
/opencode refresh        re-fetch the console catalog now
```

## Settings

Output is English by default. Add a top-level `language` key to the pi settings file to switch:

```json
{ "language": "zh-Hans" }
```

| Value | Result |
| --- | --- |
| `zh`, `zh-Hans`, `zh-CN`, `zh-SG` | Chinese, Simplified |
| `zh-Hant`, `zh-TW`, `zh-HK`, `zh-MO` | English: no Traditional copy ships |
| `en`, missing, anything else | English |

The key is read whenever a command runs, so a change applies without restarting pi for the commands.
Only this extension reads it; pi has no locale layer of its own. Copy is rendered by i18next, which
is also what supplies the singular forms (`1 request` versus `2 requests`); the tables live in
`src/i18n.ts`.

## Layout

| Path | Role |
|---|---|
| `index.ts` | pi entry module, re-exports `src/extension.ts` so the startup summary names the package |
| `src/console.ts` | Console client, device flow, refresh grant, workspace list, V2 config |
| `src/catalog.ts` | OpenCode's catalog plus the V2 overlay to pi chat and classifier models, with routing, prices, limits and availability |
| `src/catalog-source.ts` | OpenCode catalog fetch, capability flags and thinking-level map |
| `src/request.ts` | Per-provider request wrapping, Go session header and Zen identity headers |
| `src/token.ts` | Remembers the last console credential so the second login needs no approval |
| `src/monitor.ts` | Go quota, usage and catalog-diff endpoints, cache and formatting |
| `src/snapshot.ts` | Persisted Go catalog snapshot and one-time diff notifications |
| `src/i18n.ts` | English and Simplified Chinese copy via i18next, language resolved from settings |
| `src/extension.ts` | Provider registration, catalog refresh, commands |

## Acknowledgements

This extension follows ideas and implementation approaches from another pi extension. Thanks to
`opencode-zen-oauth`, which established the console device-flow login this extension's auth follows.

## License

MIT
