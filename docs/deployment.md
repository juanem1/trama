# First deployment

This guide deploys the workspace and its MCP server to Cloudflare.

## Requirements

- A Cloudflare account with a domain in a Cloudflare zone.
- [Bun](https://bun.sh/) installed.
- Access to configure Workers, D1, R2, and Cloudflare Access in that account.

## 1. Configure Cloudflare Access

In the Cloudflare dashboard, open **Zero Trust → Access → Applications** and add a **Self-hosted** application for the hostname you plan to use, such as `trama.example.com`. Protect the entire hostname and add an **Allow** policy for your email address.

Record the team domain (for example, `myteam.cloudflareaccess.com`) and the application's **Application Audience (AUD)** tag. The Worker uses these values to independently validate Access JWTs on API and file requests.

## 2. Create the storage resources

From the repository root, log in to Wrangler and create the D1 database and R2 bucket:

```sh
bun install
bunx wrangler login
bunx wrangler d1 create trama
bunx wrangler r2 bucket create trama
```

Copy the `database_id` returned by the D1 command; you will need it in the next step. If the database or bucket already exists, keep using that resource rather than creating a duplicate.

Keep the R2 bucket private. Do not enable its public `r2.dev` URL or otherwise expose it directly.

## 3. Set the Worker configuration

`wrangler.jsonc` is a versioned template with placeholder values. Your deployment values live in `wrangler.local.jsonc`, which is ignored by git and used by `bun run db:migrate:remote` and `bun run deploy`. Create it from the template:

```sh
cp wrangler.jsonc wrangler.local.jsonc
```

In `wrangler.local.jsonc`, set:

- `ACCESS_TEAM_DOMAIN` to your Cloudflare Access team domain.
- `ACCESS_AUD` to the application's AUD tag.
- `DB.database_id` to the D1 database ID.

Leave `WEB_DEV_ACCESS_EMAIL` empty. Keep `workers_dev` and `preview_urls` disabled so the app is not exposed through development or preview URLs.

When `wrangler.jsonc` changes (for example, a new binding), apply the same change to `wrangler.local.jsonc`.

### Settings sections

The `.env` file at the repository root, ignored by git, configures both the web app and the desktop app. Create it from the template, which lists every variable with its default:

```sh
cp .env.example .env
```

Each `*_SETTINGS_*` variable shows or hides a section of the Settings dialog. Unset or any value shows it; `false` or `0` hides it. Each app has its own sections: the web app has Reading size and MCP, the desktop app has Reading size and Sync.

| Variable | Read by |
|---|---|
| `WEB_DEV_ACCESS_EMAIL` | `bun run dev` only. See [security.md](security.md#local-development-bypass). |
| `WEB_SETTINGS_READING`, `WEB_SETTINGS_MCP` | `bun run dev` (Wrangler loads `.env`) and `bun run deploy`, which passes them to `wrangler deploy` with `--var`. |
| `DESKTOP_SETTINGS_READING`, `DESKTOP_SETTINGS_SYNC` | `cd desktop && bun run dev` and `bun run build`. They are built into the app. |

Wrangler ignores `.env` when a `.dev.vars` file exists: delete `.dev.vars` and move its values to `.env`.

## 4. Apply migrations and deploy

Apply the database migrations to the remote D1 database, then deploy the Worker and static assets. `bun run deploy` first builds the UI from `web/` into `public/app.js`, and stops before deploying if it has type errors:

```sh
bun run db:migrate:remote
bun run deploy
```

## 5. Attach the custom domain

In the Cloudflare dashboard, open the deployed `trama` Worker, go to **Settings → Domains & Routes**, and add the hostname as a **Custom Domain**. The domain must belong to a zone in the same Cloudflare account. The Access application configured above should protect this hostname.

Open the hostname in a browser and confirm that Cloudflare Access prompts for authentication before the workspace loads. API and file requests also validate the Access JWT in the Worker.

## 6. Let agents reach MCP

MCP clients cannot log in through Access, so `/mcp` needs its own Access application that lets requests through; the Worker then requires a bearer token.

1. In **Zero Trust → Access → Applications**, add another **Self-hosted** application for the same hostname with the path `mcp`, so it covers only `https://trama.example.com/mcp`.
2. Give it a single policy with the **Bypass** action and the **Everyone** selector.
3. In the workspace, open **Settings → Agent tokens**, create a token, and copy it. It is shown only once.
4. Configure your MCP client with the URL `https://trama.example.com/mcp` and the header `Authorization: Bearer <token>`. See [mcp.md](mcp.md#connecting-a-client).

Check that `https://trama.example.com/mcp` answers `401` without a token instead of redirecting to the Access login, and that the rest of the hostname still asks for a login.
