import { closeMenu, isDialogOpen, openDialog, toggleMenu } from "./dialogs";
import { byId, closest, find } from "./dom";
import { createEditor, type Editor } from "./editor";
import { fileUrl, renderMarkdown } from "./markdown";
import { createSearch } from "./search";
import { serializeMarkdown } from "./serialize";
import { openSettings } from "./settings";
import { createToolbar } from "./toolbar";
import type { Document, DocumentMeta, DocumentSummary, FileMeta, ListItem, Page, SearchResult } from "./types";
import { createImageViewer } from "./viewer";

const DOC_PREFIX = "/d/";
const WIDE = window.matchMedia("(min-width: 960px)");
const MAX_LIST_PAGES = 50;
const SAVE_DELAY = 1000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 1024 * 1024;
// The raster types documents can show. The server decides by content, not by this list.
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];
// The macOS app marks the page before this script runs. It works on a local folder.
const DESKTOP = document.documentElement.dataset.shell === "desktop";

const app = byId("app");
const drawer = byId("drawer");
const newDoc = byId("new-doc");
const uploadButton = byId("upload");
const signOut = byId("sign-out");
const settingsButton = byId("settings");
const searchButton = byId("search");
const fileInput = byId("file-input", HTMLInputElement);
const dropRoot = byId("drop-root");
const drawerToggle = byId("drawer-toggle");
const scrim = byId("scrim");
const docList = byId("doc-list");
const article = byId("doc");
const details = byId("details");
const barPath = byId("bar-path");
const modeSwitch = byId("mode-switch");
const raw = byId("raw", HTMLTextAreaElement);
const statusText = byId("status-text");
const statusRetry = byId("status-retry");
const syncStatus = byId("sync-status");
const conflict = byId("conflict");
const conflictReload = byId("conflict-reload");
const conflictOverwrite = byId("conflict-overwrite");

/** The open document. `source` is its markdown as stored, `saved` as the editor last saved or loaded it. */
interface Session {
  path: string;
  updatedAt: number;
  saved: string;
  loaded: string;
  source: string;
  conflict: boolean;
  deleted?: boolean;
}

/** A file shown on its page. `deleted` marks one deleted in the desktop app's folder. */
type ViewedFile = FileMeta & { deleted?: boolean };

/** Where the editor inserts images. */
type InsertRange = Parameters<Editor["insertImages"]>[1];

let navigation = 0;
/** The open document: its path, the version it was loaded or saved at, and the markdown last saved. */
let current: Session | null = null;
/** The path of the file shown, when the page shows a file instead of a document. */
let viewing: string | null = null;
/** The metadata of the file shown, to tell when it changes in the desktop app's folder. */
let viewedFile: ViewedFile | null = null;
/** The image viewer on the file's page, and the object URL an SVG is shown from. */
let viewer: ReturnType<typeof createImageViewer> | null = null;
let viewerUrl: string | null = null;
/** Counts file previews, so an SVG that finishes loading after the page changed is dropped. */
let previews = 0;
let saveTimer: number | null = null;
let saveQueue: Promise<void> = Promise.resolve();
let saving = 0;
/** Whether the open document is shown as markdown source instead of in the editor. */
let rawMode = false;

class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message?: string) {
    super(message ?? `Request failed with status ${status}`);
    this.status = status;
  }
}

function encodePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function docHref(path: string) {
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

/** Sends `body` as JSON, or `raw` (a File or Blob) as the request body as-is. */
async function api<T = unknown>(
  url: string,
  { method = "GET", body, raw }: { method?: string; body?: unknown; raw?: Blob } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  } else if (raw !== undefined) {
    headers["Content-Type"] = "application/octet-stream";
  }
  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? raw : JSON.stringify(body),
    credentials: "same-origin",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.error?.message);
  }
  return response.status === 204 ? (null as T) : response.json();
}

function el(tag: string, attributes: Record<string, string> = {}, children: (Node | string)[] = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(timestamp);
}

function folderOf(path: string) {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** How a path is shown in the bar. */
function displayPath(path: string) {
  return `/${path}`;
}

/** Shows `path` in the bar, or nothing for "". */
function setPath(path: string) {
  barPath.textContent = path ? displayPath(path) : "";
}

function baseName(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

function joinPath(folder: string, name: string) {
  return folder === "" ? name : `${folder}/${name}`;
}

function isDocPath(path: string) {
  return path.endsWith(".md");
}

function formatSize(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

const SVG = "http://www.w3.org/2000/svg";

type Shape = [tag: string, attributes: Record<string, string | number>];

const PLUS: Shape[] = [["path", { d: "M12 6v12" }], ["path", { d: "M6 12h12" }]];
const MORE = [6, 12, 18].map((cx): Shape => ["circle", { cx, cy: 12, r: 1.1, fill: "currentColor" }]);
const UPLOAD: Shape[] = [["path", { d: "M12 15V6" }], ["path", { d: "M8.5 9.5L12 6l3.5 3.5" }], ["path", { d: "M6 14.5v2.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-2.5" }]];
const FILE_ICON: Shape[] = [["path", { d: "M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" }], ["path", { d: "M14 3.5V8h4.5" }]];
const IMAGE_ICON: Shape[] = [["rect", { x: 4, y: 5, width: 16, height: 14, rx: 2 }], ["circle", { cx: 9, cy: 10, r: 1.25 }], ["path", { d: "M20 15l-4.5-4.5L7 19" }]];
const PDF_ICON: Shape[] = [...FILE_ICON, ["path", { d: "M9 13h6" }], ["path", { d: "M9 16.5h4" }]];
const DOC_ICON: Shape[] = [...FILE_ICON, ["path", { d: "M9 12h6" }], ["path", { d: "M9 15h6" }], ["path", { d: "M9 18h3.5" }]];

/**
 * SVG is never served as an image (it can hold script), so the server calls it a plain file.
 * The page shows it itself, from its bytes, in an `<img>`, where it cannot run script.
 */
function isSvg(file: FileMeta) {
  return file.content_type === "application/octet-stream" && file.path.toLowerCase().endsWith(".svg");
}

function fileIcon(file: FileMeta) {
  if (IMAGE_TYPES.includes(file.content_type) || isSvg(file)) {
    return IMAGE_ICON;
  }
  return file.content_type === "application/pdf" ? PDF_ICON : FILE_ICON;
}

function icon(shapes: Shape[]) {
  const svg = document.createElementNS(SVG, "svg");
  const attributes = { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "aria-hidden": "true" };
  for (const [name, value] of Object.entries(attributes)) {
    svg.setAttribute(name, String(value));
  }
  for (const [tag, shapeAttributes] of shapes) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(shapeAttributes)) {
      shape.setAttribute(name, String(value));
    }
    svg.append(shape);
  }
  return svg;
}

function rowButton(action: string, label: string, shapes: Shape[]) {
  return el("button", { class: "row-action", type: "button", "data-action": action, "aria-label": label, title: label }, [icon(shapes)]);
}

// ---------------------------------------------------------------- drawer

function setDrawer(open: boolean) {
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

function errorMessage(error: unknown) {
  if (error instanceof ApiError && error.status === 401) {
    return "Your session has expired. Reload the page to sign in again.";
  }
  return "Could not load documents.";
}

async function loadPages<T>(url: string) {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const params = new URLSearchParams({ limit: "200" });
    if (cursor) {
      params.set("cursor", cursor);
    }
    const body = await api<Page<T>>(`${url}?${params}`);
    items.push(...body.items);
    cursor = body.next_cursor;
    if (!cursor) {
      break;
    }
  }
  return items;
}

/** Documents and files, together: they share folders. */
async function loadList(): Promise<ListItem[]> {
  const [documents, files] = await Promise.all([loadPages<DocumentSummary>("/api/documents"), loadPages<FileMeta>("/api/files")]);
  return [...documents.map((item) => ({ ...item, kind: "doc" as const })), ...files.map((item) => ({ ...item, kind: "file" as const }))];
}

function byPath(a: { path: string }, b: { path: string }) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/** Items grouped by folder, with each folder inside its parent: `{ path, items, folders }`. */
interface Folder {
  path: string;
  items: ListItem[];
  folders: Map<string, Folder>;
}

function buildTree(items: ListItem[]) {
  const root: Folder = { path: "", items: [], folders: new Map() };
  const folderNode = (path: string): Folder => {
    if (path === "") {
      return root;
    }
    const parent = folderNode(folderOf(path));
    let folder = parent.folders.get(path);
    if (!folder) {
      folder = { path, items: [], folders: new Map() };
      parent.folders.set(path, folder);
    }
    return folder;
  };
  for (const item of items) {
    folderNode(folderOf(item.path)).items.push(item);
  }
  return root;
}

/** Folders shown open in the drawer. All start closed; the ones holding the open page are opened. */
const openFolders = new Set<string>();
const CHEVRON: Shape[] = [["path", { d: "M10 7.5l4.5 4.5-4.5 4.5" }]];

function itemRow(item: ListItem) {
  if (item.kind === "file") {
    const name = baseName(item.path);
    return el("div", { class: "row doc-row" }, [
      el("a", { class: "doc-link file-link", href: docHref(item.path), "data-path": item.path, "data-kind": "file", title: item.path, draggable: "true" }, [
        icon(fileIcon(item)),
        el("span", { class: "file-name" }, [name]),
      ]),
      rowButton("file-menu", `Actions for ${name}`, MORE),
    ]);
  }
  return el("div", { class: "row doc-row" }, [
    el("a", { class: "doc-link", href: docHref(item.path), "data-path": item.path, "data-kind": "doc", title: item.path, draggable: "true" }, [item.title]),
    rowButton("doc-menu", `Actions for ${item.title}`, MORE),
  ]);
}

/** A folder and everything in it. The section is a drop target; its children hide when closed. */
function folderSection(node: Folder, index: { next: number }): HTMLElement {
  const folder = node.path;
  const open = openFolders.has(folder);
  const id = `folder-${index.next++}`;
  const children = el("div", { class: "folder-children", id }, [
    ...node.items.sort(byPath).map(itemRow),
    ...[...node.folders.values()].sort(byPath).map((child) => folderSection(child, index)),
  ]);
  children.hidden = !open;
  return el("section", { class: "group", "data-drop": folder, "aria-label": folder }, [
    el("div", { class: "row folder-row", draggable: "true", "data-folder": folder }, [
      el("button", { class: "folder-toggle", type: "button", "data-action": "toggle", "aria-expanded": String(open), "aria-controls": id, title: folder }, [
        icon(CHEVRON),
        el("span", { class: "folder" }, [baseName(folder)]),
      ]),
      rowButton("upload", `Upload files to ${folder}`, UPLOAD),
      rowButton("new", `New document in ${folder}`, PLUS),
      rowButton("folder-menu", `Actions for folder ${folder}`, MORE),
    ]),
    children,
  ]);
}

/** What the drawer shows, to re-render it only when that changes. */
function listSignature(items: ListItem[]) {
  return items
    .map((item) => [item.kind, item.path, item.kind === "doc" ? item.title : item.content_type].join("\t"))
    .sort()
    .join("\n");
}

let shownList: string | null = null;
/** The documents and files the drawer shows, for search. */
let listItems: ListItem[] = [];

function renderList(items: ListItem[]) {
  shownList = listSignature(items);
  listItems = items;
  closeMenu();
  docList.replaceChildren();
  if (items.length === 0) {
    docList.append(el("p", { class: "drawer-note" }, ["Nothing here yet."]));
    return;
  }
  // Root items first, then each folder as a tree. Each group is a drop target.
  const tree = buildTree(items);
  if (tree.items.length > 0) {
    docList.append(el("section", { class: "group", "data-drop": "" }, tree.items.sort(byPath).map(itemRow)));
  }
  const index = { next: 0 };
  for (const node of [...tree.folders.values()].sort(byPath)) {
    docList.append(folderSection(node, index));
  }
}

function setFolderOpen(folder: string, open: boolean) {
  if (open) {
    openFolders.add(folder);
  } else {
    openFolders.delete(folder);
  }
  const row = [...docList.querySelectorAll<HTMLElement>(".folder-row")].find((candidate) => candidate.dataset.folder === folder);
  if (row) {
    find(row, ".folder-toggle").setAttribute("aria-expanded", String(open));
    (row.nextElementSibling as HTMLElement).hidden = !open;
  }
}

/** Opens `folder` and every folder it is in. */
function revealFolder(folder: string) {
  for (let path = folder; path !== ""; path = folderOf(path)) {
    setFolderOpen(path, true);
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

function markCurrent(path: string | null) {
  if (path) {
    revealFolder(folderOf(path));
  }
  for (const link of docList.querySelectorAll<HTMLElement>(".doc-link")) {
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

function setStatus(state: keyof typeof STATUS) {
  statusText.textContent = STATUS[state];
  statusRetry.hidden = state !== "error";
}

function showConflict(visible: boolean) {
  conflict.hidden = !visible;
}

/** The markdown of the open document as it is on screen. */
function currentMarkdown() {
  return rawMode ? raw.value : serializeMarkdown(article);
}

function hasUnsavedChanges() {
  return current !== null && (saveTimer !== null || saving > 0 || currentMarkdown() !== current.saved);
}

function setDetails(path: string, updatedAt: number) {
  setPath(path);
  details.textContent = `Updated ${formatDate(updatedAt)}`;
}

function updateTitle(meta: DocumentSummary) {
  document.title = `${meta.title} · Trama`;
  setDetails(meta.path, meta.updated_at);
  article.setAttribute("aria-label", meta.title);
  const item = listItems.find((candidate) => candidate.kind === "doc" && candidate.path === meta.path);
  if (item?.kind === "doc") {
    item.title = meta.title;
  }
  for (const link of docList.querySelectorAll<HTMLElement>(".doc-link")) {
    if (link.dataset.path === meta.path) {
      link.textContent = meta.title;
    }
  }
}

async function persist(overwrite: boolean) {
  const session = current;
  if (!session || (session.conflict && !overwrite)) {
    return;
  }
  const content = currentMarkdown();
  if (content === session.saved && !overwrite) {
    setStatus(session.saved === session.loaded ? "idle" : "saved");
    return;
  }
  setStatus("saving");
  saving++;
  try {
    // The desktop app works on a local folder: the last save wins over changes made outside it.
    const body = overwrite || DESKTOP ? { content } : { content, expected_updated_at: session.updatedAt };
    const meta = await putDocument(session.path, body);
    session.saved = content;
    session.source = content;
    session.updatedAt = meta.updated_at;
    session.conflict = false;
    session.deleted = false;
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

/** Saves a document. In the desktop app, saving one deleted outside the app writes it again. */
async function putDocument(path: string, body: { content: string; expected_updated_at?: number }) {
  try {
    return await api<DocumentMeta>(`/api/documents/${encodePath(path)}`, { method: "PUT", body });
  } catch (error) {
    if (DESKTOP && error instanceof ApiError && error.status === 404) {
      return api<DocumentMeta>("/api/documents", { method: "POST", body: { path, content: body.content } });
    }
    throw error;
  }
}

/** Saves now. Saves run one at a time, in order. */
function save(overwrite = false) {
  clearTimeout(saveTimer ?? undefined);
  saveTimer = null;
  saveQueue = saveQueue.then(() => persist(overwrite));
  return saveQueue;
}

function scheduleSave() {
  if (!current || current.conflict) {
    return;
  }
  setStatus("saving");
  clearTimeout(saveTimer ?? undefined);
  saveTimer = setTimeout(save, SAVE_DELAY);
}

/** Saves pending edits before leaving the document. Resolves false if the user chooses to stay. */
async function leaveCurrent() {
  if (!current) {
    return true;
  }
  if (saveTimer !== null || saving > 0 || currentMarkdown() !== current.saved) {
    await save();
  }
  return !hasUnsavedChanges() || window.confirm("Your latest changes have not been saved. Leave this document anyway?");
}

function openLink(link: HTMLAnchorElement) {
  if (link.origin === window.location.origin && (link.pathname === "/" || link.pathname.startsWith(DOC_PREFIX))) {
    navigate(link.pathname);
  } else {
    window.open(link.href, "_blank", "noopener,noreferrer");
  }
}

let toolbar: ReturnType<typeof createToolbar> | null = null;
const editor = createEditor(article, {
  onChange: scheduleSave,
  onSave: () => save(),
  onOpenLink: openLink,
  onState: () => toolbar?.update(),
  onPickImages: (range) => pickFiles(IMAGE_TYPES.join(","), (files) => addImages(files, range)),
  onDropFiles: (files, range) => addImages(files, range),
});
toolbar = createToolbar(byId("toolbar"), editor);

settingsButton.addEventListener("click", openSettings);

const search = createSearch({
  items: () => listItems,
  search: async (query) => (await api<{ items: SearchResult[] }>(`/api/search?${new URLSearchParams({ q: query, limit: "20" })}`)).items,
  open: (path) => navigate(docHref(path)),
  icon: (item) => icon(item.kind === "doc" ? DOC_ICON : fileIcon(item)),
});
searchButton.title = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "Search (⌘⇧F)" : "Search (Ctrl+Shift+F)";
searchButton.addEventListener("click", () => {
  closeMenu();
  search.open();
});
// In the capture phase, before the editor sees the keys.
document.addEventListener(
  "keydown",
  (event) => {
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      if (search.isOpen() || !isDialogOpen()) {
        closeMenu();
        search.open();
      }
    }
  },
  true,
);

signOut.addEventListener("click", async () => {
  if (await leaveCurrent()) {
    // Cloudflare Access serves this path on the app's hostname and clears the session.
    window.location.assign("/cdn-cgi/access/logout");
  }
});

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

// ------------------------------------------------------------ raw markdown

/** Grows the source view to fit its text, so the page scrolls instead of the textarea. */
function fitRaw() {
  const { scrollY } = window;
  raw.style.height = "auto";
  raw.style.height = `${raw.scrollHeight}px`;
  window.scrollTo(0, scrollY);
}

function showMode() {
  article.hidden = rawMode;
  raw.hidden = !rawMode;
  for (const button of modeSwitch.querySelectorAll<HTMLElement>("[data-mode]")) {
    button.setAttribute("aria-pressed", String((button.dataset.mode === "raw") === rawMode));
  }
}

/** Switches the open document between the editor ("edit") and its markdown source ("raw"). */
async function setMode(mode: string | undefined) {
  const session = current;
  if (!session || (mode === "raw") === rawMode) {
    return;
  }
  if (mode === "raw") {
    const markdown = serializeMarkdown(article);
    // Without unsaved edits, show the source exactly as stored, not in the editor's canonical style.
    if (markdown === session.saved) {
      raw.value = session.source;
      session.saved = session.source;
    } else {
      raw.value = markdown;
    }
    editor.disable();
    rawMode = true;
    showMode();
    fitRaw();
    raw.focus();
    raw.setSelectionRange(0, 0);
    return;
  }
  if (hasUnsavedChanges()) {
    await save();
  }
  if (session !== current || !rawMode) {
    return;
  }
  const markdown = raw.value;
  rawMode = false;
  editor.load(renderMarkdown(markdown));
  showMode();
  // Like opening a document, going back to the editor never rewrites saved source.
  if (session.saved === markdown) {
    session.saved = serializeMarkdown(article);
  }
}

function resetMode() {
  rawMode = false;
  raw.value = "";
  modeSwitch.hidden = true;
  showMode();
}

modeSwitch.addEventListener("click", (event) => {
  const button = closest(event.target, "[data-mode]");
  if (button) {
    setMode(button.dataset.mode);
  }
});

raw.addEventListener("input", () => {
  fitRaw();
  scheduleSave();
});

raw.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
    event.preventDefault();
    save();
  }
});

window.addEventListener("resize", () => {
  if (rawMode) {
    fitRaw();
  }
});

// ------------------------------------------------------------------ page

function closeViewer() {
  previews++;
  viewer?.destroy();
  viewer = null;
  if (viewerUrl !== null) {
    URL.revokeObjectURL(viewerUrl);
    viewerUrl = null;
  }
}

function closeDocument() {
  current = null;
  viewing = null;
  viewedFile = null;
  closeViewer();
  clearTimeout(saveTimer ?? undefined);
  saveTimer = null;
  editor.disable();
  resetMode();
  showConflict(false);
  setStatus("idle");
  article.removeAttribute("aria-label");
}

function showNotice(title: string, message: string) {
  closeDocument();
  article.setAttribute("aria-live", "polite");
  article.replaceChildren(el("div", { class: "notice" }, [el("strong", {}, [title]), message]));
}

async function loadDocument(path: string) {
  const loading = ++navigation;
  closeDocument();
  article.setAttribute("aria-busy", "true");
  setPath(path);
  details.textContent = "";
  try {
    const doc = await api<Document>(`/api/documents/${encodePath(path)}`);
    if (loading !== navigation) {
      return;
    }
    article.removeAttribute("aria-live");
    editor.load(renderMarkdown(doc.content));
    // Compare against the editor's own serialization, so opening a document never rewrites it.
    const loaded = serializeMarkdown(article);
    current = { path: doc.path, updatedAt: doc.updated_at, saved: loaded, loaded, source: doc.content, conflict: false };
    modeSwitch.hidden = false;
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

function fileKind(file: FileMeta) {
  if (IMAGE_TYPES.includes(file.content_type)) {
    return `${file.content_type.slice("image/".length).toUpperCase()} image`;
  }
  if (isSvg(file)) {
    return "SVG image";
  }
  return file.content_type === "application/pdf" ? "PDF" : "File";
}

/** A markdown image for a file: the name without its extension as the alt text. */
function imageMarkdown(path: string) {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  const alt = (dot > 0 ? name.slice(0, dot) : name).replace(/[\\[\]]/g, (char) => "\\" + char);
  return `![${alt}](${fileUrl(path).replace(/[()]/g, (char) => "\\" + char)})`;
}

function textButton(label: string, attributes: Record<string, string> = {}) {
  return el("button", { class: "text-button", type: "button", ...attributes }, [label]);
}

/** `fresh` asks for the preview again, past the cache, after the file changed in the desktop app's folder. */
function showFile(file: FileMeta, fresh = false) {
  const name = baseName(file.path);
  const url = fileUrl(file.path);
  const image = IMAGE_TYPES.includes(file.content_type);
  viewing = file.path;
  viewedFile = file;
  document.title = `${name} · Trama`;
  setPath(file.path);
  details.textContent = `Uploaded ${formatDate(file.created_at)}`;
  article.removeAttribute("aria-live");
  article.setAttribute("aria-label", name);

  const actions = el("div", { class: "file-actions" });
  const download = el("a", { class: "text-button strong", href: url, download: name }, ["Download"]);
  // A file with a viewer downloads from the viewer's toolbar.
  if (!image) {
    actions.append(download);
  }
  if (file.content_type === "application/pdf") {
    actions.append(el("a", { class: "text-button", href: url, target: "_blank", rel: "noopener" }, ["Open"]));
  }
  if (image) {
    const copy = textButton("Copy markdown");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(imageMarkdown(file.path));
        copy.textContent = "Copied";
      } catch {
        copy.textContent = "Could not copy";
      }
      setTimeout(() => (copy.textContent = "Copy markdown"), 1500);
    });
    actions.append(copy);
  }

  const src = fresh ? `${url}?v=${Date.now()}` : url;
  closeViewer();
  let preview: HTMLElement[] = [];
  if (image) {
    viewer = createImageViewer({ src, alt: name, download: { href: url, name } });
    preview = [viewer.element];
  } else if (isSvg(file)) {
    const slot = el("div", { class: "viewer" }, [el("p", { class: "viewer-note" }, ["Loading…"])]);
    preview = [slot];
    showSvg(slot, src, name, download);
  }
  article.replaceChildren(
    el("div", { class: "file-view" }, [
      el("h1", { class: "file-title" }, [name]),
      el("p", { class: "file-meta" }, [`${fileKind(file)} · ${formatSize(file.size)} · Uploaded by ${file.created_by}`]),
      ...preview,
      actions,
    ]),
  );
}

// An SVG document: optional declarations, comments, and doctype, then the <svg> element.
const SVG_START = /^\s*(?:<\?[\s\S]*?\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?\s*>\s*)*<svg[\s>/]/i;

/**
 * Downloads the SVG at `src` and shows it in a viewer in place of `slot`, from an object URL.
 * The viewer's toolbar then takes over from the page's `download` link.
 */
async function showSvg(slot: HTMLElement, src: string, name: string, download: HTMLElement) {
  const shown = previews;
  let bytes: ArrayBuffer;
  try {
    const response = await fetch(src, { credentials: "same-origin" });
    if (!response.ok) {
      throw new ApiError(response.status);
    }
    bytes = await response.arrayBuffer();
  } catch (error) {
    console.error(error);
    if (shown === previews) {
      slot.replaceChildren(el("p", { class: "viewer-note" }, ["The image could not be loaded."]));
    }
    return;
  }
  if (shown !== previews) {
    return;
  }
  if (!SVG_START.test(new TextDecoder().decode(bytes.slice(0, 64 * 1024)))) {
    slot.replaceChildren(el("p", { class: "viewer-note" }, ["This file is not an SVG image."]));
    return;
  }
  viewerUrl = URL.createObjectURL(new Blob([bytes], { type: "image/svg+xml" }));
  viewer = createImageViewer({ src: viewerUrl, alt: name, vector: true, download: { href: download.getAttribute("href") ?? "", name } });
  download.remove();
  slot.replaceWith(viewer.element);
}

async function loadFile(path: string) {
  const loading = ++navigation;
  closeDocument();
  article.setAttribute("aria-busy", "true");
  setPath(path);
  details.textContent = "";
  try {
    const file = await api<FileMeta>(`/api/files/${encodePath(path)}`);
    if (loading === navigation) {
      showFile(file);
    }
  } catch (error) {
    if (loading !== navigation) {
      return;
    }
    if (error instanceof ApiError && error.status === 404) {
      document.title = "Not found · Trama";
      showNotice("Not found", "There is no file at this path.");
    } else if (error instanceof ApiError && error.status === 401) {
      showNotice("Signed out", errorMessage(error));
    } else {
      console.error(error);
      showNotice("Something went wrong", "The file could not be loaded.");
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
    setPath("");
    details.textContent = "";
    showNotice("Trama", "Choose a document to start reading.");
    return;
  }
  if (path === null) {
    navigation++;
    document.title = "Not found · Trama";
    setPath("");
    details.textContent = "";
    showNotice("Not found", "This page does not exist.");
    return;
  }
  return isDocPath(path) ? loadDocument(path) : loadFile(path);
}

async function navigate(href: string) {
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
  const link = closest<HTMLAnchorElement>(event.target, "a[href]");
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

function cleanPath(value: string) {
  return value.trim().replace(/^\/+/, "");
}

function toDocPath(value: string) {
  const path = cleanPath(value);
  return path === "" || path.endsWith(".md") ? path : `${path}.md`;
}

function toFolder(value: string) {
  return cleanPath(value).replace(/\/+$/, "");
}

function problemFor(error: unknown) {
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

function showProblem(problem: string) {
  openDialog({ heading: "Could not move", text: problem, confirmLabel: "OK", cancel: false, onSubmit: () => {} });
}

/** Saves pending edits first if the open document is affected by a move or delete. */
async function settle(affected: (path: string) => boolean) {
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
  if (!selection) {
    return;
  }
  selection.selectAllChildren(target);
  selection.collapseToEnd();
}

async function createDocument(folder: string) {
  let created = null as string | null;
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
async function moveDocumentTo(from: string, to: string) {
  await settle((path) => path === from);
  let meta: DocumentMeta;
  try {
    meta = await api<DocumentMeta>("/api/documents/move", { method: "POST", body: { from, to } });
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
async function moveFolderTo(from: string, to: string) {
  const inside = (path: string) => path.startsWith(`${from}/`);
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
  } else if (viewing && inside(viewing)) {
    window.history.replaceState(null, "", docHref(joinPath(to, viewing.slice(from.length + 1))));
    route();
  }
  await refreshList();
}

function promptMoveDocument(path: string) {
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

function promptMoveFolder(folder: string) {
  openDialog({
    heading: "Move or rename folder",
    text: "Everything in it moves too. Use / to put it in another folder.",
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

function promptDelete(path: string, title: string) {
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
uploadButton.addEventListener("click", () => pickFiles("", (files) => uploadFiles(files, "")));

// ----------------------------------------------------------------- files

class UploadError extends Error {}

let onPick: ((files: File[]) => void) | null = null;

/** Opens the system file picker. `accept` limits the types it offers. */
function pickFiles(accept: string, handler: (files: File[]) => void) {
  onPick = handler;
  fileInput.accept = accept;
  fileInput.value = "";
  fileInput.click();
}

fileInput.addEventListener("change", () => {
  const files = [...(fileInput.files ?? [])];
  const handler = onPick;
  onPick = null;
  fileInput.value = "";
  if (files.length > 0 && handler) {
    handler(files);
  }
});

/** "name.png" → "name (2).png", for a free name when the first one is taken. */
function numbered(name: string, n: number) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

/**
 * Uploads one file into `folder`, picking a free name if needed. A markdown
 * file becomes a document. Resolves to `{ kind, path, meta }`.
 */
type Uploaded = { kind: "doc"; path: string; meta: DocumentMeta } | { kind: "file"; path: string; meta: FileMeta };

async function uploadFile(file: File, folder: string): Promise<Uploaded> {
  const markdown = /\.md$/i.test(file.name);
  if (markdown && file.size > MAX_DOCUMENT_BYTES) {
    throw new UploadError("Documents must be at most 1 MB.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new UploadError("Files must be at most 10 MB.");
  }
  const content = markdown ? await file.text() : null;
  const name = markdown ? file.name.replace(/\.md$/i, ".md") : file.name;
  for (let n = 1; n <= 50; n++) {
    const path = joinPath(folder, n === 1 ? name : numbered(name, n));
    try {
      if (markdown) {
        const meta = await api<DocumentMeta>("/api/documents", { method: "POST", body: { path, content } });
        return { kind: "doc", path: meta.path, meta };
      }
      const meta = await api<FileMeta>(`/api/files?${new URLSearchParams({ path })}`, { method: "POST", raw: file });
      return { kind: "file", path: meta.path, meta };
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) {
        throw error;
      }
    }
  }
  throw new UploadError("There are too many files with this name.");
}

function uploadProblem(error: unknown) {
  if (error instanceof UploadError) {
    return error.message;
  }
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Your session has expired. Reload the page to sign in again.";
    }
    if (error.status === 400 || error.status === 413) {
      return error.message;
    }
  }
  console.error(error);
  return "Something went wrong. Try again.";
}

/** Uploads files one at a time into `folder`. Resolves to the ones that were uploaded. */
async function uploadFiles(files: File[], folder: string) {
  revealFolder(folder);
  const uploaded: Uploaded[] = [];
  const problems: string[] = [];
  for (const [index, file] of files.entries()) {
    const text = files.length === 1 ? "Uploading…" : `Uploading ${index + 1} of ${files.length}…`;
    statusText.textContent = text;
    statusRetry.hidden = true;
    try {
      uploaded.push(await uploadFile(file, folder));
    } catch (error) {
      problems.push(`${file.name}: ${uploadProblem(error)}`);
    }
  }
  if (statusText.textContent?.startsWith("Uploading")) {
    statusText.textContent = "";
  }
  if (uploaded.length > 0) {
    await refreshList();
  }
  if (problems.length > 0) {
    const heading = problems.length === 1 ? "Could not upload a file" : `Could not upload ${problems.length} files`;
    openDialog({ heading, text: problems.join("\n"), confirmLabel: "OK", cancel: false, onSubmit: () => {} });
  }
  return uploaded;
}

/** Uploads images to the open document's folder and adds them at `range`. */
async function addImages(files: File[], range: InsertRange) {
  const session = current;
  if (!session) {
    return;
  }
  const images = files.filter((file) => IMAGE_TYPES.includes(file.type));
  if (images.length < files.length) {
    openDialog({
      heading: "Only images can go in a document",
      text: "Use PNG, JPEG, GIF, WebP, or AVIF. Upload other files from the sidebar.",
      confirmLabel: "OK",
      cancel: false,
      onSubmit: () => {},
    });
  }
  if (images.length === 0) {
    return;
  }
  const uploaded = await uploadFiles(images, folderOf(session.path));
  // The server decides what is an image, from the content.
  const shown = uploaded.filter((item) => item.kind === "file" && IMAGE_TYPES.includes(item.meta.content_type));
  if (session !== current || shown.length === 0) {
    return;
  }
  editor.insertImages(
    shown.map((item) => {
      const name = baseName(item.path);
      const dot = name.lastIndexOf(".");
      return { src: fileUrl(item.path), alt: dot > 0 ? name.slice(0, dot) : name };
    }),
    range,
  );
}

/** Resolves to an error message, or to nothing if the file moved. */
async function moveFileTo(from: string, to: string) {
  let meta: FileMeta;
  try {
    meta = await api<FileMeta>("/api/files/move", { method: "POST", body: { from, to } });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      await refreshList();
    }
    return problemFor(error);
  }
  if (viewing === from) {
    window.history.replaceState(null, "", docHref(meta.path));
    showFile(meta);
    markCurrent(meta.path);
  }
  await refreshList();
}

function promptMoveFile(path: string) {
  const name = baseName(path);
  const nameStart = path.length - name.length;
  const dot = name.lastIndexOf(".");
  openDialog({
    heading: "Move or rename",
    text: "Use / to put it in a folder.",
    value: path,
    selection: [nameStart, dot > 0 ? nameStart + dot : path.length],
    confirmLabel: "Move",
    onSubmit: (value) => {
      const to = cleanPath(value);
      if (to === "" || to.endsWith("/")) {
        return "Enter a file name.";
      }
      if (isDocPath(to)) {
        return "Only documents can end in .md.";
      }
      return to === path ? undefined : moveFileTo(path, to);
    },
  });
}

function promptDeleteFile(path: string) {
  openDialog({
    heading: "Delete file",
    text: `${path} will be deleted. Documents that show it will show a broken image. This cannot be undone.`,
    confirmLabel: "Delete",
    danger: true,
    onSubmit: async () => {
      try {
        await api(`/api/files/${encodePath(path)}`, { method: "DELETE" });
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) {
          return problemFor(error);
        }
      }
      if (viewing === path) {
        closeDocument();
        window.history.pushState(null, "", "/");
        route();
      }
      await refreshList();
    },
  });
}

function download(path: string) {
  const link = el("a", { href: fileUrl(path), download: baseName(path), hidden: "" });
  document.body.append(link);
  link.click();
  link.remove();
}

/** Copies the path that links to `path` from a document: `/d/…` for documents, `/files/…` for files. */
function copyPath(path: string) {
  navigator.clipboard.writeText(isDocPath(path) ? docHref(path) : fileUrl(path)).catch((error) => console.error(error));
}

docList.addEventListener("click", (event) => {
  const button = closest(event.target, "button[data-action]");
  const row = button?.closest<HTMLElement>(".row");
  if (!button || !row) {
    return;
  }
  const { action } = button.dataset;
  // Folder rows always have a folder, and item rows a link with a path.
  if (action === "toggle") {
    const folder = row.dataset.folder ?? "";
    setFolderOpen(folder, !openFolders.has(folder));
  } else if (action === "new") {
    createDocument(row.dataset.folder ?? "");
  } else if (action === "upload") {
    const folder = row.dataset.folder ?? "";
    pickFiles("", (files) => uploadFiles(files, folder));
  } else if (action === "folder-menu") {
    const folder = row.dataset.folder ?? "";
    toggleMenu(button, `Folder ${folder}`, [{ label: "Move or rename…", run: () => promptMoveFolder(folder) }]);
  } else if (action === "doc-menu") {
    const link = find(row, ".doc-link");
    const path = link.dataset.path ?? "";
    const title = link.textContent ?? "";
    toggleMenu(button, title, [
      { label: "Copy path", run: () => copyPath(path) },
      { label: "Move or rename…", run: () => promptMoveDocument(path) },
      { label: "Delete…", danger: true, run: () => promptDelete(path, title) },
    ]);
  } else if (action === "file-menu") {
    const path = find(row, ".doc-link").dataset.path ?? "";
    toggleMenu(button, baseName(path), [
      { label: "Copy path", run: () => copyPath(path) },
      { label: "Download", run: () => download(path) },
      { label: "Move or rename…", run: () => promptMoveFile(path) },
      { label: "Delete…", danger: true, run: () => promptDeleteFile(path) },
    ]);
  }
});

// ------------------------------------------------------------ drag and drop

const DRAG_TYPE = "application/x-trama-path";
/** What is being dragged within the drawer: `{ kind: "doc" | "file" | "folder", path }`. */
let drag: { kind: "doc" | "file" | "folder"; path: string } | null = null;
let dropTarget: HTMLElement | null = null;

/** Files dragged in from outside the page, to upload. */
function isFileDrag(event: DragEvent) {
  return drag === null && Boolean(event.dataTransfer?.types.includes("Files"));
}

/** Where the dragged item would end up if dropped in `folder`, or null if it cannot go there. */
function destination(folder: string) {
  if (!drag) {
    return null;
  }
  if (drag.kind === "folder" && (folder === drag.path || folder.startsWith(`${drag.path}/`))) {
    return null;
  }
  const to = joinPath(folder, baseName(drag.path));
  return to === drag.path ? null : to;
}

function setDropTarget(zone: HTMLElement | null) {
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
  if (listOutdated) {
    refreshLocal();
  }
}

docList.addEventListener("dragstart", (event) => {
  const transfer = event.dataTransfer;
  const link = closest(event.target, ".doc-link");
  const folderRow = closest(event.target, ".folder-row");
  if (!transfer) {
    return;
  }
  if (link) {
    drag = { kind: link.dataset.kind === "file" ? "file" : "doc", path: link.dataset.path ?? "" };
  } else if (folderRow) {
    drag = { kind: "folder", path: folderRow.dataset.folder ?? "" };
  } else {
    return;
  }
  closeMenu();
  transfer.effectAllowed = "move";
  // A private type, so dropping into the editor or elsewhere inserts nothing.
  transfer.setData(DRAG_TYPE, drag.path);
  // Changing the DOM during dragstart can cancel the drag in some browsers.
  requestAnimationFrame(() => {
    if (drag) {
      dropRoot.textContent = "Move to the top level";
      drawer.dataset.dragging = "true";
    }
  });
});

drawer.addEventListener("dragover", (event) => {
  if (isFileDrag(event)) {
    if (drawer.dataset.dragging !== "files") {
      dropRoot.textContent = "Upload to the top level";
      drawer.dataset.dragging = "files";
    }
    const zone = closest(event.target, "[data-drop]");
    setDropTarget(zone);
    if (zone && event.dataTransfer) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
    return;
  }
  const zone = drag ? closest(event.target, "[data-drop]") : null;
  if (!zone || !event.dataTransfer || destination(zone.dataset.drop ?? "") === null) {
    setDropTarget(null);
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  setDropTarget(zone);
});

drawer.addEventListener("dragleave", (event) => {
  if (!drawer.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) {
    setDropTarget(null);
    if (drawer.dataset.dragging === "files") {
      endDrag();
    }
  }
});

drawer.addEventListener("drop", async (event) => {
  if (isFileDrag(event)) {
    const zone = closest(event.target, "[data-drop]");
    endDrag();
    if (zone) {
      event.preventDefault();
      await uploadFiles([...(event.dataTransfer?.files ?? [])], zone.dataset.drop ?? "");
    }
    return;
  }
  const zone = drag ? closest(event.target, "[data-drop]") : null;
  if (!zone || !drag) {
    return;
  }
  event.preventDefault();
  const { kind, path } = drag;
  const folder = zone.dataset.drop ?? "";
  const to = destination(folder);
  endDrag();
  if (to === null) {
    return;
  }
  revealFolder(folder);
  const move = { doc: moveDocumentTo, file: moveFileTo, folder: moveFolderTo }[kind];
  const problem = await move(path, to);
  if (problem) {
    showProblem(problem);
  }
});

drawer.addEventListener("dragend", endDrag);

// Files dropped anywhere else would make the browser leave the app to open them.
window.addEventListener("dragover", (event) => {
  if (!event.defaultPrevented && event.dataTransfer?.types.includes("Files")) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
  }
});

window.addEventListener("drop", (event) => {
  if (event.dataTransfer?.types.includes("Files")) {
    event.preventDefault();
  }
  if (drawer.dataset.dragging === "files") {
    endDrag();
  }
});

// ----------------------------------------------------------- desktop sync

/**
 * The desktop app has no title bar, so its sync status is shown in the top bar. In manual
 * mode, a button next to it syncs on demand.
 */
function watchSyncStatus() {
  let pushed = false;
  let syncing = false;
  const syncNow = byId("sync-now", HTMLButtonElement);
  const show = (text: string) => {
    syncStatus.textContent = text;
    syncStatus.hidden = !text;
  };
  const setSyncing = (value: boolean) => {
    syncing = value;
    syncNow.disabled = value;
    syncNow.setAttribute("aria-busy", String(value));
    // The progress changes several times per second: too much for a screen reader.
    syncStatus.setAttribute("aria-live", value ? "off" : "polite");
  };
  const setManual = (manual: boolean) => {
    syncNow.hidden = !manual;
  };
  window.addEventListener("trama:sync-status", (event) => {
    pushed = true;
    // Before the text, so the result of the sync is announced.
    setSyncing(event.detail?.syncing === true);
    show(String(event.detail?.text ?? ""));
  });
  window.addEventListener("trama:sync-settings", (event) => setManual(event.detail?.manual === true));
  syncNow.addEventListener("click", () => {
    if (syncing) return;
    setSyncing(true);
    fetch("/_desktop/sync-now", { method: "POST" })
      .then((response) => {
        if (!response.ok) setSyncing(false);
      })
      .catch(() => setSyncing(false));
  });
  fetch("/_desktop/state")
    .then((response) => (response.ok ? response.json() : null))
    .then((state) => {
      if (pushed) return;
      if (typeof state?.status === "string") show(state.status);
      setSyncing(state?.syncing === true);
    })
    .catch(() => {});
  fetch("/_desktop/sync-settings")
    .then((response) => (response.ok ? response.json() : null))
    .then((settings) => setManual(settings?.manual === true))
    .catch(() => {});
}

// ------------------------------------------------------ desktop: local changes

/** The folder changed while something was dragged in the drawer: refresh it once the drag ends. */
let listOutdated = false;
let refreshing: Promise<void> | null = null;
let refreshAgain = false;

/**
 * The desktop app tells the page when something in its folder changes, made in the app or outside
 * it: the drawer and the open page follow. Refreshes run one at a time; changes during one ask for
 * another.
 */
function refreshLocal() {
  if (refreshing) {
    refreshAgain = true;
    return;
  }
  refreshing = (async () => {
    do {
      refreshAgain = false;
      await Promise.all([refreshDrawer(), refreshOpenDocument(), refreshOpenFile()]);
    } while (refreshAgain);
  })().finally(() => {
    refreshing = null;
  });
}

async function refreshDrawer() {
  try {
    const items = await loadList();
    // Re-rendering would cancel a drag in progress.
    listOutdated = drag !== null || drawer.dataset.dragging !== undefined;
    if (!listOutdated && listSignature(items) !== shownList) {
      renderList(items);
      markCurrent(currentPath());
    }
  } catch (error) {
    console.error(error);
  }
}

/** Like an editor, a document deleted or moved outside the app stays on screen; saving writes it again. */
function markDeleted(session: Session) {
  session.deleted = true;
  details.textContent = "Deleted";
}

/** Shows `doc` in place of the open document, in the same mode and at the same scroll position. */
function reloadInPlace(session: Session, doc: Document) {
  clearTimeout(saveTimer ?? undefined);
  saveTimer = null;
  const { scrollY } = window;
  if (rawMode) {
    const focused = document.activeElement === raw;
    const { selectionStart, selectionEnd } = raw;
    raw.value = doc.content;
    session.saved = doc.content;
    fitRaw();
    if (focused) {
      raw.setSelectionRange(Math.min(selectionStart, raw.value.length), Math.min(selectionEnd, raw.value.length));
    }
  } else {
    editor.load(renderMarkdown(doc.content));
    session.saved = serializeMarkdown(article);
  }
  session.loaded = session.saved;
  session.source = doc.content;
  session.updatedAt = doc.updated_at;
  updateTitle(doc);
  setStatus("idle");
  window.scrollTo(0, scrollY);
}

async function refreshOpenDocument() {
  const session = current;
  if (!session) {
    return;
  }
  // The app's own saves change the file too: let them finish, then compare contents.
  await saveQueue;
  if (session !== current) {
    return;
  }
  let doc: Document;
  try {
    doc = await api<Document>(`/api/documents/${encodePath(session.path)}`);
  } catch (error) {
    if (session === current && saving === 0 && error instanceof ApiError && error.status === 404) {
      markDeleted(session);
    } else if (!(error instanceof ApiError && error.status === 404)) {
      console.error(error);
    }
    return;
  }
  // A save that started meanwhile wins, and its change asks for another refresh.
  if (session !== current || saving > 0) {
    return;
  }
  if (doc.content !== session.source) {
    reloadInPlace(session, doc);
  } else if (session.deleted) {
    session.updatedAt = doc.updated_at;
    updateTitle(doc);
  }
  session.deleted = false;
}

async function refreshOpenFile() {
  const path = viewing;
  const shown = viewedFile;
  if (path === null || shown === null) {
    return;
  }
  const loading = navigation;
  try {
    const file = await api<FileMeta>(`/api/files/${encodePath(path)}`);
    if (loading !== navigation || viewing !== path) {
      return;
    }
    if (shown.deleted || file.size !== shown.size || file.created_at !== shown.created_at || file.content_type !== shown.content_type) {
      showFile(file, true);
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      if (loading === navigation && viewing === path) {
        viewedFile = { ...shown, deleted: true };
        details.textContent = "Deleted";
      }
    } else {
      console.error(error);
    }
  }
}

// ------------------------------------------------------------------ boot

// Out of the top bar, so the fixed toggle stays above the drawer.
app.prepend(drawerToggle);
if (DESKTOP) {
  watchSyncStatus();
  window.addEventListener("trama:folder-changed", refreshLocal);
}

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
