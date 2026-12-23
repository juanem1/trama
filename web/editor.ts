// A WYSIWYG editor over the rendered document. The DOM stays within the
// shapes markdown.js produces, so serialize.js can turn it back into markdown.
// Formatting commands and autoformat change the DOM directly; undo and redo
// use our own snapshots so they work the same way for every change.

import { closest } from "./dom";
import { checkbox, renderMarkdown, safeHref, safeImageSrc } from "./markdown";
import { codeBlockText } from "./serialize";
import { createSlashMenu, matchCommands } from "./slash";

export interface EditorOptions {
  onChange: () => void;
  onSave: () => unknown;
  onOpenLink: (link: HTMLAnchorElement) => void;
  onState?: () => void;
  /** `range` is where the images go, taken before the picker opens. */
  onPickImages?: (range: Range | null) => void;
  onDropFiles?: (files: File[], range: Range) => void;
}

export interface EditorImage {
  src: string;
  alt: string;
}

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const TEXT_BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, pre, th, td, div";
const BLOCK_NAMES = /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR|TABLE)$/;
const DROP_TAGS = new Set([
  "SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "HEAD", "TITLE", "META", "LINK", "IFRAME", "OBJECT", "EMBED",
  "SVG", "MATH", "CANVAS", "VIDEO", "AUDIO", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "FORM",
]);
const HISTORY_LIMIT = 200;
const TYPING_PAUSE = 1000;

function isMod(event: KeyboardEvent | MouseEvent) {
  return MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

// The editor only holds HTML elements, so its elements are typed as HTMLElement.
function element(node: Node | null | undefined): HTMLElement | null {
  return node?.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node?.parentElement ?? null;
}

function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

/** The selection; `getSelection()` is only null in a frame without a browsing context. */
function currentSelection(): Selection {
  const selection = window.getSelection();
  if (!selection) throw new Error("No selection");
  return selection;
}

/** The parent of a node that always has one, such as a list item or a table cell. */
function parentOf(node: Node): HTMLElement {
  const parent = node.parentElement;
  if (!parent) throw new Error("Node without a parent");
  return parent;
}

/** The table a row or cell is in. */
function tableOf(node: Element): HTMLTableElement {
  const table = node.closest("table");
  if (!table) throw new Error("Cell outside a table");
  return table;
}

/** A task item's checkbox: an <input> that is the first thing in an <li>. */
function isTaskBox(target: EventTarget | null | undefined): boolean {
  // Checked to be an <input> before anything else is read.
  const node = target as HTMLInputElement | null | undefined;
  if (node?.nodeName !== "INPUT" || node.type !== "checkbox" || node.parentElement?.tagName !== "LI") return false;
  for (let previous = node.previousSibling; previous; previous = previous.previousSibling) {
    if (previous.nodeType !== Node.TEXT_NODE || (previous as Text).data.replace(/[\u200b\s]/g, "") !== "") return false;
  }
  return true;
}

function isEmpty(block: Element) {
  return block.textContent.replace(/[\u200b\s]/g, "") === "" && !block.querySelector("img");
}

function emptyParagraph() {
  const p = document.createElement("p");
  p.append(document.createElement("br"));
  return p;
}

function setCaret(node: Node, offset: number) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = currentSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Merges the text nodes next to `text` into it, keeping the caret at `offset`. Returns the new offset. */
function joinTextSiblings(text: Text, offset: number) {
  let merged = false;
  while (text.previousSibling?.nodeType === Node.TEXT_NODE) {
    const previous = text.previousSibling as Text;
    text.insertData(0, previous.data);
    offset += previous.data.length;
    previous.remove();
    merged = true;
  }
  while (text.nextSibling?.nodeType === Node.TEXT_NODE) {
    const next = text.nextSibling as Text;
    text.appendData(next.data);
    next.remove();
    merged = true;
  }
  if (merged) setCaret(text, offset);
  return offset;
}

/**
 * Runs `change`, which may move the nodes around the selection, and puts the
 * selection back. A selection on `from` itself moves to `to`.
 */
function keepSelection(change: () => void, from: Node | null = null, to: Node | null = null) {
  const selection = currentSelection();
  const map = (node: Node | null) => (node === from ? to : node);
  const saved: [Node | null, number, Node | null, number] | null = selection.rangeCount > 0
    ? [map(selection.anchorNode), selection.anchorOffset, map(selection.focusNode), selection.focusOffset]
    : null;
  change();
  if (saved && saved[0]?.isConnected && saved[2]?.isConnected) {
    try {
      selection.setBaseAndExtent(saved[0], saved[1], saved[2], saved[3]);
    } catch {
      // The offsets no longer fit; keep whatever selection the change left.
    }
  }
}

/** An empty block needs a <br> to have a line to put the caret on. */
function fill<T extends Element>(block: T): T {
  if (block.textContent.replace(/\u200b/g, "") === "" && !block.querySelector("br, img")) {
    block.replaceChildren(document.createElement("br"));
  }
  return block;
}

function replaceTag(node: Element, tag: string) {
  const replacement = document.createElement(tag);
  keepSelection(() => {
    replacement.append(...node.childNodes);
    node.replaceWith(replacement);
  }, node, replacement);
  return fill(replacement);
}

/** Inserts plain text at a collapsed range and puts the caret after it. */
function insertText(range: Range, text: string) {
  const node = range.startContainer;
  if (node.nodeType === Node.TEXT_NODE) {
    (node as Text).insertData(range.startOffset, text);
    setCaret(node, range.startOffset + text.length);
    return;
  }
  const inserted = document.createTextNode(text);
  range.insertNode(inserted);
  setCaret(inserted, text.length);
}

/** A code block, whose first child is always its <code>. */
function codeBlock(language = "") {
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  if (language) code.dataset.language = language;
  code.append(document.createElement("br"));
  pre.append(code);
  return pre;
}

const SVG = "http://www.w3.org/2000/svg";
type IconShape = [string, Record<string, string | number>];

const COPY_ICON: IconShape[] = [["rect", { x: 8.5, y: 8.5, width: 11, height: 11, rx: 2 }], ["path", { d: "M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" }]];
const CHECK_ICON: IconShape[] = [["path", { d: "M5 12.5l4.5 4.5L19 7.5" }]];

function svgIcon(shapes: IconShape[]) {
  const svg = document.createElementNS(SVG, "svg");
  const attributes = { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
  for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, String(value));
  for (const [tag, shapeAttributes] of shapes) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(shapeAttributes)) shape.setAttribute(name, String(value));
    svg.append(shape);
  }
  return svg;
}

/** Text of a code block or part of one, where <br> is a line break. */
function codeText(node: Node) {
  let text = "";
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const current = walker.currentNode;
    if (current.nodeType === Node.TEXT_NODE) text += (current as Text).data;
    else if (current.nodeName === "BR") text += "\n";
  }
  return text;
}

// ---------------------------------------------------------------- tables

const ALIGNMENTS = ["left", "center", "right"];

function rowsOf(table: HTMLTableElement) {
  return [...table.querySelectorAll("tr")].filter((row) => row.closest("table") === table);
}

function columnCount(table: HTMLTableElement) {
  return Math.max(0, ...rowsOf(table).map((row) => row.cells.length));
}

function columnOf(cell: HTMLTableCellElement) {
  return [...(parentOf(cell) as HTMLTableRowElement).cells].indexOf(cell);
}

/** A column's alignment is the one of its header cell. */
function alignOf(table: HTMLTableElement, index: number) {
  const align = rowsOf(table)[0]?.cells[index]?.dataset.align;
  return align !== undefined && ALIGNMENTS.includes(align) ? align : null;
}

type CellTag = "th" | "td";

function newCell(tag: CellTag, align?: string | null) {
  const cell = document.createElement(tag);
  if (align) cell.dataset.align = align;
  cell.append(document.createElement("br"));
  return cell;
}

function newRow(table: HTMLTableElement, tag: CellTag) {
  const row = document.createElement("tr");
  const count = Math.max(1, columnCount(table));
  for (let i = 0; i < count; i++) row.append(newCell(tag, alignOf(table, i)));
  return row;
}

/** Turns a row's cells into header (`th`) or body (`td`) cells. */
function retag(row: HTMLTableRowElement, tag: CellTag) {
  for (const cell of [...row.cells]) {
    if (cell.tagName === tag.toUpperCase()) continue;
    const replacement = document.createElement(tag);
    if (cell.dataset.align) replacement.dataset.align = cell.dataset.align;
    replacement.append(...cell.childNodes);
    cell.replaceWith(fill(replacement));
  }
}

function bodyOf(table: HTMLTableElement) {
  let body = table.tBodies[0];
  if (!body) {
    body = document.createElement("tbody");
    table.append(body);
  }
  return body;
}

function headOf(table: HTMLTableElement) {
  let head = table.tHead;
  if (!head) {
    head = document.createElement("thead");
    table.prepend(head);
  }
  return head;
}

function createTable(columns = 3, rows = 2) {
  const table = document.createElement("table");
  const head = document.createElement("tr");
  for (let i = 0; i < columns; i++) head.append(newCell("th"));
  headOf(table).append(head);
  for (let r = 1; r < rows; r++) {
    const row = document.createElement("tr");
    for (let i = 0; i < columns; i++) row.append(newCell("td"));
    bodyOf(table).append(row);
  }
  return table;
}

/** Inserts a row next to the cell's row and returns it. A row above the header becomes the new header. */
function insertRow(cell: HTMLTableCellElement, after: boolean) {
  const row = parentOf(cell) as HTMLTableRowElement;
  const table = tableOf(row);
  const header = rowsOf(table)[0];
  if (row === header && !after) {
    const head = newRow(table, "th");
    retag(row, "td");
    bodyOf(table).prepend(row);
    headOf(table).append(head);
    return head;
  }
  const added = newRow(table, "td");
  if (row === header) bodyOf(table).prepend(added);
  else row[after ? "after" : "before"](added);
  return added;
}

/** Inserts a column next to the cell's column and returns the new cell in the same row. */
function insertColumn(cell: HTMLTableCellElement, after: boolean) {
  const table = tableOf(cell);
  const index = columnOf(cell) + (after ? 1 : 0);
  const rows = rowsOf(table);
  let added: HTMLTableCellElement | null = null;
  for (const row of rows) {
    const created = newCell(row === rows[0] ? "th" : "td");
    row.insertBefore(created, row.cells[index] ?? null);
    if (row === cell.parentElement) added = created;
  }
  return added;
}

/** Removes the cell's row and returns a cell to put the caret in, or null if the table is gone. */
function deleteRow(cell: HTMLTableCellElement) {
  const row = parentOf(cell) as HTMLTableRowElement;
  const table = tableOf(row);
  const rows = rowsOf(table);
  const index = rows.indexOf(row);
  const column = columnOf(cell);
  if (rows.length === 1) return null;
  if (index === 0 && rows[1]) {
    // The next row becomes the header.
    retag(rows[1], "th");
    headOf(table).append(rows[1]);
  }
  row.remove();
  if (table.tBodies[0]?.rows.length === 0) table.tBodies[0].remove();
  const next = rowsOf(table)[Math.min(index, rows.length - 2)];
  if (!next) return null;
  return next.cells[Math.min(column, next.cells.length - 1)] ?? null;
}

/** Removes the cell's column and returns a cell to put the caret in, or null if the table is gone. */
function deleteColumn(cell: HTMLTableCellElement) {
  const table = tableOf(cell);
  const index = columnOf(cell);
  const row = parentOf(cell) as HTMLTableRowElement;
  if (columnCount(table) <= 1) return null;
  for (const each of rowsOf(table)) {
    each.cells[index]?.remove();
    if (each.cells.length === 0) each.remove();
  }
  if (!row.isConnected || rowsOf(table).length === 0) return null;
  return row.cells[Math.min(index, row.cells.length - 1)] ?? null;
}

/** Aligns the cell's column; choosing the current alignment goes back to the default. */
function alignColumn(cell: HTMLTableCellElement, align: string) {
  const table = tableOf(cell);
  const index = columnOf(cell);
  const next = alignOf(table, index) === align ? null : align;
  for (const row of rowsOf(table)) {
    const each = row.cells[index];
    if (!each) continue;
    if (next) each.dataset.align = next;
    else delete each.dataset.align;
  }
}

// --------------------------------------------------------------- history

/** Child-index path from `root` to `node`, so a selection survives a DOM snapshot. */
function pathOf(root: Node, node: Node | null) {
  const path: number[] = [];
  while (node && node !== root) {
    // Every node below `root` has a parent.
    path.unshift([...(node.parentNode as ParentNode).childNodes].indexOf(node as ChildNode));
    node = node.parentNode;
  }
  return node === root ? path : null;
}

function nodeAt(root: Node, path: number[] | null) {
  let node: Node | undefined = root;
  for (const index of path ?? []) {
    node = node?.childNodes[index];
  }
  return node ?? null;
}

interface Caret {
  anchor: number[] | null;
  anchorOffset: number;
  focus: number[] | null;
  focusOffset: number;
}

interface Snapshot {
  nodes: Node[];
  caret: Caret | null;
}

type EditKind = "insert" | "delete" | "command";

class History {
  root: HTMLElement;
  // Set by clear().
  declare undoStack: Snapshot[];
  declare redoStack: Snapshot[];
  declare lastKind: EditKind | null;
  declare lastTime: number;
  paused = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.clear();
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
    this.lastKind = null;
    this.lastTime = 0;
  }

  snapshot(): Snapshot {
    const selection = currentSelection();
    let caret: Caret | null = null;
    if (selection.rangeCount > 0 && this.root.contains(selection.anchorNode)) {
      caret = {
        anchor: pathOf(this.root, selection.anchorNode),
        anchorOffset: selection.anchorOffset,
        focus: pathOf(this.root, selection.focusNode),
        focusOffset: selection.focusOffset,
      };
    }
    return { nodes: [...this.root.childNodes].map((node) => node.cloneNode(true)), caret };
  }

  restore(state: Snapshot) {
    this.root.replaceChildren(...state.nodes.map((node) => node.cloneNode(true)));
    const anchor = state.caret && nodeAt(this.root, state.caret.anchor);
    const focus = state.caret && nodeAt(this.root, state.caret.focus);
    try {
      if (anchor && focus && state.caret) {
        currentSelection().setBaseAndExtent(anchor, state.caret.anchorOffset, focus, state.caret.focusOffset);
        return;
      }
    } catch {
      // Fall through to placing the caret at the end.
    }
    setCaret(this.root, this.root.childNodes.length);
  }

  /** Records the current state before a change. Typing of the same kind is grouped until a pause. */
  record(kind: EditKind = "command") {
    // While a slash command runs, the commands it reuses join its single undo step.
    if (this.paused) return;
    const now = Date.now();
    const typing = kind === "insert" || kind === "delete";
    if (typing && kind === this.lastKind && now - this.lastTime < TYPING_PAUSE) {
      this.lastTime = now;
      return;
    }
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.lastKind = typing ? kind : null;
    this.lastTime = now;
  }

  undo() {
    const state = this.undoStack.pop();
    if (!state) return false;
    this.redoStack.push(this.snapshot());
    this.restore(state);
    this.lastKind = null;
    return true;
  }

  redo() {
    const state = this.redoStack.pop();
    if (!state) return false;
    this.undoStack.push(this.snapshot());
    this.restore(state);
    this.lastKind = null;
    return true;
  }
}

// ----------------------------------------------------------------- paste

function styleOf(node: Element) {
  return (node.getAttribute("style") ?? "").toLowerCase();
}

/** A pasted image URL, if it is one of Trama's files; browsers copy images with absolute URLs. */
function sameOriginImageSrc(raw: string) {
  try {
    const url = new URL(raw, window.location.href);
    return url.origin === window.location.origin && !url.search && !url.hash ? safeImageSrc(url.pathname) : null;
  } catch {
    return null;
  }
}

/** Pasted text that is only markdown images, such as from "Copy markdown", as <img> nodes. */
function markdownImages(text: string) {
  if (!text.startsWith("![")) return null;
  const rendered = renderMarkdown(text);
  const only = rendered.childNodes.length === 1 ? rendered.firstChild : null;
  if (only?.nodeName !== "P") return null;
  const parts = [...only.childNodes].filter((node) => !(node.nodeType === Node.TEXT_NODE && (node as Text).data.trim() === ""));
  return parts.length > 0 && parts.every((node) => node.nodeName === "IMG") ? parts : null;
}

/** Maps pasted HTML onto the shapes the editor supports. Builds new nodes; never reuses the input's. */
function sanitize<T extends HTMLElement>(source: Node, target: T): T {
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node as Text).data.replace(/\s+/g, " ");
      // Whitespace between inline elements separates words; between blocks it means nothing.
      const betweenBlocks = /^(UL|OL|BLOCKQUOTE)$/.test(target.tagName) || BLOCK_NAMES.test(target.lastChild?.nodeName ?? "");
      if (text.trim() !== "" || (text !== "" && target.hasChildNodes() && !betweenBlocks)) {
        target.append(text);
      }
      continue;
    }
    if (node.nodeName === "INPUT" && (node as HTMLInputElement).type === "checkbox" && target.tagName === "LI" && target.textContent.trim() === "" && !target.querySelector("input")) {
      target.append(checkbox((node as HTMLInputElement).checked));
      continue;
    }
    if (!isElement(node) || DROP_TAGS.has(node.tagName)) {
      continue;
    }
    const tag = node.tagName;
    const style = styleOf(node);
    let out: HTMLElement | null = null;
    if (/^H[1-6]$/.test(tag) || ["P", "BLOCKQUOTE", "UL", "OL", "LI"].includes(tag)) {
      out = document.createElement(tag);
      if (tag === "OL" && Number(node.getAttribute("start")) > 1) {
        out.setAttribute("start", String(Number(node.getAttribute("start"))));
      }
    } else if (tag === "PRE") {
      out = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = node.textContent.replace(/\n$/, "");
      out.append(code);
      target.append(out);
      continue;
    } else if (tag === "HR") {
      target.append(document.createElement("hr"));
      continue;
    } else if (tag === "TABLE") {
      const table = sanitizeTable(node);
      if (table) target.append(table);
      continue;
    } else if (tag === "BR") {
      target.append(document.createElement("br"));
      continue;
    } else if (tag === "CODE" || tag === "KBD" || tag === "SAMP" || tag === "TT") {
      out = document.createElement("code");
      out.textContent = node.textContent;
      target.append(out);
      continue;
    } else if (tag === "A") {
      const href = safeHref(node.getAttribute("href") ?? "");
      if (href) {
        out = document.createElement("a");
        out.setAttribute("href", href);
      }
    } else if (tag === "IMG") {
      // Images copied from Trama keep working; anything else becomes its alt text.
      const alt = node.getAttribute("alt") ?? "";
      const src = sameOriginImageSrc(node.getAttribute("src") ?? "");
      if (src) {
        const image = document.createElement("img");
        image.setAttribute("src", src);
        image.setAttribute("alt", alt);
        target.append(image);
      } else if (alt) {
        target.append(alt);
      }
      continue;
    } else if ((tag === "B" || tag === "STRONG") && !/font-weight:\s*(normal|[1-4]00)/.test(style)) {
      out = document.createElement("strong");
    } else if (tag === "I" || tag === "EM") {
      out = document.createElement("em");
    } else if (tag === "DEL" || tag === "S" || tag === "STRIKE" || /text-decoration(?:-line)?:[^;]*line-through/.test(style)) {
      out = document.createElement("del");
    } else if (/font-weight:\s*(bold|[6-9]00)/.test(style)) {
      out = document.createElement("strong");
    } else if (/font-style:\s*italic/.test(style)) {
      out = document.createElement("em");
    } else if (["DIV", "SECTION", "ARTICLE", "TR", "DT", "DD", "FIGCAPTION"].includes(tag)) {
      out = document.createElement("p");
    }

    if (out) {
      sanitize(node, out);
      // Google Docs and others wrap every list item in a paragraph; that would make every list loose.
      if (out.tagName === "LI" && out.children.length === 1 && out.firstElementChild?.tagName === "P" && out.childNodes.length === 1) {
        out.firstElementChild.replaceWith(...out.firstElementChild.childNodes);
      }
      target.append(out);
    } else {
      sanitize(node, target);
    }
  }
  return target;
}

/** Unwraps everything but inline marks, so a table cell holds a single line of inline content. */
function flattenCell<T extends Element>(cell: T): T {
  for (const node of [...cell.childNodes]) {
    if (!isElement(node)) continue;
    flattenCell(node);
    if (!/^(STRONG|EM|DEL|CODE|A)$/.test(node.tagName)) {
      node.replaceWith(" ", ...node.childNodes, " ");
    }
  }
  return cell;
}

/** A pasted table as a GFM table: the first row is the header, and cells hold inline content only. */
function sanitizeTable(source: Element) {
  const rows = [...source.querySelectorAll("tr")]
    .filter((row) => row.closest("table") === source)
    .map((row) => [...row.children].filter((cell) => cell.tagName === "TH" || cell.tagName === "TD"))
    .filter((cells) => cells.length > 0);
  if (!rows[0]) return null;
  const align = rows[0].map((cell) => {
    const value = (cell.getAttribute("align") ?? /text-align:\s*(\w+)/.exec(styleOf(cell))?.[1] ?? "").toLowerCase();
    return ["left", "center", "right"].includes(value) ? value : null;
  });
  const tr = (cells: Element[], tag: CellTag) => {
    const row = document.createElement("tr");
    cells.forEach((cell, i) => {
      const out = flattenCell(sanitize(cell, document.createElement(tag)));
      out.normalize();
      const walker = document.createTreeWalker(out, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) (walker.currentNode as Text).data = (walker.currentNode as Text).data.replace(/\s+/g, " ");
      if (align[i]) out.dataset.align = align[i];
      row.append(out);
    });
    return row;
  };
  const table = document.createElement("table");
  const head = document.createElement("thead");
  head.append(tr(rows[0], "th"));
  table.append(head);
  if (rows.length > 1) {
    const body = document.createElement("tbody");
    body.append(...rows.slice(1).map((cells) => tr(cells, "td")));
    table.append(body);
  }
  return table;
}

/** Turns sanitized nodes into valid block structure: inline runs at block level become paragraphs. */
function toBlocks(container: Node): DocumentFragment {
  const isBlockNode = (node: Node): node is Element => isElement(node) && BLOCK_NAMES.test(node.tagName);
  const out = document.createDocumentFragment();
  let paragraph: HTMLParagraphElement | null = null;
  let list: HTMLUListElement | null = null;
  for (const node of [...container.childNodes]) {
    if (node.nodeName === "LI") {
      // A copied part of a list can arrive as bare items.
      paragraph = null;
      if (!list) {
        list = document.createElement("ul");
        out.append(list);
      }
      list.append(node);
      continue;
    }
    list = null;
    if (node.nodeName === "BLOCKQUOTE") {
      (node as Element).replaceChildren(toBlocks(node));
    }
    if (isBlockNode(node)) {
      paragraph = null;
      // Paragraphs inside paragraphs come from nested divs; flatten them.
      if (node.tagName === "P" && [...node.childNodes].some(isBlockNode)) {
        out.append(toBlocks(node));
      } else if (!(node.tagName === "P" && node.textContent.trim() === "" && !node.querySelector("br"))) {
        out.append(node);
      }
    } else {
      if (!paragraph) {
        if (node.nodeType === Node.TEXT_NODE && (node as Text).data.trim() === "") continue;
        paragraph = document.createElement("p");
        out.append(paragraph);
      }
      paragraph.append(node);
    }
  }
  return out;
}

// ---------------------------------------------------------------- editor

export function createEditor(root: HTMLElement, { onChange, onSave, onOpenLink, onState = () => {}, onPickImages = () => {}, onDropFiles = () => {} }: EditorOptions) {
  const history = new History(root);
  let popover: { node: HTMLElement; range: Range | null } | null = null;
  // The last selection inside the editor, so toolbar buttons act on it after taking focus.
  let lastRange: Range | null = null;

  root.setAttribute("spellcheck", "true");
  document.execCommand("defaultParagraphSeparator", false, "p");
  document.execCommand("enableObjectResizing", false, "false");

  function enabled() {
    return root.isContentEditable;
  }

  function changed() {
    normalize();
    onChange();
    onState();
  }

  /** Keeps the structure the serializer and the caret rely on. */
  function normalize() {
    for (const styled of root.querySelectorAll("[style]")) {
      styled.removeAttribute("style");
    }
    // Browsers leave styling wrappers behind, for example when leaving a list.
    const wrappers = root.querySelectorAll("span, font");
    if (wrappers.length > 0) {
      keepSelection(() => {
        for (const wrapper of wrappers) wrapper.replaceWith(...wrapper.childNodes);
      });
    }
    // Text typed into an empty editor lands directly in the root.
    const isStray = (node: Node) =>
      node.nodeType === Node.TEXT_NODE ||
      (isElement(node) && !node.matches("p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, pre, hr, table, div"));
    if ([...root.childNodes].some(isStray)) {
      keepSelection(() => {
        let paragraph = null;
        for (const node of [...root.childNodes]) {
          if (!isStray(node)) {
            paragraph = null;
          } else {
            if (!paragraph) {
              paragraph = document.createElement("p");
              node.before(paragraph);
            }
            paragraph.append(node);
          }
        }
      });
    }
    // Table cells hold a single line: browsers add paragraphs and line breaks when editing them.
    const cellBlocks = root.querySelectorAll(":is(th, td) :is(p, div, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre)");
    if (cellBlocks.length > 0) {
      keepSelection(() => {
        for (const block of cellBlocks) block.replaceWith(...block.childNodes);
      });
    }
    // An empty cell needs a <br> to be clickable and to hold the caret.
    for (const cell of root.querySelectorAll("th, td")) {
      if (!cell.hasChildNodes()) fill(cell);
    }
    // A checkbox only means something at the start of a list item.
    for (const input of root.querySelectorAll("input")) {
      if (!isTaskBox(input)) input.remove();
    }
    // Leave somewhere to type after a code block, list, quote, table, or rule at the end.
    const last = root.lastElementChild;
    if (!last || !last.matches("p, h1, h2, h3, h4, h5, h6, div")) {
      root.append(emptyParagraph());
    }
  }

  function load(fragment: DocumentFragment) {
    closePopover();
    closeSlash();
    hideLinkChip();
    hideCodeCopy();
    root.replaceChildren(fragment);
    root.contentEditable = "true";
    normalize();
    history.clear();
    lastRange = null;
    onState();
  }

  function disable() {
    closePopover();
    closeSlash();
    hideLinkChip();
    hideCodeCopy();
    root.contentEditable = "false";
    root.removeAttribute("contenteditable");
    history.clear();
    lastRange = null;
    onState();
  }

  function selectionRange() {
    const selection = currentSelection();
    if (selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    return root.contains(range.commonAncestorContainer) ? range : null;
  }

  function currentBlock(range: Range | null = selectionRange()) {
    const start = element(range?.startContainer);
    const block = start?.closest<HTMLElement>(TEXT_BLOCKS);
    return block && root.contains(block) && block !== root ? block : null;
  }

  /** Text from the start of `block` up to the caret. */
  function textBefore(block: Node, range: Range) {
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(range.startContainer, range.startOffset);
    return before.toString().replace(/\u00a0/g, " ").replace(/\u200b/g, "");
  }

  function textAfter(block: Node, range: Range) {
    const after = document.createRange();
    after.setStart(range.endContainer, range.endOffset);
    after.setEnd(block, block.childNodes.length);
    return after.toString().replace(/\u200b/g, "");
  }

  /** Removes the first `count` characters of a block, for markers like "# ". */
  function removePrefix(block: Node, count: number) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let remaining = count;
    while (remaining > 0 && walker.nextNode()) {
      const text = walker.currentNode as Text;
      const take = Math.min(remaining, text.data.length);
      text.deleteData(0, take);
      remaining -= take;
    }
  }

  function caretToStart(block: Element) {
    fill(block);
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let first = walker.nextNode() as Text | null;
    while (first && first.data === "") first = walker.nextNode() as Text | null;
    setCaret(first ?? block, 0);
  }

  // ------------------------------------------------------------ commands

  function command(name: string, value?: string) {
    history.record();
    document.execCommand(name, false, value);
    changed();
  }

  /** Makes the current block a heading or paragraph. With `toggle`, applying the same tag again makes a paragraph. */
  function setBlock(tag: string, toggle = true) {
    const block = currentBlock();
    if (!block || block.closest("pre, th, td") || block.tagName === "LI") return;
    const target = tag.toUpperCase();
    if (!toggle && block.tagName === target) return;
    history.record();
    replaceTag(block, toggle && block.tagName === target ? "p" : tag);
    changed();
  }

  /** The child of the editor that contains `node`: a whole list, quote, or paragraph. */
  function topLevel(node: Node | null) {
    while (node && node.parentNode !== root) node = node.parentNode;
    // Callers pass nodes inside the editor, whose children are all elements after normalize().
    return node as HTMLElement;
  }

  function toggleQuote() {
    const block = currentBlock();
    if (!block || block.closest("th, td")) return;
    const quote = block.closest("blockquote");
    history.record();
    if (quote && root.contains(quote)) {
      keepSelection(() => quote.replaceWith(...quote.childNodes));
    } else {
      const top = topLevel(block);
      const wrapper = document.createElement("blockquote");
      keepSelection(() => {
        top.replaceWith(wrapper);
        wrapper.append(top.tagName === "DIV" ? replaceTag(top, "p") : top);
      });
    }
    changed();
  }

  function toggleCodeBlock() {
    const block = currentBlock();
    if (!block || block.closest("th, td")) return;
    const pre = block.closest("pre");
    if (!pre && block.tagName === "LI") return;
    history.record();
    if (pre) {
      // Each line becomes a paragraph.
      const lines = codeText(pre).replace(/\n$/, "").split("\n");
      const paragraphs = lines.map((line) => {
        const p = document.createElement("p");
        if (line !== "") p.append(line);
        return fill(p);
      });
      pre.replaceWith(...paragraphs);
      if (paragraphs[0]) caretToStart(paragraphs[0]);
    } else {
      const pre = codeBlock();
      const text = block.textContent.replace(/\u200b/g, "");
      const code = pre.firstChild as HTMLElement;
      if (text !== "") code.replaceChildren(text);
      block.replaceWith(pre);
      setCaret(code, code.childNodes.length);
    }
    changed();
  }

  function insertRule() {
    const block = currentBlock();
    if (!block || block.closest("th, td")) return;
    history.record();
    const rule = document.createElement("hr");
    const p = emptyParagraph();
    const top = topLevel(block);
    if (top.matches("p, div") && top.textContent.replace(/[\u200b\s]/g, "") === "" && !top.querySelector("img")) {
      top.replaceWith(rule, p);
    } else {
      top.after(rule, p);
    }
    setCaret(p, 0);
    changed();
  }

  function insertTable() {
    const block = currentBlock();
    if (!block || block.closest("pre, th, td")) return;
    history.record();
    const table = createTable();
    const p = emptyParagraph();
    const top = topLevel(block);
    if (top.matches("p, div") && isEmpty(top)) {
      top.replaceWith(table, p);
    } else {
      top.after(table, p);
    }
    setCaret(table.querySelector("th") as HTMLTableCellElement, 0);
    changed();
  }

  /**
   * Inserts images (`{ src, alt }`) at `at`, a range that may have been taken
   * before an upload; it falls back to the selection if it is no longer in the editor.
   */
  function insertImages(images: EditorImage[], at: Range | null) {
    if (!enabled() || images.length === 0) return;
    let range = at && root.contains(at.startContainer) ? at : null;
    if (!range) {
      restoreFocus();
      range = selectionRange();
    }
    if (!range) return;
    history.record();
    const pre = element(range.startContainer)?.closest("pre");
    if (pre && root.contains(pre)) {
      // Code blocks hold text only: put the images in a new paragraph after it.
      const p = emptyParagraph();
      topLevel(pre).after(p);
      range = document.createRange();
      range.setStart(p, 0);
    } else {
      range.deleteContents();
    }
    const fragment = document.createDocumentFragment();
    let last: HTMLImageElement | null = null;
    for (const { src, alt } of images) {
      last = document.createElement("img");
      last.setAttribute("src", src);
      last.setAttribute("alt", alt);
      fragment.append(last);
    }
    range.insertNode(fragment);
    if (last?.parentNode) setCaret(last.parentNode, [...last.parentNode.childNodes].indexOf(last) + 1);
    changed();
  }

  /** Runs a table menu action on the cell it was opened on. */
  function tableAction(action: string, cell: HTMLTableCellElement) {
    if (!cell.isConnected || !root.contains(cell)) return;
    const table = tableOf(cell);
    const column = columnOf(cell);
    history.record();
    let target: HTMLElement | null | undefined = cell;
    switch (action) {
      case "row-above":
      case "row-below": {
        const row = insertRow(cell, action === "row-below");
        target = row.cells[Math.min(column, row.cells.length - 1)];
        break;
      }
      case "column-left":
      case "column-right":
        target = insertColumn(cell, action === "column-right");
        break;
      case "align-left":
      case "align-center":
      case "align-right":
        alignColumn(cell, action.slice("align-".length));
        target = null;
        break;
      case "delete-row":
        target = deleteRow(cell);
        break;
      case "delete-column":
        target = deleteColumn(cell);
        break;
      case "delete-table":
        target = null;
        break;
    }
    if (action === "delete-table" || (action.startsWith("delete-") && target === null)) {
      const p = emptyParagraph();
      table.replaceWith(p);
      target = p;
    }
    if (target) setCaret(target, 0);
    changed();
  }

  const TABLE_MENU: [string, string][][] = [
    [
      ["row-above", "Insert row above"],
      ["row-below", "Insert row below"],
      ["column-left", "Insert column left"],
      ["column-right", "Insert column right"],
    ],
    [
      ["align-left", "Align left"],
      ["align-center", "Align center"],
      ["align-right", "Align right"],
    ],
    [
      ["delete-row", "Delete row"],
      ["delete-column", "Delete column"],
      ["delete-table", "Delete table"],
    ],
  ];

  function openTableMenu(cell: HTMLTableCellElement, x: number, y: number) {
    closePopover();
    const range = selectionRange() ?? lastRange;
    const align = alignOf(tableOf(cell), columnOf(cell));

    const menu = document.createElement("div");
    menu.className = "table-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Table");
    TABLE_MENU.forEach((group, index) => {
      if (index > 0) {
        const separator = document.createElement("div");
        separator.className = "table-menu-separator";
        separator.setAttribute("role", "separator");
        menu.append(separator);
      }
      for (const [action, label] of group) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "table-menu-item";
        item.tabIndex = -1;
        item.dataset.action = action;
        item.textContent = label;
        if (action.startsWith("align-")) {
          item.setAttribute("role", "menuitemradio");
          item.setAttribute("aria-checked", String(action === `align-${align}`));
        } else {
          item.setAttribute("role", "menuitem");
        }
        menu.append(item);
      }
    });

    document.body.append(menu);
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const left = Math.max(8, Math.min(x, document.documentElement.clientWidth - width - 8));
    const top = y + height > window.innerHeight - 8 ? Math.max(8, y - height) : y;
    menu.style.left = `${left + window.scrollX}px`;
    menu.style.top = `${top + window.scrollY}px`;
    popover = { node: menu, range: range?.cloneRange() ?? null };

    const items = [...menu.querySelectorAll("button")];
    // Keep focus on the menu while clicking, so it is not closed before the click.
    menu.addEventListener("mousedown", (event) => event.preventDefault());
    menu.addEventListener("click", (event) => {
      const item = closest(event.target, "button");
      if (!item) return;
      closePopover(true);
      // Every item has an action.
      tableAction(item.dataset.action ?? "", cell);
      onState();
    });
    menu.addEventListener("keydown", (event) => {
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      let next: HTMLButtonElement | null | undefined = null;
      if (event.key === "ArrowDown") next = items[(index + 1) % items.length];
      else if (event.key === "ArrowUp") next = items[(index - 1 + items.length) % items.length];
      else if (event.key === "Home") next = items[0];
      else if (event.key === "End") next = items[items.length - 1];
      else if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        closePopover(true);
        return;
      } else {
        return;
      }
      event.preventDefault();
      next?.focus();
    });
    menu.addEventListener("focusout", (event) => {
      if (popover?.node === menu && !menu.contains(event.relatedTarget as Node | null)) closePopover(false);
    });
    items[0]?.focus();
  }

  // -------------------------------------------------------------- toolbar

  /** Puts focus and the selection back in the editor, where they were last. */
  function restoreFocus() {
    if (selectionRange()) return;
    root.focus({ preventScroll: true });
    if (lastRange && root.contains(lastRange.startContainer) && root.contains(lastRange.endContainer)) {
      const selection = currentSelection();
      selection.removeAllRanges();
      selection.addRange(lastRange);
    } else {
      const last = root.lastElementChild;
      if (last) caretToStart(last);
    }
  }

  const ACTIONS: Record<string, (value?: string) => void> = {
    bold: () => command("bold"),
    italic: () => command("italic"),
    code: toggleInlineCode,
    link: openLinkPopover,
    block: (tag) => {
      if (tag) setBlock(tag, false);
    },
    ul: () => toggleList("ul"),
    ol: () => toggleList("ol"),
    quote: toggleQuote,
    codeblock: toggleCodeBlock,
    table: insertTable,
    rule: insertRule,
    image: () => onPickImages(selectionRange()?.cloneRange() ?? null),
    undo: () => undo(),
    redo: () => redo(),
  };

  /** Runs a toolbar action on the editor's selection. */
  function run(action: string, value?: string) {
    if (!enabled() || !ACTIONS[action]) return;
    restoreFocus();
    ACTIONS[action](value);
    onState();
  }

  /** What is applied at the selection, for the toolbar's active and disabled states. */
  function state() {
    if (!enabled()) return null;
    const range = selectionRange() ?? lastRange;
    const start = range && root.contains(range.startContainer) ? element(range.startContainer) : null;
    const within = (selector: string) => {
      const found = start?.closest<HTMLElement>(selector);
      return found && found !== root && root.contains(found) ? found : null;
    };
    const block = start ? currentBlock(range) : null;
    const item = within("li");
    const inCode = Boolean(within("pre"));
    return {
      bold: Boolean(within("strong, b")),
      italic: Boolean(within("em, i")),
      code: !inCode && Boolean(within("code")),
      link: Boolean(within("a")),
      block: block && /^H[1-6]$/.test(block.tagName) ? block.tagName.toLowerCase() : "p",
      list: item ? parentOf(item).tagName.toLowerCase() : null,
      quote: Boolean(within("blockquote")),
      table: Boolean(within("table")),
      codeBlock: inCode,
      inItem: Boolean(item),
      canUndo: history.undoStack.length > 0,
      canRedo: history.redoStack.length > 0,
    };
  }

  function toggleList(tag: string) {
    const block = currentBlock();
    if (block?.tagName === "LI") {
      // Already a list: switch its type, or leave the list if it is the same type.
      const list = parentOf(block);
      history.record();
      if (list.tagName === tag.toUpperCase()) {
        document.execCommand(tag === "ol" ? "insertOrderedList" : "insertUnorderedList");
      } else {
        replaceTag(list, tag);
      }
      changed();
      return;
    }
    if (!block || block.closest("pre, th, td")) return;
    history.record();
    makeList(block, tag);
    changed();
  }

  function makeList(block: Element, tag: string, start = 1) {
    const previous = block.previousElementSibling;
    const item = document.createElement("li");
    keepSelection(() => {
      item.append(...block.childNodes);
      if (previous?.tagName === tag.toUpperCase() && start === 1) {
        previous.append(item);
        block.remove();
      } else {
        const list = document.createElement(tag);
        if (start !== 1) list.setAttribute("start", String(start));
        list.append(item);
        block.replaceWith(list);
      }
    }, block, item);
    return fill(item);
  }

  function indentItem(item: Element) {
    const previous = item.previousElementSibling;
    if (previous?.tagName !== "LI") return false;
    const tag = parentOf(item).tagName;
    keepSelection(() => {
      let sublist = previous.lastElementChild;
      if (sublist?.tagName !== tag) {
        sublist = document.createElement(tag);
        previous.append(sublist);
      }
      sublist.append(item);
    });
    return true;
  }

  function outdentItem(item: Element) {
    const list = parentOf(item);
    const parentItem = list.parentElement;
    if (parentItem?.tagName !== "LI") return false;
    keepSelection(() => {
      // Items after this one become its children, so the order on screen stays the same.
      const following: ChildNode[] = [];
      for (let next = item.nextSibling; next; next = next.nextSibling) following.push(next);
      if (following.length > 0) {
        let sublist = item.lastElementChild;
        if (sublist?.tagName !== list.tagName) {
          sublist = document.createElement(list.tagName);
          item.append(sublist);
        }
        sublist.append(...following);
      }
      parentItem.after(item);
      if (list.children.length === 0) list.remove();
    });
    return true;
  }

  function toggleInlineCode() {
    const range = selectionRange();
    if (!range) return;
    const existing = element(range.commonAncestorContainer)?.closest("code");
    if (existing && !existing.closest("pre") && root.contains(existing)) {
      history.record();
      keepSelection(() => existing.replaceWith(...existing.childNodes));
      changed();
      return;
    }
    if (range.collapsed || element(range.commonAncestorContainer)?.closest("pre")) return;
    const text = range.toString();
    if (text.includes("\n") || currentBlock(range) !== element(range.endContainer)?.closest(TEXT_BLOCKS)) return;
    history.record();
    const code = document.createElement("code");
    code.textContent = text;
    range.deleteContents();
    range.insertNode(code);
    const selection = currentSelection();
    selection.removeAllRanges();
    const selected = document.createRange();
    selected.selectNodeContents(code);
    selection.addRange(selected);
    changed();
  }

  // --------------------------------------------------------- link popover

  /** Under the link at the caret: its address and a button to open it, as links are edited on click. */
  let chip: { node: HTMLElement; link: HTMLAnchorElement; address: HTMLElement } | null = null;

  function hideLinkChip() {
    chip?.node.remove();
    chip = null;
  }

  function updateLinkChip() {
    const range = selectionRange();
    const link = enabled() && range && !popover ? element(range.startContainer)?.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link || !root.contains(link)) {
      hideLinkChip();
      return;
    }
    if (chip?.link !== link) {
      hideLinkChip();
      const node = document.createElement("div");
      node.className = "link-chip";
      const address = document.createElement("span");
      address.className = "link-chip-address";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "link-chip-open";
      open.textContent = "Open";
      open.title = `Open link (${MAC ? "⌘" : "Ctrl+"}click)`;
      // Keep the caret in the editor.
      node.addEventListener("mousedown", (event) => event.preventDefault());
      open.addEventListener("click", () => onOpenLink(link));
      node.append(address, open);
      document.body.append(node);
      chip = { node, link, address };
    }
    // The link matched [href], so it has one.
    const href = link.getAttribute("href") ?? "";
    chip.address.textContent = href;
    chip.address.title = href;
    const rect = link.getBoundingClientRect();
    chip.node.style.top = `${rect.bottom + window.scrollY + 6}px`;
    chip.node.style.left = `${Math.max(8, Math.min(rect.left + window.scrollX, document.documentElement.clientWidth - chip.node.offsetWidth - 8))}px`;
  }

  // ------------------------------------------------------------ code copy

  /** Over the top-right corner of the code block under the mouse or the caret: copies its text. */
  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "code-copy";
  copyButton.title = "Copy code";
  copyButton.setAttribute("aria-label", "Copy code");
  copyButton.hidden = true;
  document.body.append(copyButton);
  let copyTarget: HTMLPreElement | null = null;
  let hoveredCode: HTMLPreElement | null = null;
  let copiedTimer = 0;

  function setCopyIcon(shapes: IconShape[]) {
    copyButton.replaceChildren(svgIcon(shapes));
  }
  setCopyIcon(COPY_ICON);

  function codeBlockAt(node: Node | null | undefined) {
    const pre = element(node)?.closest("pre");
    return pre && root.contains(pre) ? pre : null;
  }

  function hideCodeCopy() {
    hoveredCode = null;
    copyTarget = null;
    copyButton.hidden = true;
  }

  function updateCodeCopy() {
    const pre = hoveredCode?.isConnected ? hoveredCode : codeBlockAt(selectionRange()?.startContainer);
    const rect = pre?.getBoundingClientRect();
    if (!pre || !rect || rect.width === 0) {
      copyTarget = null;
      copyButton.hidden = true;
      return;
    }
    if (pre !== copyTarget) {
      clearTimeout(copiedTimer);
      setCopyIcon(COPY_ICON);
      copyTarget = pre;
    }
    copyButton.hidden = false;
    copyButton.style.top = `${rect.top + window.scrollY + 6}px`;
    copyButton.style.left = `${rect.right + window.scrollX - copyButton.offsetWidth - 6}px`;
  }

  // Keep the caret in the editor.
  copyButton.addEventListener("mousedown", (event) => event.preventDefault());
  copyButton.addEventListener("click", async () => {
    if (!copyTarget) return;
    try {
      await navigator.clipboard.writeText(codeBlockText(copyTarget));
    } catch (error) {
      console.error(error);
      return;
    }
    setCopyIcon(CHECK_ICON);
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => setCopyIcon(COPY_ICON), 1500);
  });
  copyButton.addEventListener("mouseleave", (event) => {
    hoveredCode = codeBlockAt(event.relatedTarget as Node | null);
    updateCodeCopy();
  });
  root.addEventListener("mouseover", (event) => {
    hoveredCode = codeBlockAt(event.target as Node | null);
    updateCodeCopy();
  });
  root.addEventListener("mouseleave", (event) => {
    if (copyButton.contains(event.relatedTarget as Node | null)) return;
    hoveredCode = null;
    updateCodeCopy();
  });
  root.addEventListener("input", updateCodeCopy);
  window.addEventListener("resize", updateCodeCopy);

  function closePopover(restore?: boolean) {
    if (!popover) return;
    const { node, range } = popover;
    popover = null;
    node.remove();
    if (restore && range) {
      root.focus();
      const selection = currentSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function openLinkPopover() {
    const range = selectionRange();
    if (!range) return;
    closePopover();
    hideLinkChip();
    const link = element(range.commonAncestorContainer)?.closest("a");
    const existing = link && root.contains(link) ? link : null;

    const form = document.createElement("form");
    form.className = "link-popover";
    form.setAttribute("role", "dialog");
    form.setAttribute("aria-label", "Link");
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "url";
    input.placeholder = "Paste or type a link";
    input.setAttribute("aria-label", "Link address");
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = existing?.getAttribute("href") ?? "";
    const hint = document.createElement("p");
    hint.className = "link-popover-hint";
    hint.textContent = existing ? "Enter to update, empty to remove, Esc to cancel" : "Enter to add, Esc to cancel";
    form.append(input, hint);

    const rect = (range.collapsed && existing ? existing : range).getBoundingClientRect();
    form.style.top = `${rect.bottom + window.scrollY + 8}px`;
    form.style.left = `${Math.max(8, Math.min(rect.left + window.scrollX, document.documentElement.clientWidth - 328))}px`;
    document.body.append(form);
    popover = { node: form, range: range.cloneRange() };

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = linkValue(input.value);
      if (value !== "" && safeHref(value) === null) {
        hint.textContent = "Use an http, https, or mailto link";
        return;
      }
      applyLink(value, existing);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePopover(true);
      }
    });
    input.addEventListener("blur", () => {
      if (popover?.node === form) closePopover(false);
    });
    input.focus();
    input.select();
  }

  /** "example.com" means https://example.com and "a@b.c" means mailto:, not a path inside Trama. */
  function linkValue(raw: string) {
    const value = raw.trim();
    if (value === "" || /^[a-z][a-z0-9+.-]*:/i.test(value) || /^[/#?.]/.test(value)) return value;
    return /^[^\s/@]+@[^\s/@]+$/.test(value) ? `mailto:${value}` : `https://${value}`;
  }

  function applyLink(value: string, existing: HTMLAnchorElement | null) {
    const range = popover?.range;
    closePopover(true);
    if (!range) return;
    history.record();
    if (value === "") {
      if (existing) keepSelection(() => existing.replaceWith(...existing.childNodes));
      changed();
      return;
    }
    const href = safeHref(value);
    // The popover only applies values that safeHref accepts.
    if (href === null) return;
    if (existing) {
      existing.setAttribute("href", href);
    } else if (range.collapsed) {
      const link = document.createElement("a");
      link.setAttribute("href", href);
      link.textContent = value;
      range.insertNode(link);
      if (link.parentNode) setCaret(link.parentNode, [...link.parentNode.childNodes].indexOf(link) + 1);
    } else {
      document.execCommand("createLink", false, href);
    }
    changed();
  }

  // ----------------------------------------------------------- autoformat

  /** Markdown typed at the start of a paragraph: "# ", "- ", "1. ", "> ". */
  function blockAutoformat() {
    const range = selectionRange();
    if (!range?.collapsed) return false;
    const block = currentBlock(range);
    if (!block || !block.matches("p, div") || block.closest("li, pre")) return false;
    const prefix = textBefore(block, range);

    const heading = /^(#{1,6}) $/.exec(prefix);
    const bullet = /^[-*+] $/.test(prefix);
    const ordered = /^(\d{1,9})[.)] $/.exec(prefix);
    const quote = prefix === "> ";
    if (!heading && !bullet && !ordered && !quote) return false;

    history.record();
    removePrefix(block, prefix.length);
    let target: Element;
    if (heading) {
      target = replaceTag(block, `h${heading[1]?.length}`);
    } else if (bullet || ordered) {
      target = makeList(block, bullet ? "ul" : "ol", ordered ? Number(ordered[1]) : 1);
    } else {
      const quoteNode = document.createElement("blockquote");
      keepSelection(() => {
        block.replaceWith(quoteNode);
        quoteNode.append(block.tagName === "P" ? block : replaceTag(block, "p"));
      });
      target = quoteNode.firstChild as Element;
    }
    caretToStart(target);
    changed();
    return true;
  }

  const INLINE_RULES = [
    { pattern: /(?<![\\*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, tag: "strong" },
    { pattern: /(?<![\\\w_])__([^_\s](?:[^_]*[^_\s])?)__$/, tag: "strong" },
    { pattern: /(?<![\\*])\*([^*\s](?:[^*]*[^*\s])?)\*$/, tag: "em" },
    { pattern: /(?<![\\\w_])_([^_\s](?:[^_]*[^_\s])?)_$/, tag: "em" },
    { pattern: /(?<![\\`])`([^`]+)`$/, tag: "code" },
    { pattern: /(?<![\\!])\[([^\]]+)\]\(([^()\s]+)\)$/, tag: "a" },
  ];

  /** Markdown typed inline: **strong**, _em_, `code`, [text](url). */
  function inlineAutoformat() {
    const range = selectionRange();
    if (!range?.collapsed || range.startContainer.nodeType !== Node.TEXT_NODE) return false;
    const text = range.startContainer as Text;
    const parent = parentOf(text);
    if (parent.closest("pre, code, a")) return false;
    // Pasted text is a node of its own: join it with its neighbours so "[a](" + a pasted path + ")" matches.
    const offset = joinTextSiblings(text, range.startOffset);
    const before = text.data.slice(0, offset);

    for (const rule of INLINE_RULES) {
      const match = rule.pattern.exec(before);
      if (!match) continue;
      const href = rule.tag === "a" ? safeHref(match[2] ?? "") : null;
      if (rule.tag === "a" && href === null) continue;

      history.record();
      const node = document.createElement(rule.tag);
      node.textContent = match[1] ?? "";
      if (href) node.setAttribute("href", href);
      // A zero-width space after the new element keeps the caret, and what is typed next, outside it.
      const rest = document.createTextNode("\u200b" + text.data.slice(offset));
      text.data = before.slice(0, match.index);
      text.after(node, rest);
      setCaret(rest, 1);
      changed();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------ slash commands

  // "/" at the start of a block or after a space opens a menu of blocks; the
  // text typed after it filters the menu. `slash` is where that "/" is.
  let slash: { text: Text; offset: number } | null = null;
  const slashMenu = createSlashMenu(root, applySlash);

  /** The text typed after the "/", or null if the caret has left it. */
  function slashQuery() {
    const range = selectionRange();
    if (!slash || !range?.collapsed) return null;
    const { text, offset } = slash;
    if (range.startContainer !== text || !text.isConnected || range.startOffset <= offset || text.data[offset] !== "/") return null;
    return text.data.slice(offset + 1, range.startOffset);
  }

  function closeSlash() {
    if (!slash) return;
    slash = null;
    slashMenu.close();
  }

  function updateSlash() {
    if (!slash) return;
    const query = slashQuery();
    // A space after a query that matches nothing means it was just text.
    if (query === null || (/\s$/.test(query) && matchCommands(query).length === 0)) {
      closeSlash();
      return;
    }
    const at = document.createRange();
    at.setStart(slash.text, slash.offset);
    at.setEnd(slash.text, slash.offset + 1);
    slashMenu.show(query, at.getBoundingClientRect());
  }

  /** Opens the menu if a "/" was just typed where a command can start. */
  function openSlash() {
    const range = selectionRange();
    if (!range?.collapsed || range.startContainer.nodeType !== Node.TEXT_NODE) return;
    const text = range.startContainer as Text;
    const offset = range.startOffset - 1;
    if (offset < 0 || text.data[offset] !== "/" || parentOf(text).closest("pre, code, a, th, td")) return;
    const block = currentBlock(range);
    if (!block) return;
    const before = textBefore(block, range).slice(0, -1);
    if (before !== "" && !/\s$/.test(before)) return;
    slash = { text, offset };
    updateSlash();
  }

  function handleSlashKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return false;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        slashMenu.move(event.key === "ArrowDown" ? 1 : -1);
        return true;
      case "Enter":
      case "Tab": {
        const id = slashMenu.active();
        if (!id) {
          closeSlash();
          return false;
        }
        applySlash(id);
        return true;
      }
      case "Escape":
        closeSlash();
        return true;
      default:
        return false;
    }
  }

  /** Leaves a top-level list: items after `item` move to a new list after the paragraph that replaces it. */
  function leaveList(item: Element) {
    const list = parentOf(item);
    const rest = document.createElement(list.tagName);
    for (let next = item.nextSibling; next; next = item.nextSibling) rest.append(next);
    const p = emptyParagraph();
    list.after(p);
    if (rest.children.length > 0) p.after(rest);
    item.remove();
    if (list.children.length === 0) list.remove();
    setCaret(p, 0);
    return p;
  }

  /** Turns an empty list item into an empty paragraph outside the list. */
  function liftItem(item: Element) {
    const list = parentOf(item);
    if (list.parentElement?.tagName !== "LI") return leaveList(item);
    // A nested item: the paragraph goes after the whole list.
    const top = topLevel(item);
    item.remove();
    if (list.children.length === 0) list.remove();
    const p = emptyParagraph();
    top.after(p);
    setCaret(p, 0);
    return p;
  }

  /** Removes the "/" and the query, and runs the command on the block, or on a new one below it if it has content. */
  function applySlash(id: string) {
    const query = slashQuery();
    const at = slash;
    closeSlash();
    if (query === null || !at) return;
    history.record();
    history.paused = true;
    try {
      at.text.deleteData(at.offset, query.length + 1);
      setCaret(at.text, at.offset);
      let block = currentBlock();
      // A paragraph in a loose list item counts as the item.
      if (block?.parentElement?.tagName === "LI") block = block.parentElement;
      if (block) {
        if (!isEmpty(block) || block.querySelector("ul, ol")) {
          const below = block.tagName === "LI" ? document.createElement("li") : document.createElement("p");
          block.after(below);
          block = below;
        }
        const box = [...block.children].find(isTaskBox);
        block.replaceChildren(...(box ? [box] : []), document.createElement("br"));
        setCaret(block, box ? 1 : 0);
        runSlashCommand(id, block);
      }
    } finally {
      history.paused = false;
    }
    changed();
  }

  function runSlashCommand(id: string, block: HTMLElement) {
    if (block.tagName === "LI") {
      const list = parentOf(block).tagName;
      const box = [...block.children].find(isTaskBox);
      if ((id === "ul" || id === "task") && list === "UL") {
        if (id === "task" && !box) block.prepend(checkbox(false));
        if (id === "ul" && box) box.remove();
        setCaret(block, id === "task" ? 1 : 0);
        return;
      }
      if (id === "ol" && list === "OL") return;
      block = liftItem(block);
    }
    if (/^(p|h[1-6])$/.test(id)) {
      setBlock(id, false);
      return;
    }
    // Lists, tables, and the rest replace an empty paragraph, not an empty heading.
    if (/^H[1-6]$/.test(block.tagName)) block = replaceTag(block, "p");
    switch (id) {
      case "ul":
      case "ol":
        toggleList(id);
        break;
      case "task": {
        const item = makeList(block, "ul");
        item.prepend(checkbox(false));
        setCaret(item, 1);
        break;
      }
      case "quote":
        if (!block.closest("blockquote")) toggleQuote();
        break;
      case "codeblock":
        toggleCodeBlock();
        break;
      case "table":
        insertTable();
        break;
      case "rule":
        insertRule();
        break;
      case "image":
        onPickImages(selectionRange()?.cloneRange() ?? null);
        break;
    }
  }

  /** Splits a to-do item at the caret; the new item after it gets an unchecked checkbox. */
  function splitTaskItem(item: Element, range: Range) {
    if (!range.collapsed) range.deleteContents();
    const created = document.createElement("li");
    created.append(checkbox(false));
    if (textBefore(item, range) === "" && !item.querySelector("img")) {
      // At the start of the item: an empty item goes above, and the caret stays.
      created.append(document.createElement("br"));
      item.before(created);
      return;
    }
    const tail = document.createRange();
    tail.setStart(range.startContainer, range.startOffset);
    tail.setEnd(item, item.childNodes.length);
    created.append(tail.extractContents());
    item.after(created);
    for (const p of created.querySelectorAll("p")) fill(p);
    if (created.textContent.replace(/\u200b/g, "") === "" && !created.querySelector("br, img")) {
      created.append(document.createElement("br"));
    }
    const walker = document.createTreeWalker(created, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode() as Text | null;
    while (text && text.data === "") text = walker.nextNode() as Text | null;
    if (text) {
      setCaret(text, 0);
    } else {
      const br = created.querySelector("br");
      if (br?.parentNode) setCaret(br.parentNode, [...br.parentNode.childNodes].indexOf(br));
    }
  }

  // --------------------------------------------------------------- keys

  function handleEnter(event: KeyboardEvent) {
    const range = selectionRange();
    const block = currentBlock(range);
    if (!range || !block) return false;

    // Table cells hold a single line.
    if (block.closest("th, td")) return true;

    const pre = block.closest("pre");
    if (pre) {
      history.record();
      if (!range.collapsed) range.deleteContents();
      const code = pre.querySelector("code") ?? pre;
      const before = document.createRange();
      before.setStart(code, 0);
      before.setEnd(range.startContainer, range.startOffset);
      const after = document.createRange();
      after.setStart(range.endContainer, range.endOffset);
      after.setEnd(code, code.childNodes.length);
      const textBeforeCaret = codeText(before.cloneContents());
      // Enter on an empty last line leaves the code block.
      if (codeText(after.cloneContents()).replace(/\n+$/, "") === "" && textBeforeCaret.endsWith("\n")) {
        while (code.lastChild && (code.lastChild.nodeName === "BR" || (code.lastChild.nodeType === Node.TEXT_NODE && /^\n*$/.test((code.lastChild as Text).data)))) {
          code.lastChild.remove();
        }
        if (code.lastChild?.nodeType === Node.TEXT_NODE) {
          (code.lastChild as Text).data = (code.lastChild as Text).data.replace(/\n$/, "");
        }
        if (!code.hasChildNodes()) code.append(document.createElement("br"));
        const p = emptyParagraph();
        pre.after(p);
        setCaret(p, 0);
      } else {
        // The browser keeps a placeholder line break at the end so the new line shows.
        document.execCommand("insertLineBreak");
      }
      changed();
      return true;
    }

    if (!event.shiftKey && range.collapsed && block.tagName === "LI" && block.textContent.replace(/[\u200b\s]/g, "") === "" && !block.querySelector("img, ul, ol")) {
      history.record();
      if (!outdentItem(block)) leaveList(block);
      changed();
      return true;
    }

    // Enter in a to-do item starts another to-do item.
    const item = block.closest("li");
    if (!event.shiftKey && item && root.contains(item) && (block === item || block.parentElement === item) && isTaskBox(item.firstElementChild)) {
      history.record();
      splitTaskItem(item, range);
      changed();
      return true;
    }

    if (event.shiftKey || !range.collapsed || !block.matches("p, div")) return false;
    const text = block.textContent.replace(/\u00a0/g, " ").trim();

    const fence = /^(?:```|~~~)([^`\s]*)$/.exec(text);
    if (fence && !block.closest("li")) {
      history.record();
      const code = codeBlock(fence[1]);
      block.replaceWith(code);
      setCaret(code.firstChild as HTMLElement, 0);
      changed();
      return true;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(text) && !block.closest("li")) {
      history.record();
      const p = emptyParagraph();
      block.replaceWith(document.createElement("hr"), p);
      setCaret(p, 0);
      changed();
      return true;
    }

    // An empty last paragraph in a quote leaves the quote.
    const quote = block.parentElement;
    if (quote?.tagName === "BLOCKQUOTE" && text === "" && block === quote.lastElementChild) {
      history.record();
      quote.after(block);
      if (quote.children.length === 0) quote.remove();
      setCaret(block, 0);
      changed();
      return true;
    }
    return false;
  }

  function handleBackspace() {
    const range = selectionRange();
    if (!range?.collapsed) return false;
    const block = currentBlock(range);
    if (!block || textBefore(block, range) !== "") return false;
    // Cells are never merged.
    if (block.closest("th, td")) return true;
    // Images before the caret are content too.
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(range.startContainer, range.startOffset);
    if (before.cloneContents().querySelector?.("img")) return false;

    // At the start of a task item, the checkbox goes first and the item stays.
    const item = block.closest("li");
    const box = item?.firstElementChild;
    if (item && box && isTaskBox(box) && root.contains(item) && textBefore(item, range) === "") {
      history.record();
      keepSelection(() => box.remove());
      changed();
      return true;
    }

    // Text after a table never merges into its last cell; an empty block goes away.
    const table = block.previousElementSibling;
    if (table?.tagName === "TABLE") {
      const cells = table.querySelectorAll("th, td");
      const cell = cells[cells.length - 1];
      if (isEmpty(block)) {
        history.record();
        block.remove();
        changed();
      }
      if (cell) setCaret(cell, cell.childNodes.length);
      return true;
    }

    if (/^H[1-6]$/.test(block.tagName)) {
      history.record();
      caretToStart(replaceTag(block, "p"));
      changed();
      return true;
    }
    const pre = block.closest("pre");
    if (pre && codeText(pre).replace(/\n+$/, "") === "") {
      history.record();
      const p = emptyParagraph();
      pre.replaceWith(p);
      setCaret(p, 0);
      changed();
      return true;
    }
    if (pre) return true;
    const quote = block.parentElement;
    if (quote?.tagName === "BLOCKQUOTE" && block === quote.firstElementChild) {
      history.record();
      keepSelection(() => {
        quote.before(block);
        if (quote.children.length === 0) quote.remove();
      });
      changed();
      return true;
    }
    if (block.tagName === "LI" && parentOf(block).parentElement?.tagName === "LI") {
      history.record();
      outdentItem(block);
      changed();
      return true;
    }
    return false;
  }

  function handleDelete() {
    const range = selectionRange();
    if (!range?.collapsed) return false;
    const block = currentBlock(range);
    if (!block || textAfter(block, range) !== "") return false;
    if (block.closest("th, td")) return true;
    // A table never merges into the block before it; an empty block goes away.
    const table = block.nextElementSibling;
    if (table?.tagName === "TABLE") {
      const cell = table.querySelector("th, td");
      if (isEmpty(block)) {
        history.record();
        block.remove();
        changed();
      }
      if (cell) setCaret(cell, 0);
      return true;
    }
    return false;
  }

  function handleTab(event: KeyboardEvent) {
    const range = selectionRange();
    const block = currentBlock(range);
    if (!range || !block) return false;
    const cell = block.closest<HTMLTableCellElement>("th, td");
    if (cell) {
      const cells = [...tableOf(cell).querySelectorAll("th, td")];
      const next = cells[cells.indexOf(cell) + (event.shiftKey ? -1 : 1)];
      // Tab in the last cell adds a row.
      if (!next && !event.shiftKey) {
        history.record();
        // A new row has at least one cell.
        setCaret(insertRow(cell, true).cells[0] as HTMLTableCellElement, 0);
        changed();
      } else if (next) {
        const selected = document.createRange();
        selected.selectNodeContents(next);
        const selection = currentSelection();
        selection.removeAllRanges();
        selection.addRange(selected);
      }
      return true;
    }
    if (block.closest("pre")) {
      if (event.shiftKey) return true;
      history.record();
      range.deleteContents();
      insertText(range, "  ");
      changed();
      return true;
    }
    const item = element(range.startContainer)?.closest("li");
    if (!item || !root.contains(item)) return false;
    history.record();
    if (event.shiftKey ? outdentItem(item) : indentItem(item)) {
      changed();
    }
    return true;
  }

  function handleShortcut(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    if (event.altKey && !event.shiftKey && /^[0-6]$/.test(event.code.replace("Digit", ""))) {
      const level = Number(event.code.replace("Digit", ""));
      setBlock(level === 0 ? "p" : `h${level}`);
      return true;
    }
    if (event.altKey) return false;
    if (event.shiftKey) {
      if (event.code === "Digit7") toggleList("ol");
      else if (event.code === "Digit8") toggleList("ul");
      else if (key === "z") redo();
      else return false;
      return true;
    }
    switch (key) {
      case "b":
        command("bold");
        return true;
      case "i":
        command("italic");
        return true;
      case "e":
        toggleInlineCode();
        return true;
      case "k":
        openLinkPopover();
        return true;
      case "z":
        undo();
        return true;
      case "y":
        if (MAC) return false;
        redo();
        return true;
      case "s":
        onSave();
        return true;
      default:
        return false;
    }
  }

  function undo() {
    if (history.undo()) {
      onChange();
      onState();
    }
  }

  function redo() {
    if (history.redo()) {
      onChange();
      onState();
    }
  }

  root.addEventListener("keydown", (event) => {
    if (!enabled() || event.isComposing) return;
    if (slash && handleSlashKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    let handled = false;
    if (isMod(event)) {
      handled = handleShortcut(event);
    } else if (event.key === "Enter" && !event.altKey) {
      handled = handleEnter(event);
    } else if (event.key === "Backspace" && !event.altKey && !event.shiftKey) {
      handled = handleBackspace();
    } else if (event.key === "Delete" && !event.altKey && !event.shiftKey) {
      handled = handleDelete();
    } else if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) {
      handled = handleTab(event);
    }
    if (handled) event.preventDefault();
  });

  root.addEventListener("beforeinput", (event) => {
    if (!enabled()) return;
    const type = event.inputType;
    if (type === "historyUndo" || type === "historyRedo") {
      event.preventDefault();
      if (type === "historyUndo") undo();
      else redo();
      return;
    }
    if (type === "insertFromDrop" || type === "insertFromPaste" || type === "insertFromPasteAsQuotation") {
      // Handled by the paste and drop listeners, which sanitize the content.
      return;
    }
    if (type.startsWith("format") && type !== "formatBold" && type !== "formatItalic") {
      // Other native formatting (underline, colors…) has no markdown equivalent.
      event.preventDefault();
      return;
    }
    history.record(type.startsWith("insert") ? "insert" : type.startsWith("delete") ? "delete" : "command");
  });

  root.addEventListener("input", (event) => {
    if (!enabled()) return;
    if (event.inputType === "insertText" && event.data !== null) {
      const last = event.data.slice(-1);
      if ((last === " " || last === "\u00a0") && blockAutoformat()) return;
      if ("*_`)".includes(last) && inlineAutoformat()) return;
    }
    changed();
    if (slash) updateSlash();
    else if (event.inputType === "insertText" && event.data?.endsWith("/")) openSlash();
  });

  root.addEventListener("focusout", () => closeSlash());

  function insertSanitized(dataTransfer: DataTransfer, range: Range) {
    const html = dataTransfer.getData("text/html");
    const plain = dataTransfer.getData("text/plain");
    const inCode = element(range.startContainer)?.closest("pre");
    history.record();
    range.deleteContents();

    let nodes: Node[];
    // Markdown image source counts as images even when copied from a rendered page, with HTML.
    const images = inCode ? null : markdownImages(plain.trim());
    if (images) {
      nodes = images;
    } else if (html && !inCode) {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const blocks = toBlocks(sanitize(parsed.body, document.createElement("div")));
      const only = blocks.childNodes.length === 1 ? blocks.firstChild : null;
      // A single pasted paragraph merges into the current one.
      nodes = only?.nodeName === "P" ? [...only.childNodes] : [...blocks.childNodes];
    } else {
      const text = plain.replace(/\r\n?/g, "\n");
      const withBreaks = (line: string) =>
        line.split("\n").flatMap((part, index) => (index === 0 ? [document.createTextNode(part)] : [document.createElement("br"), document.createTextNode(part)]));
      const paragraphs = text.split(/\n{2,}/).filter((part) => part.trim() !== "");
      if (inCode) {
        nodes = [document.createTextNode(text)];
      } else if (paragraphs.length > 1) {
        nodes = paragraphs.map((part) => {
          const p = document.createElement("p");
          p.append(...withBreaks(part.trim()));
          return p;
        });
      } else {
        nodes = withBreaks(text.trim());
      }
    }
    if (nodes.length === 0) return;

    const isBlockNode = (node: Node): node is Element => isElement(node) && BLOCK_NAMES.test(node.tagName);
    const block = currentBlock(range);
    // `nodes` is not empty.
    const last = nodes[nodes.length - 1] as Node;
    if (nodes.some(isBlockNode) && block && !block.closest("li, pre, th, td")) {
      // Split the current block at the caret and put the pasted blocks in between.
      const tail = document.createRange();
      tail.setStart(range.startContainer, range.startOffset);
      tail.setEnd(block, block.childNodes.length);
      const rest = tail.extractContents();
      const after = block.cloneNode(false) as HTMLElement;
      after.append(rest);
      block.after(...nodes, after);
      if (block.textContent.trim() === "" && !block.querySelector("img")) block.remove();
      if (after.textContent.trim() === "" && !after.querySelector("img")) {
        after.remove();
      }
      const walker = document.createTreeWalker(last, NodeFilter.SHOW_TEXT);
      let end: Text | null = null;
      while (walker.nextNode()) end = walker.currentNode as Text;
      if (end) setCaret(end, end.data.length);
      else if (last.parentNode) setCaret(last.parentNode, [...last.parentNode.childNodes].indexOf(last as ChildNode) + 1);
    } else {
      const fragment = document.createDocumentFragment();
      for (const node of nodes) {
        fragment.append(isBlockNode(node) ? (node.tagName === "PRE" ? node.textContent : node.textContent + " ") : node);
      }
      range.insertNode(fragment);
      if (last.isConnected) {
        if (last.nodeType === Node.TEXT_NODE) setCaret(last, (last as Text).data.length);
        else if (last.parentNode) setCaret(last.parentNode, [...last.parentNode.childNodes].indexOf(last as ChildNode) + 1);
      }
    }
    changed();
  }

  root.addEventListener("paste", (event) => {
    if (!enabled() || !event.clipboardData) return;
    event.preventDefault();
    const range = selectionRange();
    if (range) insertSanitized(event.clipboardData, range);
  });

  root.addEventListener("dragover", (event) => {
    // Files can be dropped in to add images.
    if (enabled() && event.dataTransfer?.types.includes("Files")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  });

  root.addEventListener("drop", (event) => {
    if (!enabled() || !event.dataTransfer) return;
    event.preventDefault();
    const position = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    const range = position
      ? (() => {
          const r = document.createRange();
          r.setStart(position.offsetNode, position.offset);
          return r;
        })()
      : document.caretRangeFromPoint?.(event.clientX, event.clientY);
    if (range && root.contains(range.startContainer)) {
      setCaret(range.startContainer, range.startOffset);
      if (event.dataTransfer.files.length > 0) {
        onDropFiles([...event.dataTransfer.files], range);
      } else {
        insertSanitized(event.dataTransfer, range);
      }
    }
  });

  root.addEventListener("dragstart", (event) => {
    // Moving a selection by dragging would bypass history and sanitizing.
    if (enabled()) event.preventDefault();
  });

  root.addEventListener("click", (event) => {
    // Read as a checkbox only once isTaskBox() has checked it is one.
    const box = event.target as HTMLInputElement;
    if (!isTaskBox(box) || !root.contains(box)) return;
    if (!enabled()) {
      event.preventDefault();
      return;
    }
    // The browser has already toggled it; record the state from before the click.
    box.checked = !box.checked;
    history.record();
    box.checked = !box.checked;
    // The attribute too, so DOM snapshots keep the state.
    box.defaultChecked = box.checked;
    changed();
  });

  root.addEventListener("contextmenu", (event) => {
    if (!enabled()) return;
    // From the keyboard (Shift+F10 or the menu key) the target is the editor itself: use the caret.
    const from = event.target === root ? element(selectionRange()?.startContainer) : (event.target as Element | null);
    const cell = from?.closest?.<HTMLTableCellElement>("th, td");
    if (!cell || !root.contains(cell)) return;
    event.preventDefault();
    const keyboard = event.target === root || (event.clientX === 0 && event.clientY === 0);
    const rect = cell.getBoundingClientRect();
    openTableMenu(cell, keyboard ? rect.left : event.clientX, keyboard ? rect.bottom + 4 : event.clientY);
  });

  root.addEventListener("click", (event) => {
    if (!enabled() || !isMod(event)) return;
    const link = closest<HTMLAnchorElement>(event.target, "a[href]");
    if (link && root.contains(link)) {
      event.preventDefault();
      onOpenLink(link);
    }
  });

  document.addEventListener("selectionchange", () => {
    if (popover && !popover.node.contains(document.activeElement)) closePopover();
    updateSlash();
    updateLinkChip();
    updateCodeCopy();
    const range = selectionRange();
    if (range) {
      lastRange = range.cloneRange();
      onState();
    }
  });

  return { load, disable, run, state, insertImages };
}

export type Editor = ReturnType<typeof createEditor>;
