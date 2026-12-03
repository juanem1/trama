import { closeMenu, isDialogOpen, openDialog, toggleMenu } from "./dialogs.js";
import { createEditor } from "./editor.js";
import { renderMarkdown } from "./markdown.js";
import { serializeMarkdown } from "./serialize.js";
import { createToolbar } from "./toolbar.js";

const DOC_PREFIX = "/d/";
const WIDE = window.matchMedia("(min-width: 960px)");
const MAX_LIST_PAGES = 50;
const SAVE_DELAY = 1000;

const app = document.getElementById("app");
const drawer = document.getElementById("drawer");
const newDoc = document.getElementById("new-doc");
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
  constructor(status, message) {
    super(message ?? `Request failed with status ${status}`);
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
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.error?.message);
  }
  return response.status === 204 ? null : response.json();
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

function baseName(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}

function joinPath(folder, name) {
  return folder === "" ? name : `${folder}/${name}`;
}

const SVG = "http://www.w3.org/2000/svg";
const PLUS = [["path", { d: "M12 6v12" }], ["path", { d: "M6 12h12" }]];
const MORE = [6, 12, 18].map((cx) => ["circle", { cx, cy: 12, r: 1.1, fill: "currentColor" }]);

function icon(shapes) {
  const svg = document.createElementNS(SVG, "svg");
  const attributes = { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "aria-hidden": "true" };
  for (const [name, value] of Object.entries(attributes)) {
    svg.setAttribute(name, value);
  }
  for (const [tag, shapeAttributes] of shapes) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(shapeAttributes)) {
      shape.setAttribute(name, value);
    }
    svg.append(shape);
  }
  return svg;
}

function rowButton(action, label, shapes) {
  return el("button", { class: "row-action", type: "button", "data-action": action, "aria-label": label, title: label }, [icon(shapes)]);
}

// ---------------------------------------------------------------- drawer

function setDrawer(open) {
  app.dataset.drawer = open ? "open" : "closed";
  drawerToggle.setAttribute("aria-expanded", String(open));
}

drawerToggle.addEventListener("click", () => setDrawer(app.dataset.drawer !== "open"));
scrim.addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !isDialogOpen() && !WIDE.matches && app.dataset.drawer === "open") {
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
  closeMenu();
  docList.replaceChildren();
  if (items.length === 0) {
    docList.append(el("p", { class: "drawer-note" }, ["No documents yet."]));
    return;
  }
  // Root documents first, then each folder under its own label. Each group is a drop target.
  items.sort(compareByFolder);
  let group = null;
  for (const item of items) {
    const folder = folderOf(item.path);
    if (group === null || group.dataset.drop !== folder) {
      group = el("section", { class: "group", "data-drop": folder });
      if (folder !== "") {
        group.setAttribute("aria-label", folder);
        group.append(
          el("div", { class: "row folder-row", draggable: "true", "data-folder": folder }, [
            el("p", { class: "folder", title: folder }, [folder]),
            rowButton("new", `New document in ${folder}`, PLUS),
            rowButton("folder-menu", `Actions for folder ${folder}`, MORE),
          ]),
        );
      }
      docList.append(group);
    }
    group.append(
      el("div", { class: "row doc-row" }, [
        el("a", { class: "doc-link", href: docHref(item.path), "data-path": item.path, title: item.path, draggable: "true" }, [item.title]),
        rowButton("doc-menu", `Actions for ${item.title}`, MORE),
      ]),
    );
  }
}

async function refreshList() {
  try {
    renderList(await loadList());
    markCurrent(currentPath());
  } catch (error) {
    console.error(error);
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

function setDetails(path, updatedAt) {
  details.textContent = `${folderOf(path) || path} · Updated ${formatDate(updatedAt)}`;
}

function updateTitle(meta) {
  document.title = `${meta.title} · Trama`;
  setDetails(meta.path, meta.updated_at);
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
  return loadDocument(path);
}

async function navigate(href) {
  if (!WIDE.matches) {
    setDrawer(false);
  }
  if (href === window.location.pathname || !(await leaveCurrent())) {
    return;
  }
  window.history.pushState(null, "", href);
  await route();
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

// ------------------------------------------------------------- documents

function cleanPath(value) {
  return value.trim().replace(/^\/+/, "");
}

function toDocPath(value) {
  const path = cleanPath(value);
  return path === "" || path.endsWith(".md") ? path : `${path}.md`;
}

function toFolder(value) {
  return cleanPath(value).replace(/\/+$/, "");
}

function problemFor(error) {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Your session has expired. Reload the page to sign in again.";
    }
    if (error.status === 404) {
      return "It no longer exists. The list has been refreshed.";
    }
    if (error.status === 400 || error.status === 409) {
      return error.message;
    }
  }
  console.error(error);
  return "Something went wrong. Try again.";
}

function showProblem(problem) {
  openDialog({ heading: "Could not move", text: problem, confirmLabel: "OK", cancel: false, onSubmit: () => {} });
}

/** Saves pending edits first if the open document is affected by a move or delete. */
async function settle(affected) {
  if (current && affected(current.path)) {
    await save();
  }
}

function focusEnd() {
  const target = article.lastElementChild;
  if (!target) {
    return;
  }
  article.focus();
  const selection = window.getSelection();
  selection.selectAllChildren(target);
  selection.collapseToEnd();
}

async function createDocument(folder) {
  let created = null;
  const confirmed = await openDialog({
    heading: "New document",
    text: "Use / to put it in a folder.",
    value: folder === "" ? "" : `${folder}/`,
    confirmLabel: "Create",
    onSubmit: async (value) => {
      const path = toDocPath(value);
      if (path === "" || baseName(path) === ".md") {
        return "Enter a file name.";
      }
      try {
        await api("/api/documents", { method: "POST", body: { path, content: `# ${baseName(path).slice(0, -".md".length)}\n` } });
      } catch (error) {
        return problemFor(error);
      }
      created = path;
    },
  });
  if (!confirmed || created === null) {
    return;
  }
  await refreshList();
  await navigate(docHref(created));
  if (current?.path === created) {
    focusEnd();
  }
}

/** Resolves to an error message, or to nothing if the document moved. */
async function moveDocumentTo(from, to) {
  await settle((path) => path === from);
  let meta;
  try {
    meta = await api("/api/documents/move", { method: "POST", body: { from, to } });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      await refreshList();
    }
    return problemFor(error);
  }
  if (current?.path === from) {
    current.path = meta.path;
    window.history.replaceState(null, "", docHref(meta.path));
    updateTitle(meta);
  }
  await refreshList();
}

/** Resolves to an error message, or to nothing if the folder moved. */
async function moveFolderTo(from, to) {
  const inside = (path) => path.startsWith(`${from}/`);
  await settle(inside);
  try {
    await api("/api/folders/move", { method: "POST", body: { from, to } });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      await refreshList();
    }
    return problemFor(error);
  }
  if (current && inside(current.path)) {
    current.path = joinPath(to, current.path.slice(from.length + 1));
    window.history.replaceState(null, "", docHref(current.path));
    setDetails(current.path, current.updatedAt);
  }
  await refreshList();
}

function promptMoveDocument(path) {
  const nameStart = path.length - baseName(path).length;
  openDialog({
    heading: "Move or rename",
    text: "Use / to put it in a folder.",
    value: path,
    selection: [nameStart, path.length - ".md".length],
    confirmLabel: "Move",
    onSubmit: (value) => {
      const to = toDocPath(value);
      if (to === "" || baseName(to) === ".md") {
        return "Enter a file name.";
      }
      return to === path ? undefined : moveDocumentTo(path, to);
    },
  });
}

function promptMoveFolder(folder) {
  openDialog({
    heading: "Move or rename folder",
    text: "Every document in it moves too. Use / to put it in another folder.",
    value: folder,
    selection: [folder.length - baseName(folder).length, folder.length],
    confirmLabel: "Move",
    onSubmit: (value) => {
      const to = toFolder(value);
      if (to === "") {
        return "Enter a folder name.";
      }
      return to === folder ? undefined : moveFolderTo(folder, to);
    },
  });
}

function promptDelete(path, title) {
  openDialog({
    heading: "Delete document",
    text: `“${title}” (${path}) will be deleted. This cannot be undone.`,
    confirmLabel: "Delete",
    danger: true,
    onSubmit: async () => {
      await settle((open) => open === path);
      try {
        await api(`/api/documents/${encodePath(path)}`, { method: "DELETE" });
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) {
          return problemFor(error);
        }
      }
      if (current?.path === path) {
        closeDocument();
        window.history.pushState(null, "", "/");
        route();
      }
      await refreshList();
    },
  });
}

newDoc.addEventListener("click", () => createDocument(""));

docList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }
  const row = button.closest(".row");
  const { action } = button.dataset;
  if (action === "new") {
    createDocument(row.dataset.folder);
  } else if (action === "folder-menu") {
    const { folder } = row.dataset;
    toggleMenu(button, `Folder ${folder}`, [{ label: "Move or rename…", run: () => promptMoveFolder(folder) }]);
  } else if (action === "doc-menu") {
    const link = row.querySelector(".doc-link");
    const { path } = link.dataset;
    const title = link.textContent;
    toggleMenu(button, title, [
      { label: "Move or rename…", run: () => promptMoveDocument(path) },
      { label: "Delete…", danger: true, run: () => promptDelete(path, title) },
    ]);
  }
});

// ------------------------------------------------------------ drag and drop

const DRAG_TYPE = "application/x-trama-path";
/** What is being dragged: `{ kind: "doc" | "folder", path }`. */
let drag = null;
let dropTarget = null;

/** Where the dragged item would end up if dropped in `folder`, or null if it cannot go there. */
function destination(folder) {
  if (!drag) {
    return null;
  }
  if (drag.kind === "folder" && (folder === drag.path || folder.startsWith(`${drag.path}/`))) {
    return null;
  }
  const to = joinPath(folder, baseName(drag.path));
  return to === drag.path ? null : to;
}

function setDropTarget(zone) {
  if (zone === dropTarget) {
    return;
  }
  dropTarget?.classList.remove("drop-target");
  dropTarget = zone;
  zone?.classList.add("drop-target");
}

function endDrag() {
  drag = null;
  setDropTarget(null);
  delete drawer.dataset.dragging;
}

docList.addEventListener("dragstart", (event) => {
  const link = event.target.closest(".doc-link");
  const folderRow = event.target.closest(".folder-row");
  if (link) {
    drag = { kind: "doc", path: link.dataset.path };
  } else if (folderRow) {
    drag = { kind: "folder", path: folderRow.dataset.folder };
  } else {
    return;
  }
  closeMenu();
  event.dataTransfer.effectAllowed = "move";
  // A private type, so dropping into the editor or elsewhere inserts nothing.
  event.dataTransfer.setData(DRAG_TYPE, drag.path);
  // Changing the DOM during dragstart can cancel the drag in some browsers.
  requestAnimationFrame(() => {
    if (drag) {
      drawer.dataset.dragging = "true";
    }
  });
});

drawer.addEventListener("dragover", (event) => {
  const zone = drag ? event.target.closest("[data-drop]") : null;
  if (!zone || destination(zone.dataset.drop) === null) {
    setDropTarget(null);
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  setDropTarget(zone);
});

drawer.addEventListener("dragleave", (event) => {
  if (!drawer.contains(event.relatedTarget)) {
    setDropTarget(null);
  }
});

drawer.addEventListener("drop", async (event) => {
  const zone = drag ? event.target.closest("[data-drop]") : null;
  if (!zone) {
    return;
  }
  event.preventDefault();
  const { kind, path } = drag;
  const to = destination(zone.dataset.drop);
  endDrag();
  if (to === null) {
    return;
  }
  const problem = kind === "doc" ? await moveDocumentTo(path, to) : await moveFolderTo(path, to);
  if (problem) {
    showProblem(problem);
  }
});

drawer.addEventListener("dragend", endDrag);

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
