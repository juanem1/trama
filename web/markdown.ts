// Renders markdown into DOM nodes. marked only parses (into tokens); this file
// builds the DOM, so HTML is never parsed or injected: raw HTML in the source
// is shown as text, and link and image URLs are filtered. See docs/security.md.

import { Lexer, type MarkedToken, type Token, type Tokens } from "marked";

const OPTIONS = { gfm: true };

/** Strips everything a browser ignores in a URL, so "java\tscript:" is seen as "javascript:". */
function normalizeUrl(url: string) {
  return url.replace(/[\u0000-\u0020\u007f]/g, "");
}

export function safeHref(url: string): string | null {
  const normalized = normalizeUrl(url);
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(normalized);
  if (scheme && !["http", "https", "mailto"].includes((scheme[1] ?? "").toLowerCase())) {
    return null;
  }
  return url.trim();
}

/** The URL of an uploaded file, with each path segment encoded. */
export function fileUrl(path: string) {
  return "/files/" + path.split("/").map(encodeURIComponent).join("/");
}

/** Only files served by Trama itself: `/files/<path>`, returned in canonical encoded form. */
export function safeImageSrc(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed.startsWith("/files/") || /[?#\\\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  let segments: string[];
  try {
    segments = trimmed.slice("/files/".length).split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
  const invalid = (segment: string) => segment === "" || segment === "." || segment === ".." || /[/\u0000-\u001f\u007f]/.test(segment);
  return segments.some(invalid) ? null : fileUrl(segments.join("/"));
}

const entities = new Map<string, string>();

/**
 * marked leaves named character references (`&amp;`, `&copy;`) for an HTML
 * renderer to decode. Each one is decoded on its own, in an inert document,
 * so nothing but the reference itself is ever parsed as HTML.
 */
function decodeEntities(text: string) {
  return text.replace(/&[a-zA-Z][a-zA-Z0-9]{1,31};/g, (reference) => {
    let decoded = entities.get(reference);
    if (decoded === undefined) {
      decoded = new DOMParser().parseFromString(reference, "text/html").body.textContent ?? "";
      entities.set(reference, decoded);
    }
    return decoded;
  });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, children?: (Node | string)[]): HTMLElementTagNameMap[K];
function el(tag: string, children?: (Node | string)[]): HTMLElement;
function el(tag: string, children: (Node | string)[] = []) {
  const node = document.createElement(tag);
  node.append(...children);
  return node;
}

function plainText(tokens: Token[]): string {
  return tokens
    .map((input) => {
      const token = input as Tokens.Generic;
      if (token.tokens) return plainText(token.tokens);
      if (token.type === "text" || token.type === "escape") return decodeEntities(token.text);
      return token.type === "br" ? " " : token.text ?? "";
    })
    .join("");
}

// ---------------------------------------------------------------- inline

function renderInline(tokens: Token[] | undefined) {
  const fragment = document.createDocumentFragment();
  for (const token of tokens ?? []) {
    fragment.append(inlineNode(token));
  }
  return fragment;
}

function inlineNode(input: Token): Node | string {
  const token = input as MarkedToken;
  switch (token.type) {
    case "text":
      return token.tokens ? renderInline(token.tokens) : decodeEntities(token.text);
    case "escape":
      return token.text;
    case "strong":
      return el("strong", [renderInline(token.tokens)]);
    case "em":
      return el("em", [renderInline(token.tokens)]);
    case "del":
      return el("del", [renderInline(token.tokens)]);
    case "codespan":
      return el("code", [token.text]);
    case "br":
      return el("br");
    case "link":
      return link(token);
    case "image":
      return image(token);
    // A task item's checkbox; list() puts it at the start of the item.
    case "checkbox":
      return "";
    default: {
      // Raw HTML and anything else is shown as its source text.
      const generic = input as Tokens.Generic;
      return generic.raw ?? generic.text ?? "";
    }
  }
}

function link(token: Tokens.Link) {
  const content = renderInline(token.tokens);
  const href = safeHref(decodeEntities(token.href));
  if (href === null) {
    return el("span", [content]);
  }
  const anchor = el("a", [content]);
  anchor.href = href;
  if (token.title) {
    anchor.title = decodeEntities(token.title);
  }
  if (/^https?:/i.test(normalizeUrl(href))) {
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
  }
  return anchor;
}

function image(token: Tokens.Image) {
  const alt = plainText(token.tokens ?? []);
  const src = safeImageSrc(decodeEntities(token.href));
  if (src === null) {
    return alt;
  }
  const node = el("img");
  node.src = src;
  node.alt = alt;
  node.loading = "lazy";
  if (token.title) {
    node.title = decodeEntities(token.title);
  }
  return node;
}

// ---------------------------------------------------------------- blocks

function renderBlocks(tokens: Token[]) {
  const fragment = document.createDocumentFragment();
  for (const token of tokens) {
    const node = blockNode(token);
    if (node) {
      fragment.append(node);
    }
  }
  return fragment;
}

function blockNode(input: Token): Node | string | null {
  const token = input as MarkedToken;
  switch (token.type) {
    case "heading":
      return el(`h${token.depth}`, [renderInline(token.tokens)]);
    case "paragraph":
      return el("p", [renderInline(token.tokens)]);
    // The content of an item in a tight list: inline, without a paragraph.
    case "text":
      return token.tokens ? renderInline(token.tokens) : decodeEntities(token.text);
    case "blockquote":
      return el("blockquote", [renderBlocks(token.tokens)]);
    case "list":
      return list(token);
    case "table":
      return table(token);
    case "code": {
      let text = token.text;
      // marked keeps one newline too many when a fenced block ends in a blank line.
      if (token.codeBlockStyle !== "indented" && text.endsWith("\n")) {
        text = text.slice(0, -1);
      }
      const code = el("code", [text]);
      // A trailing newline alone does not show an empty last line, nor make it editable.
      if (text === "" || text.endsWith("\n")) {
        code.append(el("br"));
      }
      const language = (token.lang ?? "").trim().split(/\s+/)[0];
      if (language) {
        code.dataset.language = language;
      }
      return el("pre", [code]);
    }
    case "hr":
      return el("hr");
    case "html":
      return el("p", [token.text.replace(/\n+$/, "")]);
    default:
      // "space" and link reference definitions ("def") render nothing.
      return null;
  }
}

function list(token: Tokens.List) {
  const node = el(token.ordered ? "ol" : "ul");
  if (token.ordered && token.start !== 1 && token.start !== "") {
    node.setAttribute("start", String(token.start));
  }
  for (const item of token.items) {
    const li = el("li", [renderBlocks(item.tokens)]);
    if (item.task) {
      li.prepend(checkbox(item.checked));
    }
    node.append(li);
  }
  return node;
}

export function checkbox(checked: boolean | undefined) {
  const input = el("input");
  input.type = "checkbox";
  input.contentEditable = "false";
  input.defaultChecked = Boolean(checked);
  return input;
}

const ALIGNMENTS = new Set(["left", "center", "right"]);

function tableCell(tag: "th" | "td", cell: Tokens.TableCell, align: string | null | undefined) {
  const node = el(tag, [renderInline(cell.tokens)]);
  // An attribute, not a style: the editor strips inline styles.
  if (align && ALIGNMENTS.has(align)) {
    node.dataset.align = align;
  }
  return node;
}

function table(token: Tokens.Table) {
  const head = el("tr", token.header.map((cell, i) => tableCell("th", cell, token.align[i])));
  const rows = token.rows.map((row) => el("tr", row.map((cell, i) => tableCell("td", cell, token.align[i]))));
  const node = el("table", [el("thead", [head])]);
  if (rows.length > 0) {
    node.append(el("tbody", rows));
  }
  return node;
}

/** Renders markdown source into a DocumentFragment. */
export function renderMarkdown(source: string) {
  return renderBlocks(Lexer.lex(source, OPTIONS));
}
