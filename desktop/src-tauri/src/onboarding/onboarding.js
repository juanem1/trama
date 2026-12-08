// Setup and sign-in for the desktop app. Talks to `/_desktop/*` on the same origin.

const setup = document.getElementById("setup");
const form = document.getElementById("setup-form");
const server = document.getElementById("server");
const folder = document.getElementById("folder");
const choose = document.getElementById("choose");
const cancel = document.getElementById("cancel");
const setupError = document.getElementById("setup-error");
const waiting = document.getElementById("waiting");
const waitingText = document.getElementById("waiting-text");
const status = document.getElementById("status");
const signIn = document.getElementById("sign-in");
const change = document.getElementById("change");

let chosenFolder = "";
let mode = "";
let timer = null;

if (location.pathname !== "/_desktop/") {
  history.replaceState(null, "", "/_desktop/" + location.search);
}

async function call(path, { method = "GET", body } = {}) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error?.message ?? `Request failed (${response.status})`);
  }
  return data;
}

function showSetup(state) {
  mode = "setup";
  setup.hidden = false;
  waiting.hidden = true;
  cancel.hidden = !state.configured;
  if (state.server && !server.value) server.value = state.server;
  if (state.folder && !chosenFolder) {
    chosenFolder = state.folder;
    folder.textContent = state.folder;
  }
  server.focus();
}

function showWaiting(state) {
  mode = "waiting";
  setup.hidden = true;
  waiting.hidden = false;
  waitingText.textContent = state.signed_out
    ? "You are signed out. Your folder stays on this Mac, but it does not sync."
    : `Sign in to ${state.server} in the window that opened.`;
  signIn.textContent = state.signed_out ? "Sign in" : "Open the sign-in window";
  status.textContent = state.status ? `Status: ${state.status}` : "";
}

async function refresh() {
  const state = await call("/_desktop/state").catch(() => null);
  if (!state) return;
  if (!state.configured || new URLSearchParams(location.search).has("change")) {
    if (mode !== "setup") showSetup(state);
    return;
  }
  if (state.connected) {
    location.replace("/");
    return;
  }
  showWaiting(state);
  clearTimeout(timer);
  timer = setTimeout(refresh, 1000);
}

choose.addEventListener("click", async () => {
  const { folder: picked } = await call("/_desktop/pick-folder", { method: "POST" });
  if (picked) {
    chosenFolder = picked;
    folder.textContent = picked;
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setupError.hidden = true;
  try {
    if (!chosenFolder) throw new Error("Choose a folder.");
    await call("/_desktop/setup", { method: "POST", body: { server: server.value, folder: chosenFolder } });
    history.replaceState(null, "", "/_desktop/");
    mode = "";
    refresh();
  } catch (error) {
    setupError.textContent = error.message;
    setupError.hidden = false;
  }
});

cancel.addEventListener("click", () => {
  history.replaceState(null, "", "/_desktop/");
  mode = "";
  refresh();
});

change.addEventListener("click", () => {
  clearTimeout(timer);
  history.replaceState(null, "", "/_desktop/?change");
  mode = "";
  refresh();
});

signIn.addEventListener("click", () => call("/_desktop/sign-in", { method: "POST" }).then(refresh));

refresh();
