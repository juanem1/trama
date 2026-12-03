import { renderMarkdown } from "./markdown.js";

const DOC_PREFIX = "/d/";
const WIDE = window.matchMedia("(min-width: 960px)");
const MAX_LIST_PAGES = 50;

const app = document.getElementById("app");
const drawerToggle = document.getElementById("drawer-toggle");
const scrim = document.getElementById("scrim");
const docList = document.getElementById("doc-list");
const article = document.getElementById("doc");
const details = document.getElementById("details");

let navigation = 0;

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

async function api(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" }, credentials: "same-origin" });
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

// ------------------------------------------------------------------ page

function showNotice(title, message) {
  article.replaceChildren(el("div", { class: "notice" }, [el("strong", {}, [title]), message]));
}

async function route() {
  const current = ++navigation;
  const path = currentPath();
  markCurrent(path);

  if (path === "") {
    document.title = "Trama";
    details.textContent = "";
    showNotice("Trama", "Choose a document to start reading.");
    return;
  }
  if (path === null) {
    document.title = "Not found · Trama";
    details.textContent = "";
    showNotice("Not found", "This page does not exist.");
    return;
  }

  article.setAttribute("aria-busy", "true");
  details.textContent = path;
  try {
    const doc = await api(`/api/documents/${encodePath(path)}`);
    if (current !== navigation) {
      return;
    }
    document.title = `${doc.title} · Trama`;
    details.textContent = `${folderOf(doc.path) || doc.path} · Updated ${formatDate(doc.updated_at)}`;
    article.replaceChildren(renderMarkdown(doc.content));
    window.scrollTo(0, 0);
  } catch (error) {
    if (current !== navigation) {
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
    if (current === navigation) {
      article.removeAttribute("aria-busy");
    }
  }
}

function navigate(href) {
  if (href !== window.location.pathname) {
    window.history.pushState(null, "", href);
  }
  if (!WIDE.matches) {
    setDrawer(false);
  }
  route();
}

document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  const link = event.target.closest("a[href]");
  if (!link || link.target || link.origin !== window.location.origin) {
    return;
  }
  if (link.pathname === "/" || link.pathname.startsWith(DOC_PREFIX)) {
    event.preventDefault();
    navigate(link.pathname);
  }
});

window.addEventListener("popstate", route);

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
