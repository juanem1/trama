// A WYSIWYG editor over the rendered document. The DOM stays within the
// shapes markdown.js produces, so serialize.js can turn it back into markdown.
// Formatting commands and autoformat change the DOM directly; undo and redo
// use our own snapshots so they work the same way for every change.

import { safeHref } from "./markdown.js";

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const TEXT_BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, pre, div";
const DROP_TAGS = new Set([
  "SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "HEAD", "TITLE", "META", "LINK", "IFRAME", "OBJECT", "EMBED",
  "SVG", "MATH", "CANVAS", "VIDEO", "AUDIO", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "FORM",
]);
const HISTORY_LIMIT = 200;
const TYPING_PAUSE = 1000;

function isMod(event) {
  return MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

function element(node) {
  return node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement ?? null;
}

function emptyParagraph() {
  const p = document.createElement("p");
  p.append(document.createElement("br"));
  return p;
}

function setCaret(node, offset) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Runs `change`, which may move the nodes around the selection, and puts the
 * selection back. A selection on `from` itself moves to `to`.
 */
function keepSelection(change, from = null, to = null) {
  const selection = window.getSelection();
  const map = (node) => (node === from ? to : node);
  const saved = selection.rangeCount > 0
    ? [map(selection.anchorNode), selection.anchorOffset, map(selection.focusNode), selection.focusOffset]
    : null;
  change();
  if (saved && saved[0]?.isConnected && saved[2]?.isConnected) {
    try {
      selection.setBaseAndExtent(...saved);
    } catch {
      // The offsets no longer fit; keep whatever selection the change left.
    }
  }
}

/** An empty block needs a <br> to have a line to put the caret on. */
function fill(block) {
  if (block.textContent.replace(/\u200b/g, "") === "" && !block.querySelector("br, img")) {
    block.replaceChildren(document.createElement("br"));
  }
  return block;
}

function replaceTag(node, tag) {
  const replacement = document.createElement(tag);
  keepSelection(() => {
    replacement.append(...node.childNodes);
    node.replaceWith(replacement);
  }, node, replacement);
  return fill(replacement);
}

/** Inserts plain text at a collapsed range and puts the caret after it. */
function insertText(range, text) {
  const node = range.startContainer;
  if (node.nodeType === Node.TEXT_NODE) {
    node.insertData(range.startOffset, text);
    setCaret(node, range.startOffset + text.length);
    return;
  }
  const inserted = document.createTextNode(text);
  range.insertNode(inserted);
  setCaret(inserted, text.length);
}

function codeBlock(language = "") {
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  if (language) code.dataset.language = language;
  code.append(document.createElement("br"));
  pre.append(code);
  return pre;
}

/** Text of a code block or part of one, where <br> is a line break. */
function codeText(node) {
  let text = "";
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const current = walker.currentNode;
    if (current.nodeType === Node.TEXT_NODE) text += current.data;
    else if (current.nodeName === "BR") text += "\n";
  }
  return text;
}

// --------------------------------------------------------------- history

/** Child-index path from `root` to `node`, so a selection survives a DOM snapshot. */
function pathOf(root, node) {
  const path = [];
  while (node && node !== root) {
    path.unshift([...node.parentNode.childNodes].indexOf(node));
    node = node.parentNode;
  }
  return node === root ? path : null;
}

function nodeAt(root, path) {
  let node = root;
  for (const index of path ?? []) {
    node = node?.childNodes[index];
  }
  return node ?? null;
}

class History {
  constructor(root) {
    this.root = root;
    this.clear();
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
    this.lastKind = null;
    this.lastTime = 0;
  }

  snapshot() {
    const selection = window.getSelection();
    let caret = null;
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

  restore(state) {
    this.root.replaceChildren(...state.nodes.map((node) => node.cloneNode(true)));
    const anchor = state.caret && nodeAt(this.root, state.caret.anchor);
    const focus = state.caret && nodeAt(this.root, state.caret.focus);
    try {
      if (anchor && focus) {
        window.getSelection().setBaseAndExtent(anchor, state.caret.anchorOffset, focus, state.caret.focusOffset);
        return;
      }
    } catch {
      // Fall through to placing the caret at the end.
    }
    setCaret(this.root, this.root.childNodes.length);
  }

  /** Records the current state before a change. Typing of the same kind is grouped until a pause. */
  record(kind = "command") {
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

function styleOf(node) {
  return (node.getAttribute("style") ?? "").toLowerCase();
}

/** Maps pasted HTML onto the shapes the editor supports. Builds new nodes; never reuses the input's. */
function sanitize(source, target) {
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.data.replace(/\s+/g, " ");
      // Whitespace between inline elements separates words; between blocks it means nothing.
      const betweenBlocks = /^(UL|OL|BLOCKQUOTE)$/.test(target.tagName) || /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR)$/.test(target.lastChild?.nodeName ?? "");
      if (text.trim() !== "" || (text !== "" && target.hasChildNodes() && !betweenBlocks)) {
        target.append(text);
      }
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || DROP_TAGS.has(node.tagName)) {
      continue;
    }
    const tag = node.tagName;
    const style = styleOf(node);
    let out = null;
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
      const alt = node.getAttribute("alt");
      if (alt) target.append(alt);
      continue;
    } else if ((tag === "B" || tag === "STRONG") && !/font-weight:\s*(normal|[1-4]00)/.test(style)) {
      out = document.createElement("strong");
    } else if (tag === "I" || tag === "EM") {
      out = document.createElement("em");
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
      if (out.tagName === "LI" && out.children.length === 1 && out.firstElementChild.tagName === "P" && out.childNodes.length === 1) {
        out.firstElementChild.replaceWith(...out.firstElementChild.childNodes);
      }
      target.append(out);
    } else {
      sanitize(node, target);
    }
  }
  return target;
}

/** Turns sanitized nodes into valid block structure: inline runs at block level become paragraphs. */
function toBlocks(container) {
  const isBlockNode = (node) => node.nodeType === Node.ELEMENT_NODE && /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR)$/.test(node.tagName);
  const out = document.createDocumentFragment();
  let paragraph = null;
  let list = null;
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
      node.replaceChildren(toBlocks(node));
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
        if (node.nodeType === Node.TEXT_NODE && node.data.trim() === "") continue;
        paragraph = document.createElement("p");
        out.append(paragraph);
      }
      paragraph.append(node);
    }
  }
  return out;
}

// ---------------------------------------------------------------- editor

export function createEditor(root, { onChange, onSave, onOpenLink, onState = () => {} }) {
  const history = new History(root);
  let popover = null;
  // The last selection inside the editor, so toolbar buttons act on it after taking focus.
  let lastRange = null;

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
    const isStray = (node) =>
      node.nodeType === Node.TEXT_NODE ||
      (node.nodeType === Node.ELEMENT_NODE && !node.matches("p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, pre, hr, div"));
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
    // Leave somewhere to type after a code block, list, quote, or rule at the end.
    const last = root.lastElementChild;
    if (!last || !last.matches("p, h1, h2, h3, h4, h5, h6, div")) {
      root.append(emptyParagraph());
    }
  }

  function load(fragment) {
    closePopover();
    root.replaceChildren(fragment);
    root.contentEditable = "true";
    normalize();
    history.clear();
    lastRange = null;
    onState();
  }

  function disable() {
    closePopover();
    root.contentEditable = "false";
    root.removeAttribute("contenteditable");
    history.clear();
    lastRange = null;
    onState();
  }

  function selectionRange() {
    const selection = window.getSelection();
    if (selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    return root.contains(range.commonAncestorContainer) ? range : null;
  }

  function currentBlock(range = selectionRange()) {
    const start = element(range?.startContainer);
    const block = start?.closest(TEXT_BLOCKS);
    return block && root.contains(block) && block !== root ? block : null;
  }

  /** Text from the start of `block` up to the caret. */
  function textBefore(block, range) {
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(range.startContainer, range.startOffset);
    return before.toString().replace(/\u00a0/g, " ").replace(/\u200b/g, "");
  }

  function textAfter(block, range) {
    const after = document.createRange();
    after.setStart(range.endContainer, range.endOffset);
    after.setEnd(block, block.childNodes.length);
    return after.toString().replace(/\u200b/g, "");
  }

  /** Removes the first `count` characters of a block, for markers like "# ". */
  function removePrefix(block, count) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let remaining = count;
    while (remaining > 0 && walker.nextNode()) {
      const text = walker.currentNode;
      const take = Math.min(remaining, text.data.length);
      text.deleteData(0, take);
      remaining -= take;
    }
  }

  function caretToStart(block) {
    fill(block);
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let first = walker.nextNode();
    while (first && first.data === "") first = walker.nextNode();
    setCaret(first ?? block, 0);
  }

  // ------------------------------------------------------------ commands

  function command(name, value) {
    history.record();
    document.execCommand(name, false, value);
    changed();
  }

  /** Makes the current block a heading or paragraph. With `toggle`, applying the same tag again makes a paragraph. */
  function setBlock(tag, toggle = true) {
    const block = currentBlock();
    if (!block || block.closest("pre") || block.tagName === "LI") return;
    const target = tag.toUpperCase();
    if (!toggle && block.tagName === target) return;
    history.record();
    replaceTag(block, toggle && block.tagName === target ? "p" : tag);
    changed();
  }

  /** The child of the editor that contains `node`: a whole list, quote, or paragraph. */
  function topLevel(node) {
    while (node && node.parentNode !== root) node = node.parentNode;
    return node;
  }

  function toggleQuote() {
    const block = currentBlock();
    if (!block) return;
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
    if (!block) return;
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
      caretToStart(paragraphs[0]);
    } else {
      const pre = codeBlock();
      const text = block.textContent.replace(/\u200b/g, "");
      if (text !== "") pre.firstChild.replaceChildren(text);
      block.replaceWith(pre);
      setCaret(pre.firstChild, pre.firstChild.childNodes.length);
    }
    changed();
  }

  function insertRule() {
    const block = currentBlock();
    if (!block) return;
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

  // -------------------------------------------------------------- toolbar

  /** Puts focus and the selection back in the editor, where they were last. */
  function restoreFocus() {
    if (selectionRange()) return;
    root.focus({ preventScroll: true });
    if (lastRange && root.contains(lastRange.startContainer) && root.contains(lastRange.endContainer)) {
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(lastRange);
    } else {
      const last = root.lastElementChild;
      if (last) caretToStart(last);
    }
  }

  const ACTIONS = {
    bold: () => command("bold"),
    italic: () => command("italic"),
    code: toggleInlineCode,
    link: openLinkPopover,
    block: (tag) => setBlock(tag, false),
    ul: () => toggleList("ul"),
    ol: () => toggleList("ol"),
    quote: toggleQuote,
    codeblock: toggleCodeBlock,
    rule: insertRule,
    undo: () => undo(),
    redo: () => redo(),
  };

  /** Runs a toolbar action on the editor's selection. */
  function run(action, value) {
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
    const within = (selector) => {
      const found = start?.closest(selector);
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
      list: item ? item.parentElement.tagName.toLowerCase() : null,
      quote: Boolean(within("blockquote")),
      codeBlock: inCode,
      inItem: Boolean(item),
      canUndo: history.undoStack.length > 0,
      canRedo: history.redoStack.length > 0,
    };
  }

  function toggleList(tag) {
    const block = currentBlock();
    if (block?.tagName === "LI") {
      // Already a list: switch its type, or leave the list if it is the same type.
      const list = block.parentElement;
      history.record();
      if (list.tagName === tag.toUpperCase()) {
        document.execCommand(tag === "ol" ? "insertOrderedList" : "insertUnorderedList");
      } else {
        replaceTag(list, tag);
      }
      changed();
      return;
    }
    if (!block || block.closest("pre")) return;
    history.record();
    makeList(block, tag);
    changed();
  }

  function makeList(block, tag, start = 1) {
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

  function indentItem(item) {
    const previous = item.previousElementSibling;
    if (previous?.tagName !== "LI") return false;
    const tag = item.parentElement.tagName;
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

  function outdentItem(item) {
    const list = item.parentElement;
    const parentItem = list.parentElement;
    if (parentItem?.tagName !== "LI") return false;
    keepSelection(() => {
      // Items after this one become its children, so the order on screen stays the same.
      const following = [];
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
    const selection = window.getSelection();
    selection.removeAllRanges();
    const selected = document.createRange();
    selected.selectNodeContents(code);
    selection.addRange(selected);
    changed();
  }

  // --------------------------------------------------------- link popover

  function closePopover(restore) {
    if (!popover) return;
    const { node, range } = popover;
    popover = null;
    node.remove();
    if (restore && range) {
      root.focus();
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function openLinkPopover() {
    const range = selectionRange();
    if (!range) return;
    closePopover();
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
  function linkValue(raw) {
    const value = raw.trim();
    if (value === "" || /^[a-z][a-z0-9+.-]*:/i.test(value) || /^[/#?.]/.test(value)) return value;
    return /^[^\s/@]+@[^\s/@]+$/.test(value) ? `mailto:${value}` : `https://${value}`;
  }

  function applyLink(value, existing) {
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
    if (existing) {
      existing.setAttribute("href", href);
    } else if (range.collapsed) {
      const link = document.createElement("a");
      link.setAttribute("href", href);
      link.textContent = value;
      range.insertNode(link);
      setCaret(link.parentNode, [...link.parentNode.childNodes].indexOf(link) + 1);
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
    let target;
    if (heading) {
      target = replaceTag(block, `h${heading[1].length}`);
    } else if (bullet || ordered) {
      target = makeList(block, bullet ? "ul" : "ol", ordered ? Number(ordered[1]) : 1);
    } else {
      const quoteNode = document.createElement("blockquote");
      keepSelection(() => {
        block.replaceWith(quoteNode);
        quoteNode.append(block.tagName === "P" ? block : replaceTag(block, "p"));
      });
      target = quoteNode.firstChild;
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
    const text = range.startContainer;
    const parent = text.parentElement;
    if (parent.closest("pre, code, a")) return false;
    const before = text.data.slice(0, range.startOffset);

    for (const rule of INLINE_RULES) {
      const match = rule.pattern.exec(before);
      if (!match) continue;
      const href = rule.tag === "a" ? safeHref(match[2]) : null;
      if (rule.tag === "a" && href === null) continue;

      history.record();
      const node = document.createElement(rule.tag);
      node.textContent = match[1];
      if (href) node.setAttribute("href", href);
      // A zero-width space after the new element keeps the caret, and what is typed next, outside it.
      const rest = document.createTextNode("\u200b" + text.data.slice(range.startOffset));
      text.data = before.slice(0, match.index);
      text.after(node, rest);
      setCaret(rest, 1);
      changed();
      return true;
    }
    return false;
  }

  // --------------------------------------------------------------- keys

  function handleEnter(event) {
    const range = selectionRange();
    const block = currentBlock(range);
    if (!range || !block) return false;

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
        while (code.lastChild && (code.lastChild.nodeName === "BR" || (code.lastChild.nodeType === Node.TEXT_NODE && /^\n*$/.test(code.lastChild.data)))) {
          code.lastChild.remove();
        }
        if (code.lastChild?.nodeType === Node.TEXT_NODE) {
          code.lastChild.data = code.lastChild.data.replace(/\n$/, "");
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
      if (!outdentItem(block)) {
        // Leave the list: items after this one move to a new list after the paragraph.
        const list = block.parentElement;
        const rest = document.createElement(list.tagName);
        for (let next = block.nextSibling; next; next = block.nextSibling) rest.append(next);
        const p = emptyParagraph();
        list.after(p);
        if (rest.children.length > 0) p.after(rest);
        block.remove();
        if (list.children.length === 0) list.remove();
        setCaret(p, 0);
      }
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
      setCaret(code.firstChild, 0);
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
    // Images before the caret are content too.
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(range.startContainer, range.startOffset);
    if (before.cloneContents().querySelector?.("img")) return false;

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
    if (block.tagName === "LI" && block.parentElement.parentElement?.tagName === "LI") {
      history.record();
      outdentItem(block);
      changed();
      return true;
    }
    return false;
  }

  function handleTab(event) {
    const range = selectionRange();
    const block = currentBlock(range);
    if (!block) return false;
    if (block.closest("pre")) {
      if (event.shiftKey) return true;
      history.record();
      range.deleteContents();
      insertText(range, "  ");
      changed();
      return true;
    }
    const item = element(range.startContainer).closest("li");
    if (!item || !root.contains(item)) return false;
    history.record();
    if (event.shiftKey ? outdentItem(item) : indentItem(item)) {
      changed();
    }
    return true;
  }

  function handleShortcut(event) {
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
    let handled = false;
    if (isMod(event)) {
      handled = handleShortcut(event);
    } else if (event.key === "Enter" && !event.altKey) {
      handled = handleEnter(event);
    } else if (event.key === "Backspace" && !event.altKey && !event.shiftKey) {
      handled = handleBackspace();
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
  });

  function insertSanitized(dataTransfer, range) {
    const html = dataTransfer.getData("text/html");
    const plain = dataTransfer.getData("text/plain");
    const inCode = element(range.startContainer)?.closest("pre");
    history.record();
    range.deleteContents();

    let nodes;
    if (html && !inCode) {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const blocks = toBlocks(sanitize(parsed.body, document.createElement("div")));
      const only = blocks.childNodes.length === 1 ? blocks.firstChild : null;
      // A single pasted paragraph merges into the current one.
      nodes = only?.tagName === "P" ? [...only.childNodes] : [...blocks.childNodes];
    } else {
      const text = plain.replace(/\r\n?/g, "\n");
      const withBreaks = (line) =>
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

    const isBlockNode = (node) => node.nodeType === Node.ELEMENT_NODE && /^(P|H[1-6]|UL|OL|BLOCKQUOTE|PRE|HR)$/.test(node.tagName);
    const block = currentBlock(range);
    const last = nodes[nodes.length - 1];
    if (nodes.some(isBlockNode) && block && !block.closest("li, pre")) {
      // Split the current block at the caret and put the pasted blocks in between.
      const tail = document.createRange();
      tail.setStart(range.startContainer, range.startOffset);
      tail.setEnd(block, block.childNodes.length);
      const rest = tail.extractContents();
      const after = block.cloneNode(false);
      after.append(rest);
      block.after(...nodes, after);
      if (block.textContent.trim() === "" && !block.querySelector("img")) block.remove();
      if (after.textContent.trim() === "" && !after.querySelector("img")) {
        after.remove();
      }
      const walker = document.createTreeWalker(last, NodeFilter.SHOW_TEXT);
      let end = null;
      while (walker.nextNode()) end = walker.currentNode;
      if (end) setCaret(end, end.data.length);
      else setCaret(last.parentNode, [...last.parentNode.childNodes].indexOf(last) + 1);
    } else {
      const fragment = document.createDocumentFragment();
      for (const node of nodes) {
        fragment.append(isBlockNode(node) ? (node.tagName === "PRE" ? node.textContent : node.textContent + " ") : node);
      }
      range.insertNode(fragment);
      if (last.isConnected) {
        if (last.nodeType === Node.TEXT_NODE) setCaret(last, last.data.length);
        else setCaret(last.parentNode, [...last.parentNode.childNodes].indexOf(last) + 1);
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
      insertSanitized(event.dataTransfer, range);
    }
  });

  root.addEventListener("dragstart", (event) => {
    // Moving a selection by dragging would bypass history and sanitizing.
    if (enabled()) event.preventDefault();
  });

  root.addEventListener("click", (event) => {
    if (!enabled() || !isMod(event)) return;
    const link = event.target.closest("a[href]");
    if (link && root.contains(link)) {
      event.preventDefault();
      onOpenLink(link);
    }
  });

  document.addEventListener("selectionchange", () => {
    if (popover && document.activeElement !== popover.node.querySelector("input")) closePopover();
    const range = selectionRange();
    if (range) {
      lastRange = range.cloneRange();
      onState();
    }
  });

  return { load, disable, run, state };
}
