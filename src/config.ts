import { methodNotAllowed } from "./http";

/** Unset or any value shows a section; "false" or "0" hides it. */
function shown(value: string | undefined): boolean {
  const normalized = (value ?? "").trim().toLowerCase();
  return normalized !== "false" && normalized !== "0";
}

/** `/config.js`: the settings sections the web UI shows, from the `WEB_SETTINGS_*` variables. */
export function handleConfig(request: Request, env: Env): Response {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowed(["GET", "HEAD"]);
  }
  const config = {
    settings: {
      reading: shown(env.WEB_SETTINGS_READING),
      mcp: shown(env.WEB_SETTINGS_MCP),
    },
  };
  return new Response(`export default ${JSON.stringify(config)};\n`, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
