# folioLit

A web studio for writing branching dialogue as plain text and publishing it to
GitHub as [Nathan Hoad's Dialogue Manager](https://github.com/NathanHoad/Dialogue-Manager)
`.dialogue` files — with a node canvas that stays **byte-identical** to the
source on disk.

Write a script, see it as cards and wires, edit it back as text. Publish a
commit or a pull request. Nothing about your formatting survives by accident:
untouched spans re-emit exactly as parsed.

## What it does

- **Text-first dialogue editor.** Parses the `~ title` / dialogue line /
  `- option` / `if` / `=> jump` / `do Call(params)` grammar, including DM4
  `$>`, `=><` subroutine jumps and top-level `using` directives.
- **Whiteboard canvas.** Every beat is a card; wires are derived from the AST,
  never stored separately. Drag to reposition, drop a wire on empty space to
  quick-create the next beat, rearrange the whole graph back into auto-layout.
- **Round-trip guarantee.** Edits mark only the spans they touch (`dirty`);
  clean spans re-emit from their original raw text, so unrelated formatting,
  comments, indentation style and line endings are never churned by the tool.
- **Bounded, per-file undo/redo.** Snapshots are deep-isolated and coalesced by
  field; stacks are LRU-capped so long sessions do not grow memory.
- **GitHub publishing.** Create branches, commit `.dialogue` files, open or
  merge pull requests, and surface `422` fast-forward / protected-branch
  conflicts as an actionable conflict path rather than a raw failure.
- **Offline sandbox.** A sample project is available without authentication, so
  the editor can be evaluated before connecting a repository.

## Architecture

```
src/
  core/        Pure, framework-free layer: AST, source spans, beat mutations,
               ports (interfaces the studio depends on, never implementations).
  drivers/     Format + repository implementations: the Dialogue Manager
               dialect (parser / emitter / linter / syntax contracts) and the
               Octokit-backed GitHub repository driver.
  studio/      React UI: whiteboard, nodes, inspector, top bar, onboarding,
               notifications, theme, guide.
  worker.ts    Cloudflare Worker: OAuth session sealing + GitHub API proxy.
```

Three boundaries hold the design together, and each is asserted by tests:

1. **Studio never imports driver internals.** It talks to formats and hosts
   through `@core` ports. Import-direction violations fail CI.
2. **Canvas libraries are confined to `src/studio/whiteboard/`.**
   `@xyflow/react` and `elkjs` may not leak into the rest of the app.
3. **`.dialogue` round-trips are byte-identical.** Files with no dirty spans
   emit back to the exact input bytes.

## Authentication model

The GitHub OAuth access token is never visible to page JavaScript.

- The Worker exchanges the OAuth `code` server-side and seals
  `{accessToken, expiresAt, login, avatarUrl}` into an **AES-GCM envelope**
  (key derived with HKDF-SHA256 from `SESSION_SECRET`), stored in the
  `HttpOnly; SameSite=Lax; Secure` `mss_gh_session` cookie. 30-day lifetime.
- GitHub REST traffic is proxied through `/api/github/*`, where the Worker
  injects `Authorization: Bearer …`. The proxy enforces a strict
  method + path **allowlist**, rejects path traversal, requires same-origin
  (`Origin` / `Sec-Fetch-Site`) for mutating calls, caps request bodies at
  2 MiB, and clears the session cookie when upstream answers `401`.
- `gh_oauth_state` is a separate `HttpOnly` 10-minute nonce checked on
  callback; it is cleared on every callback exit path.
- The browser's primary state lives in memory. Only a cosmetic theme choice is
  mirrored to `localStorage`; auth state is never client-persisted. Sign-out
  and cross-tab session sync (`BroadcastChannel`) are destructive-confirmed.

HTML responses carry `Content-Security-Policy` (with `frame-ancestors 'none'`),
`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and
`Referrer-Policy: no-referrer`. Hashed assets under `/assets/*` are served
`public, max-age=31536000, immutable` with their ETag preserved, and a missing
asset returns `404 text/plain` rather than falling back to the SPA shell.

## Development

Requires a recent Node LTS (developed on Node 22/24; no `engines` pin is set)
and npm. Install once:

```bash
npm install
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server (editor UI only; no Worker auth routes) |
| `npx wrangler dev` | Run the Worker + assets locally for the full auth/proxy path |
| `npx tsc --noEmit` | Type-check |
| `npx vitest run` | Unit suite (parser, emitter, mutations, history, worker) |
| `npm run build` | Production bundle into `dist/` |
| `npx playwright test` | End-to-end suite (spins its own preview server) |

Before release, run the full gate: type-check, unit tests, build, then the
Playwright suite.

## Deployment

Deploys to Cloudflare Workers with static Assets; config lives in
`wrangler.jsonc` (`assets.binding: ASSETS`,
`run_worker_first: ["/api/*", "/assets/*", "/auth/*"]`).

1. Create a GitHub **OAuth App** whose *Authorization callback URL* is
   exactly `https://<worker-origin>/api/github/callback`.
2. Provide the Worker secrets:

   ```bash
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_CLIENT_SECRET
   npx wrangler secret put SESSION_SECRET   # base64 of 32 random bytes
   ```

3. Build and deploy:

   ```bash
   npm run build
   npx wrangler deploy
   ```

Without `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` the app still serves and
the offline sandbox works; `/api/github/config` reports `oauthEnabled: false`
and the studio falls back to the manual token flow.

## Dialect notes

The format layer targets Dialogue Manager v4.2.0 syntax. Structural lines are
recognised by `dialogue-syntax.ts`, and the linter
(`src/drivers/dialects/godot-nathan-hoad/dm-linter.ts`) is deliberately
**case-insensitive** on keywords to match the runtime's tolerance.

## Status

`v1.0.0` — text/canvas editing, round-trip guarantees, GitHub publishing and
the Worker auth proxy are implemented and covered by the unit and end-to-end
suites.
