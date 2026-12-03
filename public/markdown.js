// A small renderer for a CommonMark subset. It builds DOM nodes and never
// parses HTML: raw HTML in the source is shown as text. See docs/security.md.

const ATX_HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const BLOCKQUOTE = /^ {0,3}> ?(.*)$/;
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const SETEXT_H1 = /^ {0,3}=+[ \t]*$/;
const SETEXT_H2 = /^ {0,3}-+[ \t]*$/;
const INDENTED_CODE = /^(?: {4}|\t)/;
const BLANK = /^[ \t]*$/;

const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const WHITESPACE = /\s/;
const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** Matches a sticky regex at `index` without slicing the source. */
function matchAt(regex, source, index) {
  regex.lastIndex = index;
  return regex.exec(source);
}

function el(tag, children = []) {
  const node = document.createElement(tag);
  for (const child of children) {
    node.append(child);
  }
  return node;
}

function expandTabs(line) {
  return line.replace(/^\t+/, (tabs) => "    ".repeat(tabs.length));
}

function startsBlock(line) {
  if (ATX_HEADING.test(line) || FENCE.test(line) || THEMATIC_BREAK.test(line) || BLOCKQUOTE.test(line)) {
    return true;
  }
  // A list item interrupts a paragraph only if it has content, and an ordered one only if it starts at 1.
  const item = LIST_ITEM.exec(line);
  return item !== null && item[4] !== undefined && item[4].trim() !== "" && (/^[-*+]$/.test(item[2]) || /^1[.)]$/.test(item[2]));
}

// ------------------------------------------------------------------ blocks

function parseFence(lines, start, match) {
  const indent = match[1].length;
  const marker = match[2];
  const info = match[3].trim();
  if (marker[0] === "`" && info.includes("`")) {
    return null;
  }
  const body = [];
  let i = start + 1;
  for (; i < lines.length; i++) {
    const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]);
    if (closing && closing[1][0] === marker[0] && closing[1].length >= marker.length) {
      i++;
      break;
    }
    body.push(lines[i].replace(new RegExp(`^ {0,${indent}}`), ""));
  }
  const code = el("code", [body.join("\n")]);
  const language = info.split(/\s+/)[0];
  if (language) {
    code.dataset.language = language;
  }
  return { node: el("pre", [code]), next: i };
}

function parseList(lines, start) {
  const first = LIST_ITEM.exec(lines[start]);
  const ordered = /\d/.test(first[2]);
  const delimiter = first[2].slice(-1);
  const list = el(ordered ? "ol" : "ul");
  if (ordered) {
    const startNumber = Number(first[2].slice(0, -1));
    if (startNumber !== 1) {
      list.start = startNumber;
    }
  }

  const items = [];
  let tight = true;
  let i = start;
  while (i < lines.length) {
    const match = LIST_ITEM.exec(lines[i]);
    if (!match || match[2].slice(-1) !== delimiter || /\d/.test(match[2]) !== ordered || THEMATIC_BREAK.test(lines[i])) {
      break;
    }
    const spacing = match[3] ?? " ";
    const padding = spacing.length > 4 || match[4] === undefined ? 1 : spacing.length;
    const contentIndent = match[1].length + match[2].length + padding;
    const body = [match[4] === undefined ? "" : " ".repeat(Math.max(0, spacing.length - padding)) + match[4]];
    i++;

    let previousBlank = false;
    while (i < lines.length) {
      const line = lines[i];
      if (BLANK.test(line)) {
        body.push("");
        previousBlank = true;
        i++;
        continue;
      }
      const indent = line.length - line.trimStart().length;
      if (indent >= contentIndent) {
        body.push(line.slice(contentIndent));
      } else if (!previousBlank && !startsBlock(line) && !LIST_ITEM.test(line)) {
        body.push(line.trimStart());
      } else {
        break;
      }
      previousBlank = false;
      i++;
    }

    // Trailing blank lines belong between items, which makes the list loose.
    let trailing = 0;
    while (body.length > 0 && body[body.length - 1] === "") {
      body.pop();
      trailing++;
    }
    if (body.slice(1).some((line) => line === "")) {
      tight = false;
    }
    items.push(body);

    if (trailing > 0) {
      const next = i < lines.length ? LIST_ITEM.exec(lines[i]) : null;
      if (next && next[2].slice(-1) === delimiter && /\d/.test(next[2]) === ordered) {
        tight = false;
      } else {
        break;
      }
    }
  }

  for (const body of items) {
    const item = el("li", [renderBlocks(body)]);
    if (tight) {
      for (const paragraph of [...item.children].filter((child) => child.tagName === "P")) {
        paragraph.replaceWith(...paragraph.childNodes);
      }
    }
    list.append(item);
  }
  return { node: list, next: i };
}

function renderBlocks(lines) {
  const fragment = document.createDocumentFragment();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (BLANK.test(line)) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const parsed = parseFence(lines, i, fence);
      if (parsed) {
        fragment.append(parsed.node);
        i = parsed.next;
        continue;
      }
    }

    const heading = ATX_HEADING.exec(line);
    if (heading) {
      const text = heading[2].replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim();
      fragment.append(el(`h${heading[1].length}`, [renderInline(text)]));
      i++;
      continue;
    }

    if (THEMATIC_BREAK.test(line)) {
      fragment.append(el("hr"));
      i++;
      continue;
    }

    if (BLOCKQUOTE.test(line)) {
      const body = [];
      while (i < lines.length && !BLANK.test(lines[i])) {
        const quoted = BLOCKQUOTE.exec(lines[i]);
        if (!quoted && startsBlock(lines[i])) {
          break;
        }
        body.push(quoted ? quoted[1] : lines[i]);
        i++;
      }
      fragment.append(el("blockquote", [renderBlocks(body)]));
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const parsed = parseList(lines, i);
      fragment.append(parsed.node);
      i = parsed.next;
      continue;
    }

    if (INDENTED_CODE.test(line)) {
      const body = [];
      while (i < lines.length && (INDENTED_CODE.test(lines[i]) || BLANK.test(lines[i]))) {
        body.push(lines[i].replace(/^(?: {1,4}|\t)/, ""));
        i++;
      }
      while (body.length > 0 && BLANK.test(body[body.length - 1])) {
        body.pop();
      }
      fragment.append(el("pre", [el("code", [body.join("\n")])]));
      continue;
    }

    const paragraph = [];
    let setext = 0;
    while (i < lines.length && !BLANK.test(lines[i])) {
      if (paragraph.length > 0 && SETEXT_H1.test(lines[i])) {
        setext = 1;
        i++;
        break;
      }
      if (paragraph.length > 0 && SETEXT_H2.test(lines[i])) {
        setext = 2;
        i++;
        break;
      }
      if (paragraph.length > 0 && startsBlock(lines[i])) {
        break;
      }
      paragraph.push(lines[i].trimStart());
      i++;
    }
    const content = renderInline(paragraph.join("\n").trimEnd());
    fragment.append(el(setext ? `h${setext}` : "p", [content]));
  }
  return fragment;
}

// ------------------------------------------------------------------ inline

function decodeEntity(source, start) {
  const match = matchAt(/&(?:#[xX]([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([a-zA-Z]+));/y, source, start);
  if (!match) {
    return null;
  }
  let value;
  if (match[3] !== undefined) {
    value = NAMED_ENTITIES[match[3]];
  } else {
    const codePoint = parseInt(match[1] ?? match[2], match[1] !== undefined ? 16 : 10);
    value = codePoint === 0 || codePoint > 0x10ffff ? "\ufffd" : String.fromCodePoint(codePoint);
  }
  return value === undefined ? null : { value, length: match[0].length };
}

function unescapeText(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && ESCAPABLE.test(text[i + 1] ?? "")) {
      out += text[++i];
    } else if (text[i] === "&") {
      const entity = decodeEntity(text, i);
      if (entity) {
        out += entity.value;
        i += entity.length - 1;
      } else {
        out += "&";
      }
    } else {
      out += text[i];
    }
  }
  return out;
}

/** Strips everything a browser ignores in a URL, so "java\tscript:" is seen as "javascript:". */
function normalizeUrl(url) {
  return url.replace(/[\u0000-\u0020\u007f]/g, "");
}

export function safeHref(url) {
  const normalized = normalizeUrl(url);
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(normalized);
  if (scheme && !["http", "https", "mailto"].includes(scheme[1].toLowerCase())) {
    return null;
  }
  return url.trim();
}

/** Only images served by Trama itself, by id: `/img/<id>`. */
export function safeImageSrc(url) {
  const normalized = normalizeUrl(url);
  return /^\/img\/[A-Za-z0-9_-]+$/.test(normalized) ? normalized : null;
}

function findClosingBracket(source, start) {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (char === "\\") {
      i++;
    } else if (char === "`") {
      const run = matchAt(/`+/y, source, i)[0];
      const end = source.indexOf(run, i + run.length);
      if (end !== -1) {
        i = end + run.length - 1;
      }
    } else if (char === "[") {
      depth++;
    } else if (char === "]") {
      if (depth === 0) {
        return i;
      }
      depth--;
    }
  }
  return -1;
}

/** Parses `(destination "title")` starting at `(`. Returns the destination and the index after `)`. */
function parseLinkTarget(source, start) {
  if (source[start] !== "(") {
    return null;
  }
  let i = start + 1;
  while (/[ \t\n]/.test(source[i] ?? "")) i++;

  let destination = "";
  if (source[i] === "<") {
    const end = source.indexOf(">", i);
    if (end === -1 || source.slice(i, end).includes("\n")) {
      return null;
    }
    destination = source.slice(i + 1, end);
    i = end + 1;
  } else {
    let depth = 0;
    const begin = i;
    for (; i < source.length; i++) {
      const char = source[i];
      if (char === "\\" && ESCAPABLE.test(source[i + 1] ?? "")) {
        i++;
      } else if (char === "(") {
        depth++;
      } else if (char === ")") {
        if (depth === 0) break;
        depth--;
      } else if (/[\s\u0000-\u001f]/.test(char)) {
        break;
      }
    }
    destination = source.slice(begin, i);
  }

  while (/[ \t\n]/.test(source[i] ?? "")) i++;
  let title = "";
  const quote = source[i];
  if (quote === '"' || quote === "'" || quote === "(") {
    const close = quote === "(" ? ")" : quote;
    let end = i + 1;
    while (end < source.length && source[end] !== close) {
      end += source[end] === "\\" ? 2 : 1;
    }
    if (end >= source.length) {
      return null;
    }
    title = source.slice(i + 1, end);
    i = end + 1;
    while (/[ \t\n]/.test(source[i] ?? "")) i++;
  }
  if (source[i] !== ")") {
    return null;
  }
  return { destination: unescapeText(destination), title: unescapeText(title), next: i + 1 };
}

function isFlanking(before, after) {
  const beforeSpace = before === "" || WHITESPACE.test(before);
  const afterSpace = after === "" || WHITESPACE.test(after);
  const beforePunct = PUNCTUATION.test(before);
  const afterPunct = PUNCTUATION.test(after);
  const left = !afterSpace && (!afterPunct || beforeSpace || beforePunct);
  const right = !beforeSpace && (!beforePunct || afterSpace || afterPunct);
  return { left, right, beforePunct, afterPunct };
}

/** Tokenizes inline source into text, nodes, and emphasis delimiters. */
function tokenize(source) {
  const tokens = [];
  let text = "";
  const flush = () => {
    if (text !== "") {
      tokens.push({ type: "text", value: text });
      text = "";
    }
  };

  let i = 0;
  while (i < source.length) {
    const char = source[i];

    if (char === "\\") {
      if (source[i + 1] === "\n") {
        flush();
        tokens.push({ type: "node", node: el("br") });
        i += 2;
        continue;
      }
      if (ESCAPABLE.test(source[i + 1] ?? "")) {
        text += source[i + 1];
        i += 2;
        continue;
      }
    }

    if (char === "&") {
      const entity = decodeEntity(source, i);
      if (entity) {
        text += entity.value;
        i += entity.length;
        continue;
      }
    }

    if (char === "`") {
      const run = matchAt(/`+/y, source, i)[0];
      let end = source.indexOf(run, i + run.length);
      while (end !== -1 && source[end + run.length] === "`") {
        const longer = matchAt(/`+/y, source, end)[0];
        end = source.indexOf(run, end + longer.length);
      }
      if (end === -1) {
        text += run;
        i += run.length;
        continue;
      }
      let code = source.slice(i + run.length, end).replace(/\n/g, " ");
      if (code.length > 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim() !== "") {
        code = code.slice(1, -1);
      }
      flush();
      tokens.push({ type: "node", node: el("code", [code]) });
      i = end + run.length;
      continue;
    }

    if (char === "[" || (char === "!" && source[i + 1] === "[")) {
      const image = char === "!";
      const open = image ? i + 1 : i;
      const close = findClosingBracket(source, open + 1);
      const target = close === -1 ? null : parseLinkTarget(source, close + 1);
      if (target) {
        const label = source.slice(open + 1, close);
        flush();
        tokens.push({ type: "node", node: image ? buildImage(label, target) : buildLink(label, target) });
        i = target.next;
        continue;
      }
    }

    if (char === "<") {
      const autolink = matchAt(/<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/y, source, i);
      const email = matchAt(/<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)>/y, source, i);
      const match = autolink ?? email;
      if (match) {
        const href = safeHref(email && !autolink ? `mailto:${match[1]}` : match[1]);
        flush();
        tokens.push({ type: "node", node: href ? buildAnchor(href, "", [match[1]]) : document.createTextNode(match[0]) });
        i += match[0].length;
        continue;
      }
    }

    if (char === "\n") {
      const hardBreak = / {2,}$/.test(text);
      text = text.replace(/ +$/, "");
      if (hardBreak) {
        flush();
        tokens.push({ type: "node", node: el("br") });
      } else {
        text += "\n";
      }
      i++;
      while (source[i] === " ") i++;
      continue;
    }

    if (char === "*" || char === "_") {
      const run = matchAt(char === "*" ? /\*+/y : /_+/y, source, i)[0];
      const before = i > 0 ? source[i - 1] : "";
      const after = source[i + run.length] ?? "";
      const flank = isFlanking(before, after);
      const canOpen = char === "*" ? flank.left : flank.left && (!flank.right || flank.beforePunct);
      const canClose = char === "*" ? flank.right : flank.right && (!flank.left || flank.afterPunct);
      flush();
      tokens.push({ type: "delim", char, count: run.length, original: run.length, canOpen, canClose });
      i += run.length;
      continue;
    }

    text += char;
    i++;
  }
  flush();
  return tokens;
}

function tokenToNode(token) {
  if (token.type === "text") return document.createTextNode(token.value);
  if (token.type === "delim") return document.createTextNode(token.char.repeat(token.count));
  return token.node;
}

/** CommonMark's "process emphasis" over a flat token list. */
function processEmphasis(tokens) {
  let c = 0;
  while (c < tokens.length) {
    const closer = tokens[c];
    if (closer.type !== "delim" || !closer.canClose) {
      c++;
      continue;
    }
    let o = c - 1;
    for (; o >= 0; o--) {
      const opener = tokens[o];
      if (opener.type !== "delim" || opener.char !== closer.char || !opener.canOpen) continue;
      // The "rule of 3" from the CommonMark spec.
      const forbidden =
        (opener.canClose || closer.canOpen) &&
        (opener.original + closer.original) % 3 === 0 &&
        !(opener.original % 3 === 0 && closer.original % 3 === 0);
      if (!forbidden) break;
    }
    if (o < 0) {
      c++;
      continue;
    }

    const opener = tokens[o];
    const use = opener.count >= 2 && closer.count >= 2 ? 2 : 1;
    const wrapper = el(use === 2 ? "strong" : "em", tokens.slice(o + 1, c).map(tokenToNode));
    tokens.splice(o + 1, c - o - 1, { type: "node", node: wrapper });
    c = o + 2;
    opener.count -= use;
    closer.count -= use;
    if (opener.count === 0) {
      tokens.splice(o, 1);
      c--;
    }
    if (closer.count === 0) {
      tokens.splice(c, 1);
    }
  }
  return tokens;
}

function renderInline(source) {
  const fragment = document.createDocumentFragment();
  for (const token of processEmphasis(tokenize(source))) {
    fragment.append(tokenToNode(token));
  }
  return fragment;
}

function buildAnchor(href, title, children) {
  const anchor = el("a", children);
  anchor.href = href;
  if (title) {
    anchor.title = title;
  }
  if (/^https?:/i.test(normalizeUrl(href))) {
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
  }
  return anchor;
}

function buildLink(label, target) {
  const content = renderInline(label);
  const href = safeHref(target.destination);
  return href === null ? el("span", [content]) : buildAnchor(href, target.title, [content]);
}

function buildImage(label, target) {
  const alt = unescapeText(label);
  const src = safeImageSrc(target.destination);
  if (src === null) {
    return document.createTextNode(alt);
  }
  const image = el("img");
  image.src = src;
  image.alt = alt;
  image.loading = "lazy";
  if (target.title) {
    image.title = target.title;
  }
  return image;
}

/** Renders markdown source into a DocumentFragment. */
export function renderMarkdown(source) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n").map(expandTabs);
  return renderBlocks(lines);
}
