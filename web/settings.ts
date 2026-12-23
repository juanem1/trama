// Settings: how wide documents are (kept in this browser), agent tokens, and when the desktop
// app syncs. Each platform's `/config.js` lists the sections it shows.

import config from "/config.js";
import { byId, find } from "./dom";
import { loadSyncSettings } from "./sync";
import { forgetNewToken, loadTokens } from "./tokens";

const READING_SIZES = ["sm", "md", "lg", "xl", "2xl", "full"];
const DEFAULT_READING_SIZE = "md";
const STORAGE_KEY = "trama.readingSize";

const dialog = byId("settings-dialog", HTMLDialogElement);
const readingSize = byId("reading-size");
const tabs = [...dialog.querySelectorAll<HTMLElement>('[role="tab"]')].filter((tab) => {
  const shown = config.settings?.[tab.dataset.setting ?? ""] === true;
  if (!shown) {
    tab.hidden = true;
    panelOf(tab).hidden = true;
  }
  return shown;
});

byId("settings").hidden = tabs.length === 0;

function panelOf(tab: HTMLElement) {
  return byId(tab.getAttribute("aria-controls") ?? "");
}

/** The section shown when the dialog opens: the last one used, while the page is open. */
let currentTab = tabs[0];

function storedReadingSize() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value !== null && READING_SIZES.includes(value) ? value : DEFAULT_READING_SIZE;
  } catch {
    return DEFAULT_READING_SIZE;
  }
}

function applyReadingSize(size: string) {
  document.documentElement.dataset.reading = size;
}

applyReadingSize(storedReadingSize());

readingSize.addEventListener("change", (event) => {
  const size = (event.target as HTMLInputElement).value;
  if (!READING_SIZES.includes(size)) return;
  applyReadingSize(size);
  try {
    localStorage.setItem(STORAGE_KEY, size);
  } catch {
    // Storage can be unavailable; the size still applies until the page is reloaded.
  }
});

function selectTab(tab: HTMLElement) {
  currentTab = tab;
  for (const other of tabs) {
    const selected = other === tab;
    other.setAttribute("aria-selected", String(selected));
    other.tabIndex = selected ? 0 : -1;
    panelOf(other).hidden = !selected;
  }
  if (tab.id === "settings-tab-mcp") {
    loadTokens();
  } else if (tab.id === "settings-tab-sync") {
    loadSyncSettings();
  }
}

for (const tab of tabs) {
  tab.addEventListener("click", () => selectTab(tab));
}

// Arrow keys move between sections, as in any tab list; Home and End jump to the ends.
find(dialog, '[role="tablist"]').addEventListener("keydown", (event) => {
  const index = tabs.indexOf(document.activeElement as HTMLElement);
  if (index === -1) return;
  let next: HTMLElement | undefined;
  if (event.key === "ArrowDown" || event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
  else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = tabs[(index - 1 + tabs.length) % tabs.length];
  else if (event.key === "Home") next = tabs[0];
  else if (event.key === "End") next = tabs[tabs.length - 1];
  else return;
  event.preventDefault();
  if (!next) return;
  selectTab(next);
  next.focus();
});

export function openSettings() {
  const size = document.documentElement.dataset.reading;
  for (const input of readingSize.querySelectorAll("input")) {
    input.checked = input.value === size;
  }
  if (currentTab) selectTab(currentTab);
  dialog.showModal();
  currentTab?.focus();
}

dialog.addEventListener("close", forgetNewToken);
