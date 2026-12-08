// Deploys the Worker with the web settings from .env, which `wrangler deploy` does not read.
// Bun loads .env into process.env. WEB_DEV_ACCESS_EMAIL is local development only: never sent.

import { spawnSync } from "node:child_process";

const VARS = ["WEB_SETTINGS_READING", "WEB_SETTINGS_MCP"];

const args = ["wrangler", "deploy", "-c", "wrangler.local.jsonc", ...process.argv.slice(2)];
for (const name of VARS) {
  const value = process.env[name]?.trim();
  if (value) args.push("--var", `${name}:${value}`);
}

const result = spawnSync("bunx", args, { stdio: "inherit" });
process.exit(result.status ?? 1);
