// The search dialog, on Cmd/Ctrl+Shift+F. Names match as you type, from the list the drawer
// shows; documents whose content matches come from `/api/search`, below them.

import { byId, closest } from "./dom";
import type { FileMeta, ListItem, SearchResult } from "./types";

/** An item the dialog lists: one from the drawer, or a document whose content matches. */
export type SearchItem = { kind: "doc"; path: string; title: string } | (FileMeta & { kind: "file" });

const CONTENT_DELAY = 150;
const MAX_NAME_RESULTS = 8;
const MAX_CONTENT_RESULTS = 10;

const dialog = byId("search-dialog", HTMLDialogElement);
const input = byId("search-input", HTMLInputElement);
const list = byId("search-results");
const note = byId("search-note");

function el(tag: string, attributes: Record<string, string> = {}, children: (Node | string)[] = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

function baseName(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

function termsOf(query: string) {
  return query.toLowerCase().split(/\s+/).filter((term) => term !== "");
}

/** A markdown excerpt as one line of plain text. Excerpts can cut a construct in half. */
export function plainText(markdown: string) {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)?/g, "$1")
    .split("\n")
    .filter((line) => !/^\s*(```|~~~|\|?\s*:?-{3,}|[-*_](\s*[-*_]){2,}\s*$)/.test(line))
    .map((line) =>
      line
        .replace(/^\s*(>\s*)*/, "")
        .replace(/^#{1,6}\s+/, "")
        .replace(/^([-*+]|\d+[.)])\s+/, "")
        .replace(/^\[[ xX]\]\s+/, ""),
    )
    .join(" ")
    .replace(/\|/g, " ")
    .replace(/`+/g, "")
    .replace(/(^|[^\w*_~])[*_~]+(?=\S)/g, "$1")
    .replace(/(\S)[*_~]+(?=[^\w*_~]|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** How well an item's name matches every term, or -1. Its name counts more than its folder. */
function nameScore(item: ListItem, terms: string[]) {
  const name = (item.kind === "doc" ? item.title : baseName(item.path)).toLowerCase();
  const path = item.path.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (name.startsWith(term)) score += 3;
    else if (name.includes(term)) score += 2;
    else if (path.includes(term)) score += 1;
    else return -1;
  }
  return score;
}

/**
 * `items()` returns the drawer's documents and files, `search(query)` the content matches,
 * `open(path)` shows one, and `icon(item)` draws its icon.
 */
export function createSearch({
  items,
  search,
  open,
  icon,
}: {
  items: () => ListItem[];
  search: (query: string) => Promise<SearchResult[]>;
  open: (path: string) => void;
  icon: (item: SearchItem) => Node;
}) {
  let names: ListItem[] = [];
  let contents: SearchResult[] = [];
  let contentState: "idle" | "loading" | "done" | "error" = "idle";
  let options: HTMLElement[] = [];
  let active = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let requests = 0;

  function setActive(index: number) {
    options[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = options[active];
    if (option) {
      option.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function option(item: SearchItem, detail: string) {
    const title = item.kind === "file" ? baseName(item.path) : item.title;
    return el("div", { class: "search-option", role: "option", id: `search-option-${options.length}`, "aria-selected": "false", "data-path": item.path, title: item.path }, [
      icon(item),
      el("span", { class: "search-text" }, [
        el("span", { class: "search-title" }, [title]),
        el("span", { class: "search-detail" }, [detail]),
      ]),
    ]);
  }

  function group(id: string, label: string, entries: [item: SearchItem, detail: string][]) {
    const nodes = entries.map(([item, detail]) => {
      const node = option(item, detail);
      options.push(node);
      return node;
    });
    return el("div", { class: "search-group", role: "group", "aria-labelledby": id }, [
      el("div", { class: "search-group-label", id, role: "presentation" }, [label]),
      ...nodes,
    ]);
  }

  function render() {
    const keep = options[active]?.dataset.path;
    options = [];
    list.replaceChildren();
    if (names.length > 0) {
      list.append(group("search-group-names", "Names", names.map((item) => [item, `/${item.path}`])));
    }
    if (contents.length > 0) {
      list.append(group("search-group-content", "Content", contents.map((item) => [{ ...item, kind: "doc" }, plainText(item.snippet)])));
    }
    list.hidden = options.length === 0;
    input.setAttribute("aria-expanded", String(options.length > 0));

    let text = "";
    if (input.value.trim() === "") text = "Type to search names and content.";
    else if (options.length === 0) text = contentState === "loading" ? "Searching…" : contentState === "error" ? "Could not search." : "No results.";
    note.textContent = text;
    note.hidden = text === "";

    active = -1;
    const index = options.findIndex((node) => node.dataset.path === keep);
    setActive(index === -1 ? (options.length > 0 ? 0 : -1) : index);
  }

  function update() {
    const query = input.value.trim();
    const terms = termsOf(query);
    names = terms.length === 0 ? [] : items()
      .map((item): [score: number, item: ListItem] => [nameScore(item, terms), item])
      .filter(([score]) => score >= 0)
      .sort(([a, x], [b, y]) => b - a || (x.path < y.path ? -1 : x.path > y.path ? 1 : 0))
      .slice(0, MAX_NAME_RESULTS)
      .map(([, item]) => item);

    clearTimeout(timer);
    const request = ++requests;
    const shown = new Set(names.map((item) => item.path));
    contents = contents.filter((item) => !shown.has(item.path));
    contentState = terms.length === 0 ? "idle" : "loading";
    if (terms.length === 0) {
      contents = [];
    } else {
      timer = setTimeout(async () => {
        let results: SearchResult[] | null;
        try {
          results = await search(query);
        } catch (error) {
          console.error(error);
          results = null;
        }
        if (request !== requests) return;
        const named = new Set(names.map((item) => item.path));
        contents = (results ?? []).filter((item) => !named.has(item.path)).slice(0, MAX_CONTENT_RESULTS);
        contentState = results ? "done" : "error";
        render();
      }, CONTENT_DELAY);
    }
    render();
  }

  function optionIndex(target: EventTarget | null) {
    const node = closest(target, '[role="option"]');
    return node ? options.indexOf(node) : -1;
  }

  function choose(index: number) {
    const path = options[index]?.dataset.path;
    if (path !== undefined) {
      dialog.close();
      open(path);
    }
  }

  input.addEventListener("input", update);
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (options.length > 0) {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((active + step + options.length) % options.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(active);
    }
  });

  // Keep focus in the field: the pointer moves the active option and chooses it.
  list.addEventListener("mousedown", (event) => event.preventDefault());
  list.addEventListener("mousemove", (event) => {
    const index = optionIndex(event.target);
    if (index !== -1 && index !== active) setActive(index);
  });
  list.addEventListener("click", (event) => choose(optionIndex(event.target)));

  // A click on the backdrop lands on the dialog itself.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    clearTimeout(timer);
    requests++;
  });

  return {
    isOpen: () => dialog.open,
    open() {
      if (!dialog.open) {
        dialog.showModal();
        update();
      }
      input.focus();
      input.select();
    },
  };
}
