import { createEditor } from "./editor.js";
import { renderMarkdown } from "./markdown.js";
import { serializeMarkdown } from "./serialize.js";
import { createToolbar } from "./toolbar.js";

const DOC_PREFIX = "/d/";
const WIDE = window.matchMedia("(min-width: 960px)");
const MAX_LIST_PAGES = 50;
const SAVE_DELAY = 1000;

const app = document.getElementById("app");
const drawerToggle = document.getElementById("drawer-toggle");
const scrim = document.getElementById("scrim");
const docList = document.getElementById("doc-list");
const article = document.getElementById("doc");
const details = document.getElementById("details");
const statusText = document.getElementById("status-text");
const statusRetry = document.getElementById("status-retry");
const conflict = document.getElementById("conflict");
const conflictReload = document.getElementById("conflict-reload");
const conflictOverwrite = document.getElementById("conflict-overwrite");

let navigation = 0;
/** The open document: its path, the version it was loaded or saved at, and the markdown last saved. */
let current = null;
let saveTimer = null;
let saveQueue = Promise.resolve();
let saving = 0;

class ApiError extends Error {
  constructor(status) {
    super(`Request failed with status ${status}`);
    this.status = status;
  }
}

function encodePath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function docHref(path) {
  return DOC_PREFIX + encodePath(path);
}

/** The document path for the current URL, "" for the home page, or null if the URL is not valid. */
function currentPath() {
  const { pathname } = window.location;
  if (!pathname.startsWith(DOC_PREFIX)) {
    return pathname === "/" ? "" : null;
  }
  try {
    return pathname.slice(DOC_PREFIX.length).split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

async function api(url, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new ApiError(response.status);
  }
  return response.json();
}

function el(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

function formatDate(timestamp) {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(timestamp);
}

function folderOf(path) {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

// ---------------------------------------------------------------- drawer

function setDrawer(open) {
  app.dataset.drawer = open ? "open" : "closed";
  drawerToggle.setAttribute("aria-expanded", String(open));
}

drawerToggle.addEventListener("click", () => setDrawer(app.dataset.drawer !== "open"));
scrim.addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !WIDE.matches && app.dataset.drawer === "open") {
    setDrawer(false);
    drawerToggle.focus();
  }
});
WIDE.addEventListener("change", (event) => setDrawer(event.matches));

function errorMessage(error) {
  if (error instanceof ApiError && error.status === 401) {
    return "Your session has expired. Reload the page to sign in again.";
  }
  return "Could not load documents.";
}

async function loadList() {
  const items = [];
  let cursor = null;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const params = new URLSearchParams({ limit: "200" });
    if (cursor) {
      params.set("cursor", cursor);
    }
    const body = await api(`/api/documents?${params}`);
    items.push(...body.items);
    cursor = body.next_cursor;
    if (!cursor) {
      break;
    }
  }
  return items;
}

function compareByFolder(a, b) {
  const folderA = folderOf(a.path);
  const folderB = folderOf(b.path);
  if (folderA !== folderB) {
    return folderA < folderB ? -1 : 1;
  }
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

function renderList(items) {
  docList.replaceChildren();
  if (items.length === 0) {
    docList.append(el("p", { class: "drawer-note" }, ["No documents yet."]));
    return;
  }
  // Root documents first, then each folder under its own label.
  items.sort(compareByFolder);
  let folder = null;
  for (const item of items) {
    const itemFolder = folderOf(item.path);
    if (itemFolder !== folder) {
      folder = itemFolder;
      if (folder !== "") {
        docList.append(el("p", { class: "folder", title: folder }, [folder]));
      }
    }
    docList.append(el("a", { class: "doc-link", href: docHref(item.path), "data-path": item.path, title: item.path }, [item.title]));
  }
}

function markCurrent(path) {
  for (const link of docList.querySelectorAll(".doc-link")) {
    if (link.dataset.path === path) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }
}

// ---------------------------------------------------------------- saving

const STATUS = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
  error: "Couldn't save",
  conflict: "Not saved",
  signedOut: "Not saved · signed out",
};

function setStatus(state) {
  statusText.textContent = STATUS[state];
  statusRetry.hidden = state !== "error";
}

function showConflict(visible) {
  conflict.hidden = !visible;
}

function hasUnsavedChanges() {
  return current !== null && (saveTimer !== null || saving > 0 || serializeMarkdown(article) !== current.saved);
}

function updateTitle(meta) {
  document.title = `${meta.title} · Trama`;
  details.textContent = `${folderOf(meta.path) || meta.path} · Updated ${formatDate(meta.updated_at)}`;
  article.setAttribute("aria-label", meta.title);
  for (const link of docList.querySelectorAll(".doc-link")) {
    if (link.dataset.path === meta.path) {
      link.textContent = meta.title;
    }
  }
}

async function persist(overwrite) {
  const session = current;
  if (!session || (session.conflict && !overwrite)) {
    return;
  }
  const content = serializeMarkdown(article);
  if (content === session.saved && !overwrite) {
    setStatus(session.saved === session.loaded ? "idle" : "saved");
    return;
  }
  setStatus("saving");
  saving++;
  try {
    const body = overwrite ? { content } : { content, expected_updated_at: session.updatedAt };
    const meta = await api(`/api/documents/${encodePath(session.path)}`, { method: "PUT", body });
    session.saved = content;
    session.updatedAt = meta.updated_at;
    session.conflict = false;
    if (session === current) {
      showConflict(false);
      updateTitle(meta);
      setStatus(saveTimer === null ? "saved" : "saving");
    }
  } catch (error) {
    if (session !== current) {
      return;
    }
    if (error instanceof ApiError && error.status === 409) {
      session.conflict = true;
      showConflict(true);
      setStatus("conflict");
    } else if (error instanceof ApiError && error.status === 401) {
      setStatus("signedOut");
    } else {
      console.error(error);
      setStatus("error");
    }
  } finally {
    saving--;
  }
}

/** Saves now. Saves run one at a time, in order. */
function save(overwrite = false) {
  clearTimeout(saveTimer);
  saveTimer = null;
  saveQueue = saveQueue.then(() => persist(overwrite));
  return saveQueue;
}

function scheduleSave() {
  if (!current || current.conflict) {
    return;
  }
  setStatus("saving");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, SAVE_DELAY);
}

/** Saves pending edits before leaving the document. Resolves false if the user chooses to stay. */
async function leaveCurrent() {
  if (!current) {
    return true;
  }
  if (saveTimer !== null || saving > 0 || serializeMarkdown(article) !== current.saved) {
    await save();
  }
  return !hasUnsavedChanges() || window.confirm("Your latest changes have not been saved. Leave this document anyway?");
}

function openLink(link) {
  if (link.origin === window.location.origin && (link.pathname === "/" || link.pathname.startsWith(DOC_PREFIX))) {
    navigate(link.pathname);
  } else {
    window.open(link.href, "_blank", "noopener,noreferrer");
  }
}

let toolbar = null;
const editor = createEditor(article, {
  onChange: scheduleSave,
  onSave: () => save(),
  onOpenLink: openLink,
  onState: () => toolbar?.update(),
});
toolbar = createToolbar(document.getElementById("toolbar"), editor);

statusRetry.addEventListener("click", () => save());
conflictOverwrite.addEventListener("click", () => save(true));
conflictReload.addEventListener("click", () => {
  if (current) {
    current.conflict = false;
    loadDocument(current.path);
  }
});

window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedChanges()) {
    save();
    event.preventDefault();
    event.returnValue = "";
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && saveTimer !== null) {
    save();
  }
});

// ------------------------------------------------------------------ page

function closeDocument() {
  current = null;
  clearTimeout(saveTimer);
  saveTimer = null;
  editor.disable();
  showConflict(false);
  setStatus("idle");
  article.removeAttribute("aria-label");
}

function showNotice(title, message) {
  closeDocument();
  article.setAttribute("aria-live", "polite");
  article.replaceChildren(el("div", { class: "notice" }, [el("strong", {}, [title]), message]));
}

async function loadDocument(path) {
  const loading = ++navigation;
  closeDocument();
  article.setAttribute("aria-busy", "true");
  details.textContent = path;
  try {
    const doc = await api(`/api/documents/${encodePath(path)}`);
    if (loading !== navigation) {
      return;
    }
    article.removeAttribute("aria-live");
    editor.load(renderMarkdown(doc.content));
    // Compare against the editor's own serialization, so opening a document never rewrites it.
    const loaded = serializeMarkdown(article);
    current = { path: doc.path, updatedAt: doc.updated_at, saved: loaded, loaded, conflict: false };
    updateTitle(doc);
    window.scrollTo(0, 0);
  } catch (error) {
    if (loading !== navigation) {
      return;
    }
    if (error instanceof ApiError && error.status === 404) {
      document.title = "Not found · Trama";
      showNotice("Not found", "There is no document at this path.");
    } else if (error instanceof ApiError && error.status === 401) {
      showNotice("Signed out", errorMessage(error));
    } else {
      console.error(error);
      showNotice("Something went wrong", "The document could not be loaded.");
    }
  } finally {
    if (loading === navigation) {
      article.removeAttribute("aria-busy");
    }
  }
}

function route() {
  const path = currentPath();
  markCurrent(path);

  if (path === "") {
    navigation++;
    document.title = "Trama";
    details.textContent = "";
    showNotice("Trama", "Choose a document to start reading.");
    return;
  }
  if (path === null) {
    navigation++;
    document.title = "Not found · Trama";
    details.textContent = "";
    showNotice("Not found", "This page does not exist.");
    return;
  }
  loadDocument(path);
}

async function navigate(href) {
  if (!WIDE.matches) {
    setDrawer(false);
  }
  if (href === window.location.pathname || !(await leaveCurrent())) {
    return;
  }
  window.history.pushState(null, "", href);
  route();
}

document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  const link = event.target.closest("a[href]");
  // Links inside the editor are edited, not followed; the editor opens them on Cmd/Ctrl+click.
  if (!link || link.target || link.isContentEditable || link.origin !== window.location.origin) {
    return;
  }
  if (link.pathname === "/" || link.pathname.startsWith(DOC_PREFIX)) {
    event.preventDefault();
    navigate(link.pathname);
  }
});

window.addEventListener("popstate", async () => {
  if (current && currentPath() !== current.path && !(await leaveCurrent())) {
    // Stay: put the open document's URL back.
    window.history.pushState(null, "", docHref(current.path));
    markCurrent(current.path);
    return;
  }
  route();
});

// ------------------------------------------------------------------ boot

setDrawer(WIDE.matches);
route();
loadList()
  .then((items) => {
    renderList(items);
    markCurrent(currentPath());
  })
  .catch((error) => {
    console.error(error);
    docList.replaceChildren(el("p", { class: "drawer-note" }, [errorMessage(error)]));
  })
  .finally(() => docList.removeAttribute("aria-busy"));
