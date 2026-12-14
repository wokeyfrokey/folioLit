# Deploying Master Script Studio to Classic Cloudflare Pages

## 1. Cloudflare Pages Build Settings
- **Framework preset:** `Vite`
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Root directory:** `/` (repository root)
- **Environment variables:**
  - `NODE_VERSION` = `20`
  - `VITE_PARTYKIT_HOST` = *(optional)* your PartyKit host for live multiplayer rooms

## 2. Routing & Security Headers
Vite automatically copies `public/_redirects` and `public/_headers` into `dist/`:
- `public/_redirects` routes `/* /index.html 200` for SPA refreshes.
- `public/_headers` enforces `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, immutable caching on `/assets/*`, and `no-cache` on `/index.html`.

## 3. Locking Down Preview & Production URLs
To restrict access to your team:
1. Open **Cloudflare Zero Trust** → **Access** → **Applications**.
2. Add a **Self-hosted** application covering your `*.pages.dev` (and custom) domain.
3. Create an **Allow** policy with **Emails** or **Email domain** using Cloudflare One-Time PIN (OTP).

## 4. Required GitHub Fine-Grained PAT Scopes
Writers authenticate in-browser via `ConnectRepoModal` (stored in `sessionStorage` / memory only—never in `.env` or `localStorage`). Create a Fine-Grained Personal Access Token scoped strictly to your narrative repository with:
- **Contents:** Read & Write
- **Pull requests:** Read & Write
- **Metadata:** Read-only

## 5. 1-Click GitHub OAuth App Setup (Cloudflare Worker)
To enable **"Continue with GitHub"** in Step 1 of Onboarding:
1. In GitHub → **Settings** → **Developer settings** → **OAuth Apps** → **New OAuth App**:
   - **Application name:** `Master Script Studio`
   - **Homepage URL:** `https://<your-worker-url>`
   - **Authorization callback URL:** `https://<your-worker-url>/api/github/callback`
2. In Cloudflare Dashboard → **Workers & Pages** → your Worker → **Settings** → **Variables and Secrets**, add:
   - `GITHUB_CLIENT_ID` (Text / Secret)
   - `GITHUB_CLIENT_SECRET` (Encrypted Secret)
3. Redeploy. `/api/github/config` will automatically return `{ oauthEnabled: true }` and surface the **"Continue with GitHub"** button.
