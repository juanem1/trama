# First deployment

This guide deploys the current documents and files workspace to Cloudflare. The MCP server and token management are not implemented yet.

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

Leave `DEV_ACCESS_EMAIL` empty. Keep `workers_dev` and `preview_urls` disabled so the app is not exposed through development or preview URLs.

When `wrangler.jsonc` changes (for example, a new binding), apply the same change to `wrangler.local.jsonc`.

## 4. Apply migrations and deploy

Apply the database migrations to the remote D1 database, then deploy the Worker and static assets:

```sh
bun run db:migrate:remote
bun run deploy
```

## 5. Attach the custom domain

In the Cloudflare dashboard, open the deployed `trama` Worker, go to **Settings → Domains & Routes**, and add the hostname as a **Custom Domain**. The domain must belong to a zone in the same Cloudflare account. The Access application configured above should protect this hostname.

Open the hostname in a browser and confirm that Cloudflare Access prompts for authentication before the workspace loads. API and file requests also validate the Access JWT in the Worker.
