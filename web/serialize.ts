// Serializes the editor's DOM back to markdown in a canonical style:
// ATX headings, `-` bullets, `**strong**`, `_em_`, `~~del~~`, fenced code
// with ```, GFM tables with pipes on both ends, and `- [ ]` task items.
// It is the inverse of markdown.ts: rendering the output must give back the
// same document. Elements the renderer never produces (b, i, div, span…) are
// mapped to their closest equivalent or unwrapped.

const BLOCK_TAGS = new Set([
  "P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "BLOCKQUOTE", "PRE", "HR",
  "SECTION", "ARTICLE", "HEADER", "FOOTER", "MAIN", "ASIDE", "NAV", "FIGURE", "TABLE",
]);
const WORD = /[\p{L}\p{N}]/u;
const ZERO_WIDTH = /\u200b/g;

type InlineKind = "text" | "strong" | "em" | "del" | "code" | "link" | "image" | "break" | "wrapper";

interface Group {
  kind: InlineKind;
  nodes: Node[];
}

function isBlock(node: Node): node is HTMLElement {
  return node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((node as Element).tagName);
}

function inlineKind(node: Node): InlineKind | null {
  if (node.nodeType === Node.TEXT_NODE) return "text";
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  switch ((node as Element).tagName) {
    case "STRONG":
    case "B":
      return "strong";
    case "EM":
    case "I":
      return "em";
    case "DEL":
    case "S":
    case "STRIKE":
      return "del";
    case "CODE":
      return "code";
    case "A":
      return "link";
    case "IMG":
      return "image";
    case "BR":
      return "break";
    default:
      return "wrapper";
  }
}

// ---------------------------------------------------------------- inline

function cleanText(text: string) {
  return text.replace(ZERO_WIDTH, "").replace(/\u00a0/g, " ");
}

function escapeText(text: string, before: string, after: string, inLabel: boolean) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    const prev = i > 0 ? text.charAt(i - 1) : before;
    const next = i + 1 < text.length ? text.charAt(i + 1) : after;
    if (char === "\\" || char === "*" || char === "`" || char === "~") {
      out += "\\" + char;
    } else if (char === "[" || char === "]") {
      // Brackets only matter as `[label](url)`, so `- [ ] task` stays readable.
      out += inLabel || (char === "]" && next === "(") ? "\\" + char : char;
    } else if (char === "_") {
      // Intraword underscores never form emphasis, so `snake_case` stays readable.
      out += WORD.test(prev) && WORD.test(next) ? "_" : "\\_";
    } else if (char === "<" && /[A-Za-z0-9]/.test(next)) {
      out += "\\<";
    } else if (char === "&" && /^&(?:#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]+);/.test(text.slice(i))) {
      out += "\\&";
    } else {
      out += char;
    }
  }
  return out;
}

function inlineCode(text: string) {
  const code = cleanText(text).replace(/\n/g, " ");
  if (code === "") return "";
  let longest = 0;
  for (const run of code.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  const fence = "`".repeat(longest + 1);
  const pad = code.trim() !== "" && (code.startsWith("`") || code.endsWith("`") || (code.startsWith(" ") && code.endsWith(" ")));
  return pad ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`;
}

function escapeDestination(url: string) {
  if (/[ \t]/.test(url) && !/[<>\n\\]/.test(url)) {
    return `<${url}>`;
  }
  return url
    .replace(/[\\()]/g, (char) => "\\" + char)
    .replace(/[\s<>]/g, (char) => encodeURIComponent(char));
}

function escapeTitle(title: string) {
  return title.replace(/[\\"]/g, (char) => "\\" + char);
}

function escapeLabel(text: string) {
  return text.replace(/[\\[\]]/g, (char) => "\\" + char);
}

function firstChar(node: Node | undefined) {
  return cleanText(node?.textContent ?? "").charAt(0);
}

/** Merges adjacent siblings of the same mark, so `<b>a</b><b>b</b>` becomes `**ab**`. */
function coalesce(nodes: Node[]) {
  const groups: Group[] = [];
  for (const node of nodes) {
    const kind = inlineKind(node);
    if (kind === null) continue;
    if (kind === "text" && cleanText((node as Text).data) === "" && (node as Text).data !== "") {
      continue;
    }
    const last = groups[groups.length - 1];
    if (last && (kind === "text" || kind === "strong" || kind === "em" || kind === "del" || kind === "code") && last.kind === kind) {
      last.nodes.push(node);
    } else {
      groups.push({ kind, nodes: [node] });
    }
  }
  return groups;
}

function childrenOf(group: Group) {
  return group.nodes.flatMap((node) => [...node.childNodes]);
}

/** Wraps `inner` in a delimiter, moving edge whitespace outside so it still parses as emphasis. */
function wrap(inner: string, delimiter: string) {
  // Always matches.
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner) as RegExpExecArray;
  if (match[2] === "") return inner;
  return `${match[1]}${delimiter}${match[2]}${delimiter}${match[3]}`;
}

function serializeInline(nodes: Node[], out = { text: "" }, after = "", inLabel = false): { text: string } {
  const groups = coalesce(nodes);
  for (const [g, group] of groups.entries()) {
    const before = out.text.slice(-1);
    const next = g + 1 < groups.length ? firstChar(groups[g + 1]?.nodes[0]) : after;
    switch (group.kind) {
      case "text":
        out.text += escapeText(cleanText(group.nodes.map((node) => (node as Text).data).join("")), before, next, inLabel);
        break;
      case "strong": {
        const inner = serializeInline(childrenOf(group), { text: "" }, next, inLabel).text;
        out.text += wrap(inner, "**");
        break;
      }
      case "del": {
        const inner = serializeInline(childrenOf(group), { text: "" }, next, inLabel).text;
        out.text += wrap(inner, "~~");
        break;
      }
      case "em": {
        const inner = serializeInline(childrenOf(group), { text: "" }, next, inLabel).text;
        // `_` cannot open or close inside a word, `*` can.
        const delimiter = WORD.test(before) || WORD.test(next) ? "*" : "_";
        out.text += wrap(inner, delimiter);
        break;
      }
      case "code":
        out.text += inlineCode(group.nodes.map((node) => node.textContent).join(""));
        break;
      case "link": {
        const link = group.nodes[0] as Element;
        const href = link.getAttribute("href");
        if (!href) {
          serializeInline([...link.childNodes], out, next, inLabel);
          break;
        }
        const label = serializeInline([...link.childNodes], { text: "" }, "", true).text;
        const title = link.getAttribute("title");
        const text = cleanText(link.textContent);
        if (!title && /^(?:https?:\/\/|mailto:)[^\s<>]+$/i.test(href) && (text === href || `mailto:${text}` === href) && link.children.length === 0) {
          out.text += `<${text}>`;
          break;
        }
        out.text += `[${label}](${escapeDestination(href)}${title ? ` "${escapeTitle(title)}"` : ""})`;
        break;
      }
      case "image": {
        const image = group.nodes[0] as Element;
        const src = image.getAttribute("src");
        if (!src) break;
        const title = image.getAttribute("title");
        const alt = escapeLabel(image.getAttribute("alt") ?? "");
        out.text += `![${alt}](${escapeDestination(src)}${title ? ` "${escapeTitle(title)}"` : ""})`;
        break;
      }
      case "break":
        out.text += "\\\n";
        break;
      default:
        serializeInline([...(group.nodes[0]?.childNodes ?? [])], out, next, inLabel);
    }
  }
  return out;
}

/** A GFM table delimiter row, like `--- | :-:` or `|---|`: it would turn the line before it into a table. */
const DELIMITER_ROW = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** Escapes what would start a block at the beginning of a line. */
function escapeLineStart(line: string) {
  if (/^(?:#{1,6}(?:[ \t]|$)|[-+](?:[ \t]|$)|-+[ \t]*$|=+[ \t]*$|~{3,}|>)/.test(line) || DELIMITER_ROW.test(line)) {
    return "\\" + line;
  }
  return line.replace(/^(\d{1,9})([.)])/, "$1\\$2");
}

/** True if `line` ends in a hard break: an odd number of trailing backslashes. */
function endsWithBreak(line: string) {
  return /(?:^|[^\\])(?:\\\\)*\\$/.test(line);
}

/** Inline content as paragraph lines: soft breaks kept, edges trimmed, block starts escaped. */
function inlineText(nodes: Node[]) {
  const lines = serializeInline(nodes)
    .text.split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map(escapeLineStart);
  // A hard break at the very end has nothing to break before.
  const last = lines.length - 1;
  const tail = lines[last];
  if (tail !== undefined && endsWithBreak(tail)) {
    lines[last] = tail.slice(0, -1).trimEnd();
    if (lines[last] === "") lines.pop();
  }
  return lines.join("\n");
}

/** Inline content on a single line: line breaks become spaces. */
function oneLine(nodes: Node[]) {
  return inlineText(nodes)
    .split("\n")
    .map((line) => (endsWithBreak(line) ? line.slice(0, -1).trimEnd() : line))
    .join(" ");
}

function headingText(nodes: Node[]) {
  const text = oneLine(nodes);
  // A closing sequence of `#` would be stripped by the parser.
  return text.endsWith("#") ? text.slice(0, -1) + "\\#" : text;
}

// ---------------------------------------------------------------- blocks

function codeText(node: Node): string {
  let text = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += (child as Text).data;
    } else if (child.nodeName === "BR") {
      text += "\n";
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const inner = codeText(child);
      text += isBlock(child) && !inner.endsWith("\n") ? inner + "\n" : inner;
    }
  }
  return text;
}

/** The plain text of a code block, as written between its fences. */
export function codeBlockText(pre: Node) {
  let last: Node = pre;
  while (last.lastChild) last = last.lastChild;
  // A trailing <br> is the browser's placeholder that makes an empty last line editable.
  return codeText(pre).replace(ZERO_WIDTH, "").replace(last.nodeName === "BR" ? /\n$/ : /$^/, "");
}

function codeBlock(pre: HTMLElement) {
  const code = pre.querySelector("code");
  const text = codeBlockText(pre);
  const language = code?.dataset.language ?? "";
  const longest = Math.max(0, ...(text.match(/^ {0,3}(`{3,}|~{3,})/gm) ?? []).map((run) => run.trim().length));
  const marker = language.includes("`") ? "~" : "`";
  const fence = marker.repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${text === "" ? "" : text + "\n"}${fence}`;
}

function indent(text: string, first: string, rest: string) {
  return text
    .split("\n")
    .map((line, index) => (line === "" ? "" : (index === 0 ? first : rest) + line))
    .join("\n");
}

function isCheckbox(node: Node | undefined): node is HTMLInputElement {
  return node?.nodeName === "INPUT" && (node as HTMLInputElement).type === "checkbox";
}

function listBlock(list: HTMLElement, marker: string): string {
  const ordered = list.tagName === "OL";
  const start = Number(list.getAttribute("start") ?? 1);
  let number = Number.isInteger(start) && start >= 0 ? start : 1;
  const items: Node[][] = [];
  for (const child of list.childNodes) {
    if (child.nodeName === "LI") {
      items.push([...child.childNodes]);
    } else if (child.nodeName === "UL" || child.nodeName === "OL") {
      // Some browsers nest a list directly in a list; it belongs to the item before it.
      if (items.length === 0) items.push([]);
      items[items.length - 1]?.push(child);
    } else if (child.nodeType === Node.TEXT_NODE ? cleanText((child as Text).data).trim() !== "" : child.nodeType === Node.ELEMENT_NODE) {
      items.push([child]);
    }
  }
  const loose = items.some((nodes) => nodes.some((node) => node.nodeName === "P"));

  const out: string[] = [];
  for (const nodes of items) {
    const prefix = ordered ? `${number++}${marker} ` : `${marker} `;
    const first = nodes.findIndex((node) => node.nodeType !== Node.TEXT_NODE || cleanText((node as Text).data).trim() !== "");
    const task = isCheckbox(nodes[first]) ? (nodes.splice(first, 1)[0] as HTMLInputElement) : null;
    let body = blocksOf(nodes).join(loose ? "\n\n" : "\n");
    if (task) {
      body = `[${task.checked ? "x" : " "}]${body === "" ? "" : " " + body}`;
    } else if (/^\[[ xX]\](?:[ \t]|$)/.test(body)) {
      // Text that starts like a checkbox would turn the item into a task.
      body = "\\" + body;
    }
    out.push(body === "" ? prefix.trimEnd() : indent(body, prefix, " ".repeat(prefix.length)));
  }
  return out.join(loose ? "\n\n" : "\n");
}

function tableCell(cell: Element | undefined) {
  // Pipes split cells, even inside code spans, where GFM unescapes `\|` too.
  return cell ? oneLine([...cell.childNodes]).replace(/\|/g, "\\|") : "";
}

const DELIMITERS: Record<string, string> = { left: ":--", center: ":-:", right: "--:" };

function tableBlock(table: HTMLElement) {
  const rows = [...table.querySelectorAll("tr")]
    .filter((row) => row.closest("table") === table)
    .map((row) => [...row.children].filter((cell): cell is HTMLElement => cell.nodeName === "TH" || cell.nodeName === "TD"))
    .filter((cells) => cells.length > 0);
  if (rows.length === 0) return "";
  const [head = [], ...body] = rows;
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const fit = (cells: Element[]) => Array.from({ length: head.length }, (_, i) => tableCell(cells[i]));
  return [
    line(fit(head)),
    line(head.map((cell) => DELIMITERS[cell.dataset.align ?? ""] ?? "---")),
    ...body.map((cells) => line(fit(cells))),
  ].join("\n");
}

function blockOf(node: HTMLElement, alternate: boolean): string {
  switch (node.tagName) {
    case "H1":
    case "H2":
    case "H3":
    case "H4":
    case "H5":
    case "H6": {
      const text = headingText([...node.childNodes]);
      return text === "" ? "" : `${"#".repeat(Number(node.tagName[1]))} ${text}`;
    }
    case "HR":
      return "---";
    case "PRE":
      return codeBlock(node);
    case "BLOCKQUOTE": {
      const body = blocksOf([...node.childNodes]).join("\n\n");
      return body === "" ? "" : body.split("\n").map((line) => (line === "" ? ">" : `> ${line}`)).join("\n");
    }
    case "UL":
    case "OL":
      return listBlock(node, node.tagName === "UL" ? (alternate ? "*" : "-") : alternate ? ")" : ".");
    case "P":
      return inlineText([...node.childNodes]);
    case "TABLE":
      return tableBlock(node);
    default:
      return blocksOf([...node.childNodes]).join("\n\n");
  }
}

/** Serializes a mix of inline runs (as paragraphs) and block elements into block strings. */
function blocksOf(nodes: Node[]): string[] {
  const blocks: string[] = [];
  let run: Node[] = [];
  // Two lists of the same type in a row would merge into one unless their markers differ.
  let previousList: string | null = null;
  let alternate = false;
  const flush = () => {
    if (run.length > 0) {
      const text = inlineText(run);
      if (text !== "") {
        blocks.push(text);
        previousList = null;
      }
      run = [];
    }
  };
  for (const node of nodes) {
    if (!isBlock(node)) {
      run.push(node);
      continue;
    }
    flush();
    const isList = node.tagName === "UL" || node.tagName === "OL";
    alternate = isList && previousList === node.tagName ? !alternate : false;
    const text = blockOf(node, alternate);
    if (text !== "") {
      blocks.push(text);
      previousList = isList ? node.tagName : null;
    }
  }
  flush();
  return blocks;
}

/** Serializes the children of `root` into markdown. */
export function serializeMarkdown(root: Node) {
  const blocks = blocksOf([...root.childNodes]);
  return blocks.length === 0 ? "" : blocks.join("\n\n") + "\n";
}
