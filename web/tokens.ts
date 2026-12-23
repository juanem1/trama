// Bearer tokens for MCP agents, managed from the settings dialog.

import { openDialog } from "./dialogs";
import { byId } from "./dom";

/** A token as `/api/tokens` lists it. The plaintext is only in the response that creates it. */
interface TokenMeta {
  id: string;
  name: string;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}

const list = byId("token-list");
const empty = byId("token-empty");
const fresh = byId("token-new");
const freshValue = byId("token-value", HTMLInputElement);
const copyButton = byId("token-copy", HTMLButtonElement);
const nameInput = byId("token-name", HTMLInputElement);
const createButton = byId("token-create", HTMLButtonElement);
const error = byId("token-error");

byId("mcp-url").textContent = `${location.origin}/mcp`;

async function request<T = unknown>(url: string, { method = "GET", body }: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error?.message ?? `Request failed (${response.status})`);
  }
  return data;
}

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(timestamp);
}

function showError(message: string) {
  error.textContent = message;
  error.hidden = !message;
}

function row(token: TokenMeta) {
  const item = document.createElement("li");
  item.className = "token";
  const text = document.createElement("div");
  text.className = "token-text";
  const name = document.createElement("span");
  name.className = "token-name";
  name.textContent = token.name;
  const meta = document.createElement("span");
  meta.className = "token-meta";
  const used = token.last_used_at ? `last used ${formatDate(token.last_used_at)}` : "never used";
  meta.textContent = `Created ${formatDate(token.created_at)}, ${used}`;
  text.append(name, meta);
  const revoke = document.createElement("button");
  revoke.type = "button";
  revoke.className = "text-button";
  revoke.textContent = "Revoke";
  revoke.setAttribute("aria-label", `Revoke ${token.name}`);
  revoke.addEventListener("click", () => confirmRevoke(token));
  item.append(text, revoke);
  return item;
}

async function confirmRevoke(token: TokenMeta) {
  const revoked = await openDialog({
    heading: "Revoke token?",
    text: `Agents using “${token.name}” will lose access right away. This cannot be undone.`,
    confirmLabel: "Revoke",
    danger: true,
    onSubmit: async () => {
      try {
        await request(`/api/tokens/${encodeURIComponent(token.id)}`, { method: "DELETE" });
      } catch (problem) {
        return (problem as Error).message;
      }
    },
  });
  if (revoked) {
    await loadTokens();
  }
}

/** Lists the tokens that still work. Revoked ones stay in the database, hidden. */
export async function loadTokens() {
  showError("");
  try {
    const { items } = await request<{ items: TokenMeta[] }>("/api/tokens");
    const active = items.filter((token) => token.revoked_at === null);
    list.replaceChildren(...active.map(row));
    empty.hidden = active.length > 0;
  } catch (problem) {
    showError((problem as Error).message);
  }
}

/** The plaintext is shown only until the settings dialog closes. */
export function forgetNewToken() {
  fresh.hidden = true;
  freshValue.value = "";
  copyButton.textContent = "Copy";
}

async function createToken() {
  const name = nameInput.value.trim();
  if (!name) {
    showError("Give the token a name, such as the agent that will use it.");
    nameInput.focus();
    return;
  }
  createButton.disabled = true;
  showError("");
  try {
    const created = await request<{ token: string }>("/api/tokens", { method: "POST", body: { name } });
    nameInput.value = "";
    await loadTokens();
    freshValue.value = created.token;
    copyButton.textContent = "Copy";
    fresh.hidden = false;
    freshValue.focus();
    freshValue.select();
  } catch (problem) {
    showError((problem as Error).message);
  } finally {
    createButton.disabled = false;
  }
}

createButton.addEventListener("click", createToken);

// The settings dialog is a form: Enter here would close it instead of creating the token.
nameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    createToken();
  }
});

copyButton.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(freshValue.value);
    copyButton.textContent = "Copied";
  } catch {
    freshValue.select();
  }
});
