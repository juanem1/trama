// When the desktop app syncs, from the settings dialog. Only the desktop app shows this section.

const manual = document.getElementById("sync-manual");
const onChange = document.getElementById("sync-on-change");
const interval = document.getElementById("sync-interval");
const error = document.getElementById("sync-error");

/** The last settings the app accepted. */
let saved = null;

function showError(message) {
  error.textContent = message;
  error.hidden = !message;
}

function show(settings) {
  saved = settings;
  manual.checked = settings.manual;
  onChange.checked = settings.on_change;
  interval.value = String(settings.interval_secs);
  // Manual syncs only on demand: the other options do not apply.
  onChange.disabled = settings.manual;
  interval.disabled = settings.manual;
  // The top bar shows a "Sync now" button in manual mode.
  window.dispatchEvent(new CustomEvent("trama:sync-settings", { detail: settings }));
}

async function request(method, body) {
  const response = await fetch("/_desktop/sync-settings", {
    method,
    headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error?.message ?? `Request failed (${response.status})`);
  }
  return data;
}

export async function loadSyncSettings() {
  showError("");
  try {
    show(await request("GET"));
  } catch (problem) {
    showError(problem.message);
  }
}

async function save() {
  if (saved === null) return;
  const settings = {
    manual: manual.checked,
    on_change: onChange.checked,
    interval_secs: Number(interval.value),
  };
  if (!Number.isInteger(settings.interval_secs)) {
    showError("Enter a whole number of seconds.");
    return;
  }
  showError("");
  try {
    show(await request("POST", settings));
  } catch (problem) {
    showError(problem.message);
    // The app keeps the previous settings: show them, except the value being corrected.
    manual.checked = saved.manual;
    onChange.checked = saved.on_change;
  }
}

manual.addEventListener("change", save);
onChange.addEventListener("change", save);
interval.addEventListener("change", save);

// The settings dialog is a form: Enter here would close it instead of saving the interval.
interval.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    save();
  }
});
