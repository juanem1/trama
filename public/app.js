// web/dom.ts
function byId(id, type = HTMLElement) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`Missing element #${id}`);
  }
  return element;
}
function find(parent, selector, type = HTMLElement) {
  const element = parent.querySelector(selector);
  if (!(element instanceof type)) {
    throw new Error(`Missing element ${selector}`);
  }
  return element;
}
function closest(target, selector) {
  return target instanceof Element ? target.closest(selector) : null;
}

// web/dialogs.ts
var dialog = byId("file-dialog", HTMLDialogElement);
var form = find(dialog, "form", HTMLFormElement);
var title = byId("file-dialog-title");
var message = byId("file-dialog-message");
var input = byId("file-dialog-input", HTMLInputElement);
var error = byId("file-dialog-error");
var confirmButton = byId("file-dialog-confirm", HTMLButtonElement);
var cancelButton = byId("file-dialog-cancel", HTMLButtonElement);
var pending = null;
function openDialog({ heading, text = "", value, selection, confirmLabel, danger = false, cancel = true, onSubmit }) {
  if (dialog.open) {
    dialog.close();
  }
  title.textContent = heading;
  message.textContent = text;
  message.hidden = text === "";
  input.hidden = value === undefined;
  input.value = value ?? "";
  error.hidden = true;
  error.textContent = "";
  confirmButton.textContent = confirmLabel;
  confirmButton.classList.toggle("danger", danger);
  confirmButton.disabled = false;
  cancelButton.hidden = !cancel;
  dialog.showModal();
  if (value !== undefined) {
    input.focus();
    const [start, end] = selection ?? [input.value.length, input.value.length];
    input.setSelectionRange(start, end);
  } else if (danger) {
    cancelButton.focus();
  } else {
    confirmButton.focus();
  }
  return new Promise((resolve) => {
    pending = { onSubmit, resolve };
  });
}
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!pending || confirmButton.disabled) {
    return;
  }
  const session = pending;
  confirmButton.disabled = true;
  error.hidden = true;
  try {
    const problem = await session.onSubmit(input.value);
    if (session !== pending) {
      return;
    }
    if (problem) {
      error.textContent = problem;
      error.hidden = false;
      if (!input.hidden) {
        input.focus();
      }
      return;
    }
    pending = null;
    dialog.close();
    session.resolve(true);
  } finally {
    confirmButton.disabled = false;
  }
});
cancelButton.addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  if (pending) {
    const session = pending;
    pending = null;
    session.resolve(false);
  }
});
function isDialogOpen() {
  return document.querySelector("dialog[open]") !== null;
}
var menu = null;
function closeMenu(restoreFocus = false) {
  if (!menu) {
    return;
  }
  const { node, anchor } = menu;
  menu = null;
  node.remove();
  anchor.removeAttribute("aria-expanded");
  if (restoreFocus) {
    anchor.focus();
  }
}
function toggleMenu(anchor, label, items) {
  if (menu?.anchor === anchor) {
    closeMenu(true);
    return;
  }
  closeMenu();
  const node = document.createElement("div");
  node.className = "menu";
  node.setAttribute("role", "menu");
  node.setAttribute("aria-label", label);
  const buttons = items.map((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = item.danger ? "menu-item danger" : "menu-item";
    button.tabIndex = -1;
    button.setAttribute("role", "menuitem");
    button.textContent = item.label;
    button.addEventListener("click", () => {
      closeMenu(true);
      item.run();
    });
    return button;
  });
  node.append(...buttons);
  document.body.append(node);
  const rect = anchor.getBoundingClientRect();
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const left = Math.max(8, Math.min(rect.right - width, document.documentElement.clientWidth - width - 8));
  const top = rect.bottom + 4 + height > window.innerHeight - 8 ? Math.max(8, rect.top - 4 - height) : rect.bottom + 4;
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
  anchor.setAttribute("aria-expanded", "true");
  menu = { node, anchor };
  node.addEventListener("keydown", (event) => {
    const index = buttons.indexOf(document.activeElement);
    let next;
    if (event.key === "ArrowDown")
      next = buttons[(index + 1) % buttons.length];
    else if (event.key === "ArrowUp")
      next = buttons[(index - 1 + buttons.length) % buttons.length];
    else if (event.key === "Home")
      next = buttons[0];
    else if (event.key === "End")
      next = buttons[buttons.length - 1];
    else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    } else {
      return;
    }
    event.preventDefault();
    next?.focus();
  });
  node.addEventListener("focusout", (event) => {
    const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (menu?.node === node && !node.contains(to) && to !== anchor) {
      closeMenu();
    }
  });
  buttons[0]?.focus();
}
window.addEventListener("resize", () => closeMenu());

// node_modules/marked/lib/marked.esm.js
function G() {
  return { async: false, breaks: false, extensions: null, gfm: true, hooks: null, pedantic: false, renderer: null, silent: false, tokenizer: null, walkTokens: null };
}
var $ = G();
function ge(l) {
  $ = l;
}
var N = { exec: () => null };
function j(l) {
  let e = [];
  return (t) => {
    let n = Math.max(0, Math.min(3, t - 1)), r = e[n];
    return r || (r = l(n), e[n] = r), r;
  };
}
function h(l, e = "") {
  let t = typeof l == "string" ? l : l.source, n = { replace: (r, s) => {
    let o = typeof s == "string" ? s : s.source;
    return o = o.replace(b.caret, "$1"), t = t.replace(r, o), n;
  }, getRegex: () => new RegExp(t, e) };
  return n;
}
var ze = ((l = "") => {
  try {
    return !!new RegExp("(?<=1)(?<!1)" + l);
  } catch {
    return false;
  }
})();
var Me = "^ *([^\\n ].*)\\n {0,3}((?:\\| *)?:?-+:? *(?:\\| *:?-+:? *)*(?:\\| *)?)";
var b = { codeRemoveIndent: /^(?: {0,3}\t| {1,4})/gm, listInterruptsParagraph: /^ {0,3}(?:[*+-]|0{0,8}1[.)])[ \t]+[^ \t\n]/, outputLinkReplace: /\\([\[\]])/g, indentCodeCompensation: /^( {1,3})(?:`{3}|~{3})/, beginningSpace: /^[ \t]{1,3}/, endingHash: /#$/, startingSpaceChar: /^ /, endingSpaceChar: / $/, endingSpaceTabChar: /[ \t]$/, nonSpaceChar: /[^ ]/, newLineCharGlobal: /\n/g, tabCharGlobal: /\t/g, leadingSpaceTab: /^[ \t]+/, multipleSpaceGlobal: /\s+/g, multipleSpaceTabGlobal: /[ \t\r\n]+/g, blankLine: /^[ \t]*$/, doubleBlankLine: /\n[ \t]*\n[ \t]*$/, textIndentedContinuation: /^(?:\n(?: {4}| {0,3}\t)[ \t]*[^ \t\n][^\n]*)+/, blockquoteStart: /^ {0,3}>/, blockquoteSetextReplace: /\n {0,3}((?:=+|-+)[ \t]*)(?=\n|$)/g, blockquoteSetextReplace2: /^ {0,3}>[ \t]?/gm, blockquoteMarkerWhitespace: /^( {0,3}>)(\t[ \t]*)/gm, blockquoteFenceOpen: /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/, blockquoteFenceClose: /^ {0,3}(`{3,}|~{3,})[ \t]*$/, blockquoteListItemStart: /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|$)/, nestedBlockMarker: /^ {0,3}(?:(?:[*+-]|\d{1,9}[.)])(?: |$)|> ?)/, listReplaceNesting: /^ {1,4}(?=( {4})*[^ ])/g, listIsTask: /^\[[ xX]\][ \t]+\S/, listReplaceTask: /^\[[ xX]\][ \t]+/, listTaskCheckbox: /\[[ xX]\]/, anyLine: /\n.*\n/, hrefBrackets: /^<(.*)>$/, tableHeader: new RegExp(Me + "(?:\\n|$)"), tableDelimiter: /[:|]/, tableAlignChars: /^\||\| *$/g, tableRowBlankLine: /\n[ \t]*$/, tableAlignRight: /^ *-+: *$/, tableAlignCenter: /^ *:-+: *$/, tableAlignLeft: /^ *:-+ *$/, startATag: /^<a /i, endATag: /^<\/a>/i, startPreScriptTag: /^<(pre|code|kbd|script)(\s|>)/i, endPreScriptTag: /^<\/(pre|code|kbd|script)(\s|>)/i, startAngleBracket: /^</, endAngleBracket: />$/, pedanticHrefTitle: /^([^'"]*[^\s])\s+(['"])(.*)\2/, unicodeAlphaNumeric: /[\p{L}\p{N}]/u, numericCharacterReference: /&#(?:(\d{1,7})|[Xx]([A-Fa-f0-9]{1,6}));/, numericCharacterReferenceOrAmpersand: /&#(?:(\d{1,7})|[Xx]([A-Fa-f0-9]{1,6}));|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g, escapeTest: /[&<>"']/, escapeReplace: /[&<>"']/g, escapeTestNoEncode: /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/, escapeReplaceNoEncode: /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g, caret: /(^|[^\[])\^/g, percentDecode: /%25/g, findPipe: /\|/g, splitPipe: / \|/, slashPipe: /\\\|/g, carriageReturn: /\r\n|\r/g, spaceLine: /^ +$/gm, notSpaceStart: /^\S*/, endingNewline: /\n$/, listItemRegex: (l) => new RegExp(`^( {0,3}${l})((?:[	 ][^\\n]*)?(?:\\n|$))`), nextBulletRegex: j((l) => new RegExp(`^ {0,${l}}(?:[*+-]|\\d{1,9}[.)])((?:[ 	][^\\n]*)?(?:\\n|$))`)), hrRegex: j((l) => new RegExp(`^ {0,${l}}((?:-[ 	]*){3,}|(?:_[ 	]*){3,}|(?:\\*[ 	]*){3,})(?:\\n+|$)`)), fencesBeginRegex: j((l) => new RegExp(`^ {0,${l}}(?:\`{3,}(?=[^\`\\n]*(?:\\n|$))|~~~)`)), headingBeginRegex: j((l) => new RegExp(`^ {0,${l}}#{1,6}(?:\\s|$)`)), pedanticHeadingBeginRegex: j((l) => new RegExp(`^ {0,${l}}#`)), htmlBeginRegex: j((l) => new RegExp(`^ {0,${l}}(?:</?(?:${me})(?:[ \\t]+|$|/?>)|<(?:(?:script|pre|style|textarea)(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)`, "i")), blockquoteBeginRegex: j((l) => new RegExp(`^ {0,${l}}>`)), nestedContainerMarkers: /^(?: {0,3}(?:(?:[*+-]|\d{1,9}[.)])[ \t]+|>[ \t]?))+/ };
var Ye = /^(?:[ \t]*(?:\n|$))+/;
var et = /^((?: {4}| {0,3}\t)[^\n]+(?:\n(?:[ \t]*(?:\n|$))*)?)+/;
var tt = /^ {0,3}(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})([^\n]*)(?:\n|$)(?:|([\s\S]*?)(?:\n|$))(?: {0,3}(?:(?=`)\1`*|(?=~)\1~*)[ \t]*(?=\n|$)|$)/;
var ee = /^ {0,3}((?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/;
var nt = /^ {0,3}(#{1,6})(?=\s|$)(.*)(?:\n+|$)/;
var fe = / {0,3}(?:[*+-]|\d{1,9}[.)])/;
var me = "address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul";
var te = h(" {0,3}(?:</?(?:tag)(?:[ \\t]+|\\n|/?>)|<(?:(?:script|pre|style|textarea)(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)").replace("tag", me).getRegex();
var Be = /^(?!bull |blockCode|fences|blockquote|heading|html|table)((?:.|\n(?![ \t]*\n|bull |fences|blockquote|heading|hr|html|table))+?)\n {0,3}(=+|-+)[ \t]*(?:\n+|$)/;
var De = h(Be).replace(/bull/g, fe).replace(/blockCode/g, /(?: {4}| {0,3}\t)/).replace(/fences/g, / {0,3}(?:`{3,}(?=[^`\n]*(?:\n|$))|~{3,})/).replace(/blockquote/g, / {0,3}>/).replace(/heading/g, / {0,3}#{1,6}(?:\s|$)/).replace(/hr/g, / {0,3}(?:(?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/).replace(/\|table/g, "").replace(/html/g, te).getRegex();
var rt = h(Be).replace(/bull/g, fe).replace(/blockCode/g, /(?: {4}| {0,3}\t)/).replace(/fences/g, / {0,3}(?:`{3,}(?=[^`\n]*(?:\n|$))|~{3,})/).replace(/blockquote/g, / {0,3}>/).replace(/heading/g, / {0,3}#{1,6}(?:\s|$)/).replace(/hr/g, / {0,3}(?:(?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/).replace(/table/g, / {0,3}\|?(?:[:\- ]*\|)+[\:\- ]*\n/).replace(/html/g, te).getRegex();
var xe = /^([^\n]+(?:\n(?!hr|heading|lheading|blockquote|fences|list|html|table|[ \t]+\n)[^\n]+)*)/;
var st = /^[^\n]+/;
var be = /(?!\s*\])(?:\\[\s\S]|[^\[\]\\\n]|\n(?![ \t]*\n))+/;
var it = h(/^ {0,3}\[(label)\]: *(?:\n[ \t]*)?([^<\s][^\s]*|<(?:\\.|[^\n<>\\])*>)(?:(?: +(?:\n[ \t]*)?| *\n[ \t]*)(title))? *(?:\n+|$)/).replace("label", be).replace("title", /(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\\n]|\n(?!\n))*'|\((?:\\[\s\S]|[^()\\])*\))/).getRegex();
var ot = h(/^(bull)([ \t][^\n]*?)?(?:\n|$)/).replace(/bull/g, fe).getRegex();
var Re = /<!--(?:-?>|[\s\S]*?(?:-->|$))/;
var at = h("^ {0,3}(?:<(script|pre|style|textarea)[\\s>][\\s\\S]*?(?:</\\1>[^\\n]*\\n*|$)|comment[^\\n]*(\\n+|$)|<\\?[\\s\\S]*?(?:\\?>[^\\n]*\\n*|$)|<![A-Z][\\s\\S]*?(?:>[^\\n]*\\n*|$)|<!\\[CDATA\\[[\\s\\S]*?(?:\\]\\]>[^\\n]*\\n*|$)|</?(tag)(?:[ \\t]+|\\n|/?>|$)[\\s\\S]*?(?:(?:\\n[ \t]*)+\\n|$)|<(?!(?:script|pre|style|textarea)(?![a-z0-9-]))([a-z][a-z0-9-]*)(?:attribute)*?[ \\t]*/?>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ \t]*)+\\n|$)|</[a-z][a-z0-9-]*\\s*>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ \t]*)+\\n|$))", "i").replace("comment", Re).replace("tag", me).replace("attribute", /[ \t]+[a-zA-Z:_][\w.:-]*(?:[ \t]*=[ \t]*"[^"\n]*"|[ \t]*=[ \t]*'[^'\n]*'|[ \t]*=[ \t]*[^\s"'=<>`]+)?/).getRegex();
var qe = (l) => h(xe).replace("hr", ee).replace("heading", " {0,3}#{1,6}(?:\\s|$)").replace("|lheading", "").replace("|table", "").replace("blockquote", " {0,3}>").replace("fences", " {0,3}(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)[^\\n]*(?:\\n|$)").replace("list", l).replace("html", te).getRegex();
var lt = qe(b.listInterruptsParagraph);
var ut = qe(/ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|\n|$)/);
var Le = / {0,3}> ?(?:(?!blank)(paragraph)|[^\n]*)(?:\n|$)/;
var pt = h(/^(first)(?:next)*/).replace("first", h(Le).replace("blank", /[ \t]*(?:\n|$)| {4}/).getRegex()).replace("next", h(Le).replace("blank", /[ \t]*(?:\n|$)/).getRegex()).replace(/paragraph/g, ut).getRegex();
var Oe = { blockquote: pt, code: et, def: it, fences: tt, heading: nt, hr: ee, html: at, lheading: De, list: ot, newline: Ye, paragraph: lt, table: N, text: st };
var ct = h(Me + "(?:\\n((?:(?! *\\n|hr|heading|blockquote|code|fences|list|html).*(?:\\n|$))*)\\n*|$)").replace("hr", ee).replace("heading", " {0,3}#{1,6}(?:\\s|$)").replace("blockquote", " {0,3}>").replace("code", "(?: {4}| {0,3}\t)[^\\n]").replace("fences", " {0,3}(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)[^\\n]*(?:\\n|$)").replace("list", " {0,3}(?:[*+-]|0{0,8}1[.)])[ \\t]").replace("html", te).getRegex();
var ht = { ...Oe, lheading: rt, table: ct, paragraph: h(xe).replace("hr", ee).replace("heading", " {0,3}#{1,6}(?:\\s|$)").replace("|lheading", "").replace("table", b.tableHeader).replace("blockquote", " {0,3}>").replace("fences", " {0,3}(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)[^\\n]*(?:\\n|$)").replace("list", b.listInterruptsParagraph).replace("html", te).getRegex() };
var dt = { ...Oe, html: h(`^ *(?:comment(?: *\\n|\\s*$)|<(tag)[\\s\\S]+?</\\1>(?: *\\n{2,}|\\s*$)|<tag(?:"[^"]*"|'[^']*'|\\s[^'"/>\\s]*)*?/?>(?: *\\n{2,}|\\s*$))`).replace("comment", Re).replace(/tag/g, "(?!(?:a|em|strong|small|s|cite|q|dfn|abbr|data|time|code|var|samp|kbd|sub|sup|i|b|u|mark|ruby|rt|rp|bdi|bdo|span|br|wbr|ins|del|img)\\b)\\w+(?!:|[^\\w\\s@]*@)\\b").getRegex(), def: /^ *\[([^\]]+)\]: *<?([^\s>]+)>?(?: +(["(][^\n]+[")]))? *(?:\n+|$)/, heading: /^(#{1,6})(.*)(?:\n+|$)/, fences: N, lheading: /^(.+?)\n {0,3}(=+|-+) *(?:\n+|$)/, paragraph: h(xe).replace("hr", ee).replace("heading", ` *#{1,6} *[^
]`).replace("|table", "").replace("blockquote", " {0,3}>").replace("|fences", "").replace("|list", "").replace("|html", "").replace("|tag", "").replace("lheading", De).getRegex() };
var gt = /^\\([!"#$%&'()*+,\-./:;<=>?@\[\]\\^_`{|}~])/;
var kt = /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/;
var He = /^( {2,}|\\)\n(?!\s*$)[ \t]*/;
var ft = /^(`+|[^`])(?:(?= {2,}\n)|[\s\S]*?(?:(?=[\\<!\[`*_]|\b_|$)|[^ ](?= {2,}\n)))/;
var E = /[\p{P}\p{S}]/u;
var Q = /[\s\p{P}\p{S}]/u;
var ne = /[^\s\p{P}\p{S}]/u;
var mt = h(/^((?![*_])punctSpace)/, "u").replace(/punctSpace/g, Q).getRegex();
var xt = /[\p{Pi}\p{Ps}"']/u;
var ve = /(?!~)[\p{P}\p{S}]/u;
var bt = /(?!~)[\s\p{P}\p{S}]/u;
var Rt = /(?:[^\s\p{P}\p{S}]|~)/u;
var Ot = h(/link|precode-code|html/, "g").replace("link", /\[(?:[^\[\]`]|(?<a>`+)[^`]+\k<a>(?!`))*?\]\((?:\\[\s\S]|[^\\\(\)]|\((?:\\[\s\S]|[^\\\(\)])*\))*\)/).replace("precode-", ze ? "(?<!`)()" : "(^^|[^`])").replace("code", /(?<b>`+)[^`]+\k<b>(?!`)/).replace("html", /<(?! )[^<>]*?>/).getRegex();
var Ze = /^(?:\*+(?:((?!\*)punct)|([^\s*]))?)|^_+(?:((?!_)punct)|([^\s_]))?/;
var Tt = h(Ze, "u").replace(/punct/g, E).getRegex();
var wt = h(Ze, "u").replace(/punct/g, ve).getRegex();
var Pt = /^(?:\*+(?:((?!\*)(?!openQuote)punct)|([^\s*]))?)|^_+(?:((?!_)(?!openQuote)punct)|([^\s_]))?/;
var yt = h(Pt, "u").replace(/openQuote/g, xt).replace(/punct/g, E).getRegex();
var je = "^[^_*]*?__[^_*]*?\\*[^_*]*?(?=__)|[^*]+(?=[^*])|(?!\\*)punct(\\*+)(?=[\\s]|$)|notPunctSpace(\\*+)(?!\\*)(?=punctSpace|$)|(?!\\*)punctSpace(\\*+)(?=notPunctSpace)|[\\s](\\*+)(?!\\*)(?=punct)|(?!\\*)punct(\\*+)(?!\\*)(?=punct)|notPunctSpace(\\*+)(?=notPunctSpace)";
var St = h(je, "gu").replace(/notPunctSpace/g, ne).replace(/punctSpace/g, Q).replace(/punct/g, E).getRegex();
var _t = h(je, "gu").replace(/notPunctSpace/g, Rt).replace(/punctSpace/g, bt).replace(/punct/g, ve).getRegex();
var $t = "^[^_*]*?__[^_*]*?\\*[^_*]*?(?=__)|[^*]+(?=[^*])|(?!\\*)punct(\\*+)(?=[\\s]|$)|notPunctSpace(\\*+)(?!\\*)(?=punctSpace|$)|(?!\\*)[\\s](\\*+)(?=notPunctSpace)|[\\s](\\*+)(?!\\*)(?=punct)|(?!\\*)punct(\\*+)(?!\\*)(?=punct)|(?:(?!\\*)punct|notPunctSpace)(\\*+)(?!\\*)(?=notPunctSpace)";
var Ct = h($t, "gu").replace(/notPunctSpace/g, ne).replace(/punctSpace/g, Q).replace(/punct/g, E).getRegex();
var It = h("^[^_*]*?\\*\\*[^_*]*?_[^_*]*?(?=\\*\\*)|[^_]+(?=[^_])|(?!_)punct(_+)(?=[\\s]|$)|notPunctSpace(_+)(?!_)(?=punctSpace|$)|(?!_)punctSpace(_+)(?=notPunctSpace)|[\\s](_+)(?!_)(?=punct)|(?!_)punct(_+)(?!_)(?=punct)", "gu").replace(/notPunctSpace/g, ne).replace(/punctSpace/g, Q).replace(/punct/g, E).getRegex();
var Lt = "^[^_*]*?\\*\\*[^_*]*?_[^_*]*?(?=\\*\\*)|[^_]+(?=[^_])|(?!_)punct(_+)(?=[\\s]|$)|notPunctSpace(_+)(?!_)(?=punctSpace|$)|(?!_)[\\s](_+)(?=notPunctSpace)|[\\s](_+)(?!_)(?=punct)|(?!_)punct(_+)(?!_)(?=punct)|(?:(?!_)punct|notPunctSpace)(_+)(?!_)(?=notPunctSpace)";
var At = h(Lt, "gu").replace(/notPunctSpace/g, ne).replace(/punctSpace/g, Q).replace(/punct/g, E).getRegex();
var Et = h(/^~~?(?:((?!~)punct)|[^\s~])/, "u").replace(/punct/g, E).getRegex();
var zt = "^[^~]+(?=[^~])|(?!~)punct(~~?)(?=[\\s]|$)|notPunctSpace(~~?)(?!~)(?=punctSpace|$)|(?!~)punctSpace(~~?)(?=notPunctSpace)|[\\s](~~?)(?!~)(?=punct)|(?!~)punct(~~?)(?!~)(?=punct)|notPunctSpace(~~?)(?=notPunctSpace)";
var Mt = h(zt, "gu").replace(/notPunctSpace/g, ne).replace(/punctSpace/g, Q).replace(/punct/g, E).getRegex();
var Bt = h(/\\(punct)/, "gu").replace(/punct/g, E).getRegex();
var Dt = h(/(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)|`+|\\(punct)/, "gu").replace(/punct/g, E).getRegex();
var qt = h(/^<(scheme:[^\s\x00-\x1f<>]*|email)>/).replace("scheme", /[a-zA-Z][a-zA-Z0-9+.-]{1,31}/).replace("email", /[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+(@)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+(?![-_])/).getRegex();
var Ht = h(Re).replace("(?:-->|$)", "-->").getRegex();
var vt = h("^comment|^</[a-zA-Z][a-zA-Z0-9-]*\\s*>|^<[a-zA-Z][a-zA-Z0-9-]*(?:attribute)*?\\s*/?>|^<\\?[\\s\\S]*?\\?>|^<![a-zA-Z]+\\s[\\s\\S]*?>|^<!\\[CDATA\\[[\\s\\S]*?\\]\\]>").replace("comment", Ht).replace("attribute", /\s+[a-zA-Z:_][\w.:-]*(?:\s*=\s*"[^"]*"|\s*=\s*'[^']*'|\s*=\s*[^\s"'=<>`]+)?/).getRegex();
var Ne = /\[(?:\\[\s\S]|[^\[\]\\])*\]/;
var le = h(/(?:\[(?:brackets|\\[\s\S]|[^\[\]\\])*\]|\\[\s\S]|`+(?!`)[^`]*?`+(?!`)|``+(?=\])|[^\[\]\\`])*?/).replace("brackets", Ne).getRegex();
var ue = /\\[^ \t\n\x00-\x1f]|\\(?=[ \t\n])|[^ \t\n\x00-\x1f\\()]/;
var Zt = h(/\((?:char)*\)/).replace("char", ue).getRegex();
var jt = h(/\((?:char|p1)*\)/).replace("char", ue).replace("p1", Zt).getRegex();
var Nt = h(/\((?:char|p2)*\)/).replace("char", ue).replace("p2", jt).getRegex();
var Ft = h(/(?!<)(?:char|p3)+/).replace("char", ue).replace("p3", Nt).getRegex();
var Gt = h(/^!?\[(label)\]\([ \t\n]*(href)(?:(?:[ \t]+(?:\n[ \t]*)?|\n[ \t]*)(title))?[ \t\n]*\)/).replace("label", le).replace("href", h(/<(?:\\.|[^\n<>\\])*>|bareHref|(?=\))/).replace("bareHref", Ft).getRegex()).replace("title", /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^)\\])*\)/).getRegex();
var Qt = h(/^!?\[(label)\]\[(ref)\]/).replace("label", le).replace("ref", be).getRegex();
var Wt = h(/^!?\[(ref)\](?:\[\])?/).replace("ref", be).getRegex();
var Ae = /(?!\s*\])(?:\\[\s\S]|[^\[\]\\]){1,999}/;
var Ut = h(/(?:[^\[\]\\`]*(?:\[(?:brackets|\\[\s\S]|[^\[\]\\])*\]|\\[\s\S]|`+(?!`)[^`]*?`+(?!`)|``+(?=\]))){0,999}?[^\[\]\\`]*?/).replace("brackets", Ne).getRegex();
var Kt = h("reflink|nolink(?!\\()", "g").replace("reflink", h(/^!?\[(label)\]\[(ref)\]/).replace("label", Ut).replace("ref", Ae).getRegex()).replace("nolink", h(/^!?\[(ref)\](?:\[\])?/).replace("ref", Ae).getRegex()).getRegex();
var Ee = /[hH][tT][tT][pP][sS]?|[fF][tT][pP]/;
var Xt = /[A-Za-z0-9._+-]+@[a-zA-Z0-9-_]+(?:\.[a-zA-Z0-9-_]*[a-zA-Z0-9])+(?![\w-])/;
var Vt = h(/(?:mailto:email|xmpp:email(?:\/[A-Za-z0-9@.]+)?)/).replace(/email/g, Xt).getRegex();
var Te = { _backpedal: N, anyPunctuation: Bt, anyPunctuationOutsideCode: Dt, autolink: qt, blockSkip: Ot, br: He, code: kt, del: N, delLDelim: N, delRDelim: N, emStrongLDelim: Tt, emStrongRDelimAst: St, emStrongRDelimUnd: It, escape: gt, link: Gt, nolink: Wt, punctuation: mt, reflink: Qt, reflinkSearch: Kt, tag: vt, text: ft, url: N };
var Jt = { ...Te, emStrongLDelim: yt, emStrongRDelimAst: Ct, emStrongRDelimUnd: At, link: h(/^!?\[(label)\]\((.*?)\)/).replace("label", le).getRegex(), reflink: h(/^!?\[(label)\]\s*\[([^\]]*)\]/).replace("label", le).getRegex() };
var ke = { ...Te, emStrongRDelimAst: _t, emStrongLDelim: wt, delLDelim: Et, delRDelim: Mt, url: h(/^emailProtocol|^((?:protocol):\/\/|www\.)(?:[a-zA-Z0-9\-]+\.?)+[^\s<]*|^email/).replace("emailProtocol", Vt).replace("protocol", Ee).replace("email", /[A-Za-z0-9._+-]+(@)[a-zA-Z0-9-_]+(?:\.[a-zA-Z0-9-_]*[a-zA-Z0-9])+(?![\w-])/).getRegex(), _backpedal: /(?:[^?!.,:;*_'"~()&]+|\([^)]*\)|&(?![a-zA-Z0-9]+;$)|[?!.,:;*_'"~)]+(?!$))+/, del: /^(~~?)(?=[^\s~])((?:\\[\s\S]|[^\\])*?(?:\\[\s\S]|[^\s~\\]))\1(?=[^~]|$)/, text: h(/^(?:[A-Za-z0-9.+-]+(?=@)|[^a-zA-Z0-9](?=emailProtocol)|(`+|~+|[^`~])(?:(?=[`~])|(?= {2,}\n)|(?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@)|[\s\S]*?(?:(?=[\\<!\[`*~_]|\b_|protocol:\/\/|wwwStart|$)|[^ ](?= {2,}\n)|[^a-zA-Z0-9](?=emailProtocol)|[^a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-](?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@))))/).replace("protocol", Ee).replace(/emailProtocol/g, /(?:mailto|xmpp):/).replace("wwwStart", ze ? "(?<![^\\s*_~(])www\\." : "www\\.").getRegex() };
var Yt = { ...ke, br: h(He).replace("{2,}", "*").getRegex(), text: h(ke.text).replace("\\b_", "\\b_| {2,}\\n").replace(/\{2,\}/g, "*").getRegex() };
var re = { normal: Oe, gfm: ht, pedantic: dt };
var W = { normal: Te, gfm: ke, breaks: Yt, pedantic: Jt };
var en = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
var Fe = (l) => en[l];
function P(l, e) {
  if (e) {
    if (b.escapeTest.test(l))
      return l.replace(b.escapeReplace, Fe);
  } else if (b.escapeTestNoEncode.test(l))
    return l.replace(b.escapeReplaceNoEncode, Fe);
  return l;
}
function Qe(l) {
  return b.numericCharacterReference.test(l) ? l.replace(b.numericCharacterReferenceOrAmpersand, (e, t, n) => {
    if (t === undefined && n === undefined)
      return "&amp;";
    let r = t === undefined ? Number.parseInt(n, 16) : Number.parseInt(t, 10);
    return r === 0 || r > 1114111 || r >= 55296 && r <= 57343 ? "�" : r === 38 ? "&amp;" : String.fromCodePoint(r);
  }) : l;
}
function we(l) {
  try {
    l = encodeURI(l).replace(b.percentDecode, "%");
  } catch {
    return null;
  }
  return l;
}
function pe(l, e) {
  let t = l.replace(b.findPipe, (s, o, i) => {
    let a = false, p = o;
    for (;--p >= 0 && i[p] === "\\"; )
      a = !a;
    return a ? "|" : " |";
  }), n = t.split(b.splitPipe), r = 0;
  if (n[0].trim() || n.shift(), n.length > 0 && !n.at(-1)?.trim() && n.pop(), e)
    if (n.length > e)
      n.splice(e);
    else
      for (;n.length < e; )
        n.push("");
  for (;r < n.length; r++)
    n[r] = n[r].trim().replace(b.slashPipe, "|");
  return n;
}
function z(l, e, t) {
  let n = l.length;
  if (n === 0)
    return "";
  let r = 0;
  for (;r < n; ) {
    let s = l.charAt(n - r - 1);
    if (s === e && !t)
      r++;
    else if (s !== e && t)
      r++;
    else
      break;
  }
  return l.slice(0, n - r);
}
function Pe(l) {
  let e = l.split(`
`), t = e.length - 1;
  for (;t >= 0 && b.blankLine.test(e[t]); )
    t--;
  return e.length - t <= 2 ? l : e.slice(0, t + 1).join(`
`);
}
function K(l, e = false) {
  let t = e ? b.multipleSpaceGlobal : b.multipleSpaceTabGlobal;
  return l.trim().replace(t, " ").toLowerCase().toUpperCase().toLowerCase();
}
function ye(l, e) {
  if (l.indexOf(e[0]) === -1 && l.indexOf(e[1]) === -1)
    return -1;
  let t = 0;
  for (let n = 0;n < l.length; n++)
    if (l[n] === "\\")
      n++;
    else if (l[n] === e[0])
      t++;
    else if (l[n] === e[1] && (t--, t < 0))
      return n;
  return t > 0 ? -2 : -1;
}
var U = new WeakMap;
function Se(l) {
  let e = { "*": -1, _: -1 }, t = -1, n = l.length;
  for (let r = 0;r < n; r++) {
    let s = l[r];
    if (s !== "*" && s !== "_" && s !== "~")
      continue;
    let o = r === 0 ? `
` : l[r - 1], i = r + 1;
    for (;i < n && l[i] === s; )
      i++;
    o !== " " && o !== "\t" && o !== `
` && o !== "\r" && o !== "\f" && (s === "~" ? t = r : e[s] = r), r = i - 1;
  }
  return { maskedSrc: l, lastPossibleEmStrongCloserIndex: e, lastPossibleDelCloserIndex: t };
}
function We(l, e) {
  let t = Se(e), n = U.get(l);
  n ? n.push(t) : U.set(l, [t]);
}
function Ue(l) {
  let e = U.get(l);
  e && (e.pop(), e.length === 0 && U.delete(l));
}
function ce(l, e, t) {
  let n = U.get(l)?.at(-1);
  return n && n.maskedSrc === e ? n.lastPossibleEmStrongCloserIndex[t] : Se(e).lastPossibleEmStrongCloserIndex[t];
}
function he(l, e) {
  let t = U.get(l)?.at(-1);
  return t && t.maskedSrc === e ? t.lastPossibleDelCloserIndex : Se(e).lastPossibleDelCloserIndex;
}
function X(l, e = 0) {
  let t = e, n = "";
  for (let r of l)
    if (r === "\t") {
      let s = 4 - t % 4;
      n += " ".repeat(s), t += s;
    } else
      n += r, t++;
  return n;
}
function Ke(l) {
  let e, t = false;
  return l.map((n) => {
    if (t)
      return n;
    let { depth: r, expanded: s, keptIndent: o, content: i } = tn(n, e?.depth ?? 1 / 0);
    if (e?.depth !== r && (e = undefined), e) {
      let p = b.blockquoteFenceClose.exec(i)?.[1];
      return !p || p[0] !== e.marker[0] || p.length < e.marker.length ? o : (e = undefined, s);
    }
    if (t = b.blockquoteListItemStart.test(i), t)
      return n;
    let a = b.blockquoteFenceOpen.exec(i)?.[1];
    return a && (e = { marker: a, depth: r }), s;
  }).join(`
`);
}
function tn(l, e) {
  let t = 0, n = 0, r = 0, s = 0, o = "";
  for (;r < e; ) {
    let u = t, d = n;
    for (;l[u] === " " || l[u] === "\t"; )
      d += Ge(l[u], d), u++;
    if (l[u] !== ">" || d - s > 3)
      break;
    o += " ".repeat(d - n) + ">", r++, t = u + 1, n = d + 1, s = l[t] === " " || l[t] === "\t" ? n + 1 : n;
  }
  if (r === 0)
    return { depth: r, expanded: l, keptIndent: l, content: l };
  let i = "", a = "";
  for (;(l[t] === " " || l[t] === "\t") && n < s + 4; ) {
    let u = Ge(l[t], n);
    i += " ".repeat(u), a += n < s && u > 1 ? " ".repeat(u) : l[t], n += u, t++;
  }
  let p = l.slice(t);
  return { depth: r, expanded: o + i + p, keptIndent: o + a + p, content: " ".repeat(Math.max(0, n - s)) + p };
}
function Ge(l, e) {
  return l === "\t" ? 4 - e % 4 : 1;
}
function nn(l, e) {
  let t = "";
  for (let n = 0;n < l.length; n++) {
    if (l[n] === "`") {
      let r = e.inline.code.exec(l.slice(n));
      if (r) {
        t += r[0], n += r[0].length - 1;
        continue;
      }
    }
    if (l[n] === "\\" && (l[n + 1] === "[" || l[n + 1] === "]")) {
      t += l[n + 1], n++;
      continue;
    }
    t += l[n];
  }
  return t;
}
function Xe(l, e, t, n, r) {
  let s = e.href, o = e.title || null, i = nn(l[1], r), a = l[0].charAt(0) === "!", p = n.state.inLink, u = n.state.linkEmitted, d = n.state.inRawBlock;
  n.state.inLink = true, n.state.linkEmitted = false;
  let k = n.inlineTokens(i), g = n.state.linkEmitted;
  if (n.state.linkEmitted = u, n.state.inLink = p, !a) {
    if (g) {
      n.state.inRawBlock = d;
      return;
    }
    n.state.linkEmitted = true;
  }
  return { type: a ? "image" : "link", raw: t, href: s, title: o, text: i, tokens: k };
}
function rn(l, e, t, n) {
  let r = l.match(t.other.indentCodeCompensation);
  if (r === null)
    return e;
  let s = r[1].length;
  return e.split(`
`).map((o) => {
    let i = o.match(t.other.beginningSpace);
    if (i === null)
      return o;
    let [a] = i, p = a.indexOf("\t");
    if (p !== -1 && p < s) {
      if (n)
        return " ".repeat(4 - s) + o.slice(p + 1);
      if (l[s] === "~")
        return o;
    }
    return o.slice(Math.min(a.length, s));
  }).join(`
`);
}
function Ve(l, e, t, n) {
  if (!e.includes("<"))
    return false;
  for (let r = 0;r < e.length; r++) {
    if (e[r] === "\\") {
      r++;
      continue;
    }
    if (e[r] === "`") {
      let i = n.inline.code.exec(e.slice(r));
      if (i) {
        r += i[0].length - 1;
        continue;
      }
    }
    if (e[r] !== "<")
      continue;
    let s = l.slice(t + r), o = n.inline.tag.exec(s) || n.inline.autolink.exec(s);
    if (o) {
      if (o[0].length > e.length - r)
        return true;
      r += o[0].length - 1;
    }
  }
  return false;
}
var C = class {
  options;
  rules;
  lexer;
  constructor(e) {
    this.options = e || $;
  }
  space(e) {
    let t = this.rules.block.newline.exec(e);
    if (t && t[0].length > 0)
      return { type: "space", raw: t[0] };
  }
  code(e) {
    let t = this.rules.block.code.exec(e);
    if (t) {
      let n = this.options.pedantic ? t[0] : Pe(t[0]), r = n.replace(this.rules.other.codeRemoveIndent, "");
      return { type: "code", raw: n, codeBlockStyle: "indented", text: r };
    }
  }
  fences(e) {
    let t = this.rules.block.fences.exec(e);
    if (t) {
      let n = t[0], r = rn(n, t[3] || "", this.rules, this.lexer.state.top && !this.lexer.state.inBlockquote);
      t[3] !== undefined && (r === "" || r.endsWith(`
`)) && (r += `
`);
      let s = t[2];
      if (s) {
        let o = 0, i = s.length;
        for (;o < i && (s[o] === " " || s[o] === "\t"); )
          o++;
        for (;i > o && (s[i - 1] === " " || s[i - 1] === "\t"); )
          i--;
        s = s.slice(o, i).replace(this.rules.inline.anyPunctuation, "$1");
      }
      return { type: "code", raw: n, lang: s, text: r };
    }
  }
  heading(e) {
    let t = this.rules.block.heading.exec(e);
    if (t) {
      let n = t[2].trim();
      if (this.rules.other.endingHash.test(n)) {
        let r = z(n, "#");
        (this.options.pedantic || !r || this.rules.other.endingSpaceTabChar.test(r)) && (n = r.trim());
      }
      return { type: "heading", raw: z(t[0], `
`), depth: t[1].length, text: n, tokens: this.lexer.inline(n) };
    }
  }
  hr(e) {
    let t = this.rules.block.hr.exec(e);
    if (t)
      return { type: "hr", raw: z(t[0], `
`) };
  }
  blockquote(e) {
    let t = this.rules.block.blockquote.exec(e);
    if (t) {
      let n = z(t[0], `
`).split(`
`), r = "", s = "", o = [];
      for (;n.length > 0; ) {
        let i = false, a = [], p;
        for (p = 0;p < n.length; p++)
          if (this.rules.other.blockquoteStart.test(n[p]))
            a.push(n[p]), i = true;
          else if (!i)
            a.push(n[p]);
          else
            break;
        n = n.slice(p);
        let u = a.join(`
`), k = (this.lexer.state.top && !this.lexer.state.inBlockquote && u.includes("\t") ? Ke(a) : u).replace(this.rules.other.blockquoteMarkerWhitespace, (w, f, m) => m.startsWith(" ") ? f + " " + m.slice(1) : f + X(m, f.length)).replace(this.rules.other.blockquoteSetextReplace, `
    $1`).replace(this.rules.other.blockquoteSetextReplace2, "");
        r = r ? `${r}
${u}` : u, s = s ? `${s}
${k}` : k;
        let g = this.lexer.state.top, c = this.lexer.state.inBlockquote, R = this.lexer.state.lastToken;
        if (this.lexer.state.top = true, this.lexer.state.inBlockquote = true, this.lexer.blockTokens(k, o, true), this.lexer.state.top = g, this.lexer.state.inBlockquote = c, n.length === 0)
          break;
        let x = o.at(-1);
        if (x?.type === "code" || x?.type === "heading" || x?.type === "hr" || x?.type === "html" || x?.type === "table")
          break;
        if (x?.type === "blockquote") {
          let w = x, f = n.join(`
`), m = w.raw + `
` + f.replace(this.rules.other.blockquoteSetextReplace2, "");
          this.lexer.state.inBlockquote = true, this.lexer.state.lastToken = o.at(-2);
          let _ = this.blockquote(m);
          this.lexer.state.inBlockquote = c, this.lexer.state.lastToken = R, o[o.length - 1] = _;
          let T = m.substring(_.raw.length).replace(/^\n/, ""), H = T ? T.split(`
`).length : 0, D = H ? n.slice(0, -H) : n;
          if (D.length > 0 && (r = `${r}
${D.join(`
`)}`), s = s.substring(0, s.length - w.text.length) + _.text, n = n.slice(D.length), n.length > 0 && this.rules.other.blockquoteStart.test(n[0]))
            continue;
          break;
        } else if (x?.type === "list") {
          let w = x, f = w.raw + `
` + n.join(`
`);
          this.lexer.state.inBlockquote = true, this.lexer.state.lastToken = o.at(-2);
          let m = this.list(f);
          this.lexer.state.top = g, this.lexer.state.inBlockquote = c, this.lexer.state.lastToken = R, o[o.length - 1] = m;
          let _ = m.raw.length > w.raw.length ? f.slice(w.raw.length + 1, m.raw.length).split(`
`).length : 0;
          if (_ > 0) {
            let T = n.slice(0, _).join(`
`);
            r = `${r}
${T}`, s = `${s}
${T}`;
          }
          if (n = n.slice(_), n.length > 0 && !this.rules.other.blockquoteStart.test(n[0]))
            break;
          continue;
        }
      }
      return { type: "blockquote", raw: r, tokens: o, text: s };
    }
  }
  list(e) {
    let t = this.rules.block.list.exec(e);
    if (t) {
      if (!this.options.pedantic && this.lexer.state.lastToken?.type === "text" && !this.rules.other.listInterruptsParagraph.test(e))
        return;
      let n = e, r = () => n.length - e.length, s = t[1].trim(), o = s.length > 1, i = { type: "list", raw: "", ordered: o, start: o ? +s.slice(0, -1) : "", loose: false, items: [] };
      s = o ? `\\d{1,9}\\${s.slice(-1)}` : `\\${s}`, this.options.pedantic && (s = o ? s : "[*+-]");
      let a = this.rules.other.listItemRegex(s), p = false;
      for (;e; ) {
        let g = false, c = "";
        if (!(t = a.exec(e)) || this.rules.block.hr.test(e))
          break;
        let R = r();
        e = e.substring(t[0].length);
        let x = t[2].split(`
`, 1)[0], w = t[1].length, f = this.options.pedantic ? X(x, w) : x.replace(this.rules.other.leadingSpaceTab, (D) => X(D, w)), m = e.split(`
`, 1)[0], _ = !f.trim(), T = 0;
        if (this.options.pedantic ? (T = 2, c = f.trimStart()) : _ ? T = w + 1 : (T = f.search(this.rules.other.nonSpaceChar), T = T > 4 ? 1 : T, c = f.slice(T), f = c, T += w), _ && this.rules.other.blankLine.test(m) && (e = e.substring(m.length + 1), g = true), !g) {
          let D = this.rules.other.nextBulletRegex(T), V = this.rules.other.hrRegex(T), ie = this.rules.other.fencesBeginRegex(T), Z = this.options.pedantic ? this.rules.other.pedanticHeadingBeginRegex(T) : this.rules.other.headingBeginRegex(T), J = this.rules.other.htmlBeginRegex(T), oe = this.rules.other.blockquoteBeginRegex(T), ae = false;
          for (;e; ) {
            let $e = e.split(`
`, 1)[0], L;
            if (m = $e, this.options.pedantic ? (m = m.replace(this.rules.other.listReplaceNesting, "  "), L = m) : L = m.replace(this.rules.other.leadingSpaceTab, (I) => X(I)), ie.test(m) || Z.test(m) || J.test(m) || oe.test(m) || D.test(m) || V.test(m))
              break;
            if (L.search(this.rules.other.nonSpaceChar) >= T || !m.trim())
              c += `
` + L.slice(T), ae = false;
            else {
              if (_)
                break;
              let I = f;
              if (!this.options.pedantic && !c.includes(`
`) && !f.includes("\t")) {
                let A;
                for (;!V.test(I) && (A = this.rules.other.nestedBlockMarker.exec(I)); )
                  I = I.slice(A[0].length);
                if (!I.trim())
                  break;
              }
              if (I.replace(this.rules.other.tabCharGlobal, "    ").search(this.rules.other.nonSpaceChar) >= 4 || ie.test(I) || Z.test(I) || J.test(I) || V.test(I))
                break;
              if (!this.options.pedantic && !ae) {
                let A = f.replace(this.rules.other.nestedContainerMarkers, "");
                if (this.rules.block.fences.test(A) || this.rules.block.heading.test(A) || this.rules.block.hr.test(A))
                  break;
              }
              let Ce = !this.options.pedantic && /^ {0,3}(?:=+|-+) *$/.test(m) && this.rules.block.lheading.test(`${f}
${m}`) ? `    ${L.replace(/^ {0,3}/, "")}` : m, de = !this.options.pedantic && !ae && L.startsWith("    ") ? this.rules.block.list.exec(f) : null;
              if (de?.[2]) {
                let A = de[1].length, Ie = de[2].replace(this.rules.other.leadingSpaceTab, (Je) => X(Je, A)), Y = Ie.search(this.rules.other.nonSpaceChar);
                Y > 0 && Y <= 4 && !this.rules.other.nestedBlockMarker.test(Ie.slice(Y)) && L.search(this.rules.other.nonSpaceChar) >= A + Y && this.rules.other.listInterruptsParagraph.test(L.slice(A + Y)) && (Ce = `    ${L}`);
              }
              c += `
` + Ce, ae = true;
            }
            _ = !m.trim(), e = e.substring($e.length + 1), f = L.slice(T);
          }
        }
        let H = n.slice(R, r());
        i.loose || (p ? i.loose = true : this.rules.other.doubleBlankLine.test(H) && (p = true)), i.items.push({ type: "list_item", raw: H, task: !!this.options.gfm && this.rules.other.listIsTask.test(c), loose: false, text: c, tokens: [] });
      }
      let u = i.items.at(-1);
      if (u)
        u.raw = u.raw.trimEnd(), u.text = u.text.trimEnd();
      else
        return;
      i.raw = n.slice(0, r()).trimEnd();
      let d = [], k = this.lexer.state.top;
      for (let g of i.items)
        if (this.lexer.state.top = false, d.push(this.lexer.inlineQueue.length), g.tokens = this.lexer.blockTokens(g.text, []), !i.loose) {
          let c = g.tokens.filter((x) => x.type === "space"), R = c.length > 0 && c.some((x) => this.rules.other.anyLine.test(x.raw));
          i.loose = R;
        }
      this.lexer.state.top = k;
      for (let g = 0;g < i.items.length; g++) {
        let c = i.items[g], R = c.tokens[0];
        if (c.task && (R?.type === "text" || R?.type === "paragraph")) {
          c.text = c.text.replace(this.rules.other.listReplaceTask, ""), R.raw = R.raw.replace(this.rules.other.listReplaceTask, ""), R.text = R.text.replace(this.rules.other.listReplaceTask, "");
          let x = this.lexer.inlineQueue;
          for (let f = d[g];f < x.length; f++)
            if (x[f].tokens === R.tokens) {
              x[f].src = x[f].src.replace(this.rules.other.listReplaceTask, "");
              break;
            }
          let w = this.rules.other.listTaskCheckbox.exec(c.raw);
          if (w) {
            let f = { type: "checkbox", raw: w[0] + " ", checked: w[0] !== "[ ]" };
            c.checked = f.checked, i.loose ? c.tokens[0] && ["paragraph", "text"].includes(c.tokens[0].type) && "tokens" in c.tokens[0] && c.tokens[0].tokens ? (c.tokens[0].raw = f.raw + c.tokens[0].raw, c.tokens[0].text = f.raw + c.tokens[0].text, c.tokens[0].tokens.unshift(f)) : c.tokens.unshift({ type: "paragraph", raw: f.raw, text: f.raw, tokens: [f] }) : c.tokens.unshift(f);
          }
        } else
          c.task && (c.task = false);
      }
      if (i.loose)
        for (let g of i.items) {
          g.loose = true;
          for (let c of g.tokens)
            c.type === "text" && (c.type = "paragraph");
        }
      return i;
    }
  }
  html(e) {
    let t = this.rules.block.html.exec(e);
    if (t) {
      if (this.lexer.state.lastToken?.type === "paragraph" && !this.rules.other.htmlBeginRegex(4).test(e))
        return;
      let n = Pe(t[0]);
      return { type: "html", block: true, raw: n, pre: t[1] === "pre" || t[1] === "script" || t[1] === "style", text: n };
    }
  }
  def(e) {
    let t = this.rules.block.def.exec(e);
    if (t) {
      if (!this.rules.other.startAngleBracket.test(t[2]) && ye(t[2], "()") !== -1)
        return;
      let n = K(t[1], this.options.pedantic), r = t[2] ? t[2].replace(this.rules.other.hrefBrackets, "$1").replace(this.rules.inline.anyPunctuation, "$1") : "", s = t[3] ? t[3].substring(1, t[3].length - 1).replace(this.rules.inline.anyPunctuation, "$1") : t[3];
      return { type: "def", tag: n, raw: z(t[0], `
`), href: r, title: s };
    }
  }
  table(e) {
    let t, n;
    if (this.options.gfm && !this.options.pedantic) {
      let i = this.rules.other.tableHeader.exec(e);
      if (!i || !this.rules.other.tableDelimiter.test(i[2]) || (t = pe(i[1]), n = i[2].replace(this.rules.other.tableAlignChars, "").split("|"), t.length !== n.length))
        return;
    }
    let r = this.rules.block.table.exec(e);
    if (!r || !this.rules.other.tableDelimiter.test(r[2]))
      return;
    t ??= pe(r[1]), n ??= r[2].replace(this.rules.other.tableAlignChars, "").split("|");
    let s = r[3]?.trim() ? r[3].replace(this.rules.other.tableRowBlankLine, "").split(`
`) : [], o = { type: "table", raw: z(r[0], `
`), header: [], align: [], rows: [] };
    if (t.length === n.length) {
      for (let i of n)
        this.rules.other.tableAlignRight.test(i) ? o.align.push("right") : this.rules.other.tableAlignCenter.test(i) ? o.align.push("center") : this.rules.other.tableAlignLeft.test(i) ? o.align.push("left") : o.align.push(null);
      for (let i = 0;i < t.length; i++)
        o.header.push({ text: t[i], tokens: this.lexer.inline(t[i]), header: true, align: o.align[i] });
      for (let i of s)
        o.rows.push(pe(i, o.header.length).map((a, p) => ({ text: a, tokens: this.lexer.inline(a), header: false, align: o.align[p] })));
      return o;
    }
  }
  lheading(e) {
    let t = this.rules.block.lheading.exec(e);
    if (t) {
      let n = t[1].trim();
      return { type: "heading", raw: z(t[0], `
`), depth: t[2].charAt(0) === "=" ? 1 : 2, text: n, tokens: this.lexer.inline(n) };
    }
  }
  paragraph(e) {
    let t = this.rules.block.paragraph.exec(e);
    if (t) {
      let n = t[1].charAt(t[1].length - 1) === `
` ? t[1].slice(0, -1) : t[1];
      return { type: "paragraph", raw: t[0], text: n, tokens: this.lexer.inline(n) };
    }
  }
  text(e) {
    let t = this.rules.block.text.exec(e);
    if (t) {
      let n = t[0], r = t[0], s = this.rules.other.textIndentedContinuation.exec(e.slice(n.length));
      return s && (n += s[0], r += s[0].replace(this.rules.other.codeRemoveIndent, "")), { type: "text", raw: n, text: r, tokens: this.lexer.inline(r) };
    }
  }
  escape(e) {
    if (e.charCodeAt(0) !== 92)
      return;
    let t = this.rules.inline.escape.exec(e);
    if (t)
      return { type: "escape", raw: t[0], text: t[1] };
  }
  tag(e) {
    if (e.charCodeAt(0) !== 60)
      return;
    let t = this.rules.inline.tag.exec(e);
    if (t)
      return !this.lexer.state.inLink && this.rules.other.startATag.test(t[0]) ? this.lexer.state.inLink = true : this.lexer.state.inLink && this.rules.other.endATag.test(t[0]) && (this.lexer.state.inLink = false), !this.lexer.state.inRawBlock && this.rules.other.startPreScriptTag.test(t[0]) ? this.lexer.state.inRawBlock = true : this.lexer.state.inRawBlock && this.rules.other.endPreScriptTag.test(t[0]) && (this.lexer.state.inRawBlock = false), { type: "html", raw: t[0], inLink: this.lexer.state.inLink, inRawBlock: this.lexer.state.inRawBlock, block: false, text: t[0] };
  }
  link(e) {
    if (this.lexer.state.linkParenPossible === false)
      return;
    let t = e.charCodeAt(0);
    if (t !== 91 && t !== 33)
      return;
    let n = this.rules.inline.link.exec(e);
    if (n) {
      let r = n[0].charAt(0) === "!" ? 2 : 1;
      if (!this.options.pedantic && Ve(e, n[1], r, this.rules))
        return;
      let s = n[2].trim();
      if (!this.options.pedantic && this.rules.other.startAngleBracket.test(s)) {
        if (!this.rules.other.endAngleBracket.test(s))
          return;
        let p = z(s.slice(0, -1), "\\");
        if ((s.length - p.length) % 2 === 0)
          return;
      } else {
        let p = ye(n[2], "()");
        if (p === -2)
          return;
        if (p > -1) {
          let d = (n[0].indexOf("!") === 0 ? 5 : 4) + n[1].length + p;
          n[2] = n[2].substring(0, p), n[0] = n[0].substring(0, d).trim(), n[3] = "";
        }
      }
      let o = z(n[0].slice(0, -1), "\\");
      if ((n[0].length - o.length) % 2 === 0)
        return;
      let i = n[2], a = "";
      if (this.options.pedantic) {
        let p = this.rules.other.pedanticHrefTitle.exec(i);
        p && (i = p[1], a = p[3]);
      } else
        a = n[3] ? n[3].slice(1, -1) : "";
      return this.options.pedantic && (i = i.trim()), this.rules.other.startAngleBracket.test(i) && (this.options.pedantic && !this.rules.other.endAngleBracket.test(s) ? i = i.slice(1) : i = i.slice(1, -1)), Xe(n, { href: i && i.replace(this.rules.inline.anyPunctuation, "$1"), title: a && a.replace(this.rules.inline.anyPunctuation, "$1") }, n[0], this.lexer, this.rules);
    }
  }
  reflink(e, t) {
    let n = e.charCodeAt(0);
    if (n !== 91 && n !== 33)
      return;
    let r;
    if ((r = this.rules.inline.reflink.exec(e)) || (r = this.rules.inline.nolink.exec(e))) {
      let s = r[0].charAt(0) === "!" ? 2 : 1;
      if (!this.options.pedantic && Ve(e, r[1], s, this.rules))
        return;
      let o = t[K(r[2] || r[1], this.options.pedantic)];
      if (!o) {
        let i = r[0].charAt(0);
        return { type: "text", raw: i, text: i };
      }
      return Xe(r, o, r[0], this.lexer, this.rules);
    }
  }
  emStrong(e, t, n = "") {
    let r = this.rules.inline.emStrongLDelim.exec(e);
    if (!r || !r[1] && !r[2] && !r[3] && !r[4])
      return;
    let s = r[0][0], o = n === s, i = t.length - e.length, a = i;
    for (;!this.options.pedantic && a > 0 && t[a - 1] === s; )
      a--;
    let p = [...t.slice(Math.max(0, a - 2), a)].at(-1) ?? "", u = p === "*" || p === "_" || !!this.rules.inline.punctuation.exec(p);
    a < i && (n = p);
    let d = a < i ? u : n === "*" || n === "_" || !!this.rules.inline.punctuation.exec(n);
    if (r[4] && n.match(this.rules.other.unicodeAlphaNumeric))
      return;
    let k = r[1] || r[3] || "";
    if (!k || !n || d) {
      let g = [...r[0]].length - 1, c, R, x = g, w = 0, f = i - a + g, m = !this.options.pedantic && !!p.trim() && (!!k || s === "*" && !u);
      if (s !== "*" && s !== "_")
        return;
      let _ = s === "*" ? this.rules.inline.emStrongRDelimAst : this.rules.inline.emStrongRDelimUnd, T = ce(this, t, s), H = t.length - e.length + g;
      if (T < H)
        return;
      t = t.slice(-1 * e.length + g);
      let D = T - H;
      for (_.lastIndex = 0;(r = _.exec(t)) !== null && !(r.index > D); ) {
        if (c = r[1] || r[2] || r[3] || r[4] || r[5] || r[6], !c)
          continue;
        R = [...c].length;
        let V = R > x - g;
        if (r[3] || r[4]) {
          x += R;
          continue;
        } else if ((r[5] || r[6] || m && V) && f % 3 && !((f + R) % 3)) {
          if (o && (r[5] || r[6]))
            break;
          w += R;
          continue;
        }
        if (x -= R, x > 0)
          continue;
        R = Math.min(R, R + x + w);
        let ie = [...r[0]][0].length, Z = e.slice(0, g + r.index + ie + R);
        if (Math.min(g, R) % 2) {
          let oe = Z.slice(1, -1);
          return { type: "em", raw: Z, text: oe, tokens: this.lexer.inlineTokens(oe) };
        }
        let J = Z.slice(2, -2);
        return { type: "strong", raw: Z, text: J, tokens: this.lexer.inlineTokens(J) };
      }
    }
  }
  codespan(e) {
    if (e.charCodeAt(0) !== 96)
      return;
    let t = this.rules.inline.code.exec(e);
    if (t) {
      let n = t[2].replace(this.rules.other.newLineCharGlobal, " "), r = this.rules.other.nonSpaceChar.test(n), s = this.rules.other.startingSpaceChar.test(n) && this.rules.other.endingSpaceChar.test(n);
      return r && s && (n = n.substring(1, n.length - 1)), { type: "codespan", raw: t[0], text: n };
    }
  }
  br(e) {
    let t = e.charCodeAt(0);
    if (t !== 32 && t !== 92 && t !== 10)
      return;
    let n = this.rules.inline.br.exec(e);
    if (n)
      return { type: "br", raw: n[0] };
  }
  del(e, t, n = "") {
    if (e.charCodeAt(0) !== 126)
      return;
    let r = this.rules.inline.delLDelim.exec(e);
    if (!r)
      return;
    if (!(r[1] || "") || !n || this.rules.inline.punctuation.exec(n)) {
      let o = [...r[0]].length - 1, i, a, p = o, u = this.rules.inline.delRDelim, d = he(this, t), k = t.length - e.length + o;
      if (d < k)
        return;
      t = t.slice(-1 * e.length + o);
      let g = d - k;
      for (u.lastIndex = 0;(r = u.exec(t)) !== null && !(r.index > g); ) {
        if (i = r[1] || r[2] || r[3] || r[4] || r[5] || r[6], !i || (a = [...i].length, a !== o))
          continue;
        if (r[3] || r[4]) {
          p += a;
          continue;
        }
        if (p -= a, p > 0)
          continue;
        a = Math.min(a, a + p);
        let c = [...r[0]][0].length, R = e.slice(0, o + r.index + c + a), x = R.slice(o, -o);
        return { type: "del", raw: R, text: x, tokens: this.lexer.inlineTokens(x) };
      }
    }
  }
  autolink(e) {
    if (e.charCodeAt(0) !== 60)
      return;
    let t = this.rules.inline.autolink.exec(e);
    if (t) {
      let n, r;
      return t[2] === "@" ? (n = t[1], r = "mailto:" + n) : (n = t[1], r = n), { type: "link", raw: t[0], text: n, href: r, autolink: true, tokens: [{ type: "text", raw: n, text: n }] };
    }
  }
  url(e) {
    let t;
    if (t = this.rules.inline.url.exec(e)) {
      let n, r;
      if (t[2] === "@")
        n = t[0], r = "mailto:" + n;
      else {
        let s;
        do
          s = t[0], t[0] = this.rules.inline._backpedal.exec(t[0])?.[0] ?? "";
        while (s !== t[0]);
        n = t[0], t[1] === "www." ? r = "http://" + t[0] : r = t[0];
      }
      return { type: "link", raw: t[0], text: n, href: r, autolink: true, tokens: [{ type: "text", raw: n, text: n }] };
    }
  }
  inlineText(e) {
    let t = this.rules.inline.text.exec(e);
    if (t) {
      let n = this.lexer.state.inRawBlock;
      return { type: "text", raw: t[0], text: n ? t[0] : Qe(t[0]), escaped: n };
    }
  }
};
var y = class l {
  tokens;
  options;
  state;
  inlineQueue;
  tokenizer;
  constructor(e) {
    this.tokens = [], this.tokens.links = Object.create(null), this.options = e || $, this.options.tokenizer = this.options.tokenizer || new C, this.tokenizer = this.options.tokenizer, this.tokenizer.options = this.options, this.tokenizer.lexer = this, this.inlineQueue = [], this.state = { inLink: false, inRawBlock: false, linkEmitted: false, linkParenPossible: true, top: true, inBlockquote: false };
    let t = { other: b, block: re.normal, inline: W.normal };
    this.options.pedantic ? (t.block = re.pedantic, t.inline = W.pedantic) : this.options.gfm && (t.block = re.gfm, this.options.breaks ? t.inline = W.breaks : t.inline = W.gfm), this.tokenizer.rules = t;
  }
  static get rules() {
    return { block: re, inline: W };
  }
  static lex(e, t) {
    return new l(t).lex(e);
  }
  static lexInline(e, t) {
    let n = new l(t);
    return e.includes("\r") && (e = e.replace(b.carriageReturn, `
`)), n.inlineTokens(e);
  }
  lex(e) {
    e = e.replace(b.carriageReturn, `
`), this.blockTokens(e, this.tokens);
    for (let t = 0;t < this.inlineQueue.length; t++) {
      let n = this.inlineQueue[t];
      this.state.inRawBlock = false, this.inlineTokens(n.src, n.tokens);
    }
    return this.inlineQueue = [], this.tokens;
  }
  blockTokens(e, t = [], n = false) {
    this.tokenizer.lexer = this;
    let r = this.state.lastToken;
    this.options.pedantic && (e = e.replace(b.tabCharGlobal, "    ").replace(b.spaceLine, ""));
    let s = 1 / 0, o, i = this.options.gfm && !this.options.pedantic && this.tokenizer.paragraph === C.prototype.paragraph;
    for (;e; ) {
      if (e.length < s)
        s = e.length;
      else {
        this.infiniteLoopError(e.charCodeAt(0));
        break;
      }
      this.state.lastToken = t.at(-1);
      let a;
      if (this.options.extensions?.block?.some((u) => (a = u.call({ lexer: this }, e, t)) ? (e = e.substring(a.raw.length), t.push(a), true) : false))
        continue;
      if (a = this.tokenizer.space(e)) {
        e = e.substring(a.raw.length);
        let u = t.at(-1);
        a.raw.length === 1 && u !== undefined ? u.raw += `
` : t.push(a);
        continue;
      }
      if (a = this.tokenizer.code(e)) {
        e = e.substring(a.raw.length);
        let u = t.at(-1);
        u?.type === "paragraph" || u?.type === "text" ? (u.raw += (u.raw.endsWith(`
`) ? "" : `
`) + a.raw, u.text += `
` + a.text, this.inlineQueue.at(-1).src = u.text) : t.push(a);
        continue;
      }
      if (a = this.tokenizer.fences(e)) {
        e = e.substring(a.raw.length), t.push(a);
        continue;
      }
      if (a = this.tokenizer.heading(e)) {
        e = e.substring(a.raw.length), t.push(a);
        continue;
      }
      if (a = this.tokenizer.hr(e)) {
        e = e.substring(a.raw.length), t.push(a);
        continue;
      }
      if (a = this.tokenizer.blockquote(e)) {
        e = e.substring(a.raw.length), t.push(a);
        continue;
      }
      if (a = this.tokenizer.list(e)) {
        e = e.substring(a.raw.length), t.push(a);
        continue;
      }
      if (a = this.tokenizer.html(e)) {
        e = e.substring(a.raw.length), t.push(a);
        continue;
      }
      if (a = this.tokenizer.def(e)) {
        e = e.substring(a.raw.length);
        let u = t.at(-1);
        u?.type === "paragraph" || u?.type === "text" ? (u.raw += (u.raw.endsWith(`
`) ? "" : `
`) + a.raw, u.text += `
` + a.raw, this.inlineQueue.at(-1).src = u.text) : (this.tokens.links[a.tag] || (this.tokens.links[a.tag] = { href: a.href, title: a.title }), t.push(a));
        continue;
      }
      if (a = this.tokenizer.table(e)) {
        e = e.substring(a.raw.length), t.push(a);
        continue;
      }
      if (a = this.tokenizer.lheading(e)) {
        e = e.substring(a.raw.length), t.push(a);
        continue;
      }
      let p = e;
      if (this.options.extensions?.startBlock) {
        let u = 1 / 0, d = e.slice(1), k;
        this.options.extensions.startBlock.forEach((g) => {
          k = g.call({ lexer: this }, d), typeof k == "number" && k >= 0 && (u = Math.min(u, k));
        }), u < 1 / 0 && u >= 0 && (p = e.substring(0, u + 1));
      }
      if (this.state.top && (a = this.tokenizer.paragraph(p))) {
        let u = t.at(-1);
        (n || u === o && i) && u?.type === "paragraph" ? (u.raw += (u.raw.endsWith(`
`) ? "" : `
`) + a.raw, u.text += `
` + a.text, this.inlineQueue.pop(), this.inlineQueue.at(-1).src = u.text, o = u) : (t.push(a), o = a), n = p.length !== e.length, e = e.substring(a.raw.length);
        continue;
      }
      if (a = this.tokenizer.text(e)) {
        e = e.substring(a.raw.length);
        let u = t.at(-1);
        u?.type === "text" ? (u.raw += (u.raw.endsWith(`
`) ? "" : `
`) + a.raw, u.text += `
` + a.text, this.inlineQueue.pop(), this.inlineQueue.at(-1).src = u.text) : t.push(a);
        continue;
      }
      if (e) {
        this.infiniteLoopError(e.charCodeAt(0));
        break;
      }
    }
    return this.state.top = true, this.state.lastToken = r, t;
  }
  inline(e, t = []) {
    return this.inlineQueue.push({ src: e, tokens: t }), t;
  }
  linkInText(e) {
    if (!e.includes("["))
      return false;
    let t = this.tokenizer.rules.inline.link;
    for (let n of e.matchAll(this.tokenizer.rules.inline.blockSkip))
      if (t.test(n[0]) && e.charAt(n.index - 1) !== "!")
        return true;
    for (let n of e.matchAll(this.tokenizer.rules.inline.reflinkSearch)) {
      let r = n[0], s = r.lastIndexOf("[");
      if (!(r.charAt(0) === "!" || !Object.hasOwn(this.tokens.links, K(r.slice(s + 1, -1), this.options.pedantic))) && !(s > 1 && this.linkInText(r.slice(1, s - 1))))
        return true;
    }
    return false;
  }
  inlineTokens(e, t = []) {
    this.tokenizer.lexer = this;
    let n = this.state.linkParenPossible;
    this.state.linkParenPossible = e.includes(")");
    try {
      return this.#t(e, t);
    } finally {
      this.state.linkParenPossible = n;
    }
  }
  #t(e, t) {
    let n = e.includes("*") || e.includes("_") || e.includes("~"), r = n || this.options.hooks?.emStrongMask || this.tokenizer.emStrong !== C.prototype.emStrong || this.tokenizer.del !== C.prototype.del ? this.#r(e) : e;
    if (!n)
      return this.#e(e, r, t);
    We(this.tokenizer, r);
    try {
      return this.#e(e, r, t);
    } finally {
      Ue(this.tokenizer);
    }
  }
  #e(e, t, n) {
    let r = false, s = "", o = 1 / 0;
    for (;e; ) {
      if (e.length < o)
        o = e.length;
      else {
        this.infiniteLoopError(e.charCodeAt(0));
        break;
      }
      r || (s = ""), r = false;
      let i;
      if (this.options.extensions?.inline?.some((u) => (i = u.call({ lexer: this }, e, n)) ? (e = e.substring(i.raw.length), n.push(i), true) : false))
        continue;
      if (i = this.tokenizer.escape(e)) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      if (i = this.tokenizer.tag(e)) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      if (i = this.tokenizer.link(e)) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      if (i = this.tokenizer.reflink(e, this.tokens.links)) {
        e = e.substring(i.raw.length);
        let u = n.at(-1);
        i.type === "text" && u?.type === "text" ? (u.raw += i.raw, u.text += i.text) : n.push(i);
        continue;
      }
      let a = e[0];
      if (a === "*" || a === "_") {
        let u = t.length - e.length;
        if (ce(this.tokenizer, t, a) <= u) {
          let k = 1;
          for (;k < e.length && e.charCodeAt(k) === a.charCodeAt(0); )
            k++;
          let g = e.substring(0, k), c = n.at(-1);
          c?.type === "text" && !c.escaped ? (c.raw += g, c.text += g) : n.push({ type: "text", raw: g, text: g, escaped: false }), e = e.substring(k), s = a, r = true;
          continue;
        }
      } else if (a === "~") {
        let u = t.length - e.length;
        if (he(this.tokenizer, t) <= u) {
          let k = 1;
          for (;k < e.length && e.charCodeAt(k) === 126; )
            k++;
          let g = e.substring(0, k), c = n.at(-1);
          c?.type === "text" && !c.escaped ? (c.raw += g, c.text += g) : n.push({ type: "text", raw: g, text: g, escaped: false }), e = e.substring(k), s = a, r = true;
          continue;
        }
      }
      if (i = this.tokenizer.emStrong(e, t, s)) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      if (i = this.tokenizer.codespan(e)) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      if (i = this.tokenizer.br(e)) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      if (i = this.tokenizer.del(e, t, s)) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      if (i = this.tokenizer.autolink(e)) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      if (!this.state.inLink && (i = this.tokenizer.url(e))) {
        e = e.substring(i.raw.length), n.push(i);
        continue;
      }
      let p = e;
      if (this.options.extensions?.startInline) {
        let u = 1 / 0, d = e.slice(1), k;
        this.options.extensions.startInline.forEach((g) => {
          k = g.call({ lexer: this }, d), typeof k == "number" && k >= 0 && (u = Math.min(u, k));
        }), u < 1 / 0 && u >= 0 && (p = e.substring(0, u + 1));
      }
      if (i = this.tokenizer.inlineText(p)) {
        e = e.substring(i.raw.length), i.raw.slice(-1) !== "_" && (s = i.raw.slice(-1)), r = true;
        let u = n.at(-1);
        u?.type === "text" ? (u.raw += i.raw, u.text += i.text) : n.push(i);
        continue;
      }
      if (e) {
        this.infiniteLoopError(e.charCodeAt(0));
        break;
      }
    }
    return n;
  }
  #n(e) {
    let { blockSkip: t, tag: n, autolink: r } = this.tokenizer.rules.inline, s = "", o = 0, i;
    for (t.lastIndex = 0;i = t.exec(e); ) {
      let a = i.index + (i[2] ? i[2].length : 0), p = i.index + i[0].length;
      if (e.charAt(a) === "<") {
        let u = e.slice(a), d = n.exec(u) || r.exec(u);
        if (!d) {
          t.lastIndex = a + 1;
          continue;
        }
        p = a + d[0].length, t.lastIndex = p;
      }
      s += e.slice(o, a) + "[" + "a".repeat(p - a - 2) + "]", o = p;
    }
    return s + e.slice(o);
  }
  #r(e) {
    let t = e;
    if (this.tokens.links && e.includes("[")) {
      let n = this.tokenizer.rules.inline.reflinkSearch, r = (s) => {
        let o = s.lastIndexOf("[");
        if (!Object.hasOwn(this.tokens.links, K(s.slice(o + 1, -1), this.options.pedantic)))
          return s;
        if (o > 1 && s.charAt(0) !== "!") {
          let i = s.slice(1, o - 1);
          if (this.linkInText(i))
            return "[" + i.replace(n, r) + "][" + "a".repeat(s.length - o - 2) + "]";
        }
        return "[" + "a".repeat(s.length - 2) + "]";
      };
      t = t.replace(n, r);
    }
    return t = t.replace(this.tokenizer.rules.inline.anyPunctuationOutsideCode, (n, r, s) => s ? "+".repeat(n.length) : r ? r + n.slice(r.length, -r.length).replace(/`/g, "+") + r : n), t = this.#n(t), t = this.options.hooks?.emStrongMask?.call({ lexer: this }, t) ?? t, t;
  }
  infiniteLoopError(e) {
    let t = "Infinite loop on byte: " + e;
    if (this.options.silent)
      console.error(t);
    else
      throw new Error(t);
  }
};
function _e(l, e = false) {
  let t;
  for (let n = 0;n < l.length; n++) {
    let r = l[n], s = r;
    if (r.type === "codespan" || r.type === "escape" || e && r.type === "text") {
      let o = P(r.text, true);
      o !== r.text && (s = { ...r, text: o });
    } else if (r.type === "link" && r.autolink) {
      let o = P(r.text, true), i = r.tokens, a = i && (i.length === 1 && i[0].type === "text" && i[0].text === r.text ? o !== r.text ? [{ ...i[0], text: o }] : i : _e(i, true));
      (o !== r.text || a !== i) && (s = a !== i ? { ...r, text: o, tokens: a } : { ...r, text: o });
    } else if ("tokens" in r && r.tokens) {
      let o = _e(r.tokens, e);
      o !== r.tokens && (s = { ...r, tokens: o });
    }
    s !== r ? (t || (t = l.slice(0, n)), t.push(s)) : t && t.push(r);
  }
  return t || l;
}
var M = class {
  options;
  parser;
  constructor(e) {
    this.options = e || $;
  }
  space(e) {
    return "";
  }
  code({ text: e, lang: t, escaped: n }) {
    let r = (t || "").trim().match(b.notSpaceStart)?.[0], s = e ? e.replace(b.endingNewline, "") + `
` : "";
    return r ? '<pre><code class="language-' + P(r) + '">' + (n ? s : P(s, true)) + `</code></pre>
` : "<pre><code>" + (n ? s : P(s, true)) + `</code></pre>
`;
  }
  blockquote({ tokens: e }) {
    return `<blockquote>
${this.parser.parse(e)}</blockquote>
`;
  }
  html({ text: e }) {
    return e;
  }
  def(e) {
    return "";
  }
  heading({ tokens: e, depth: t }) {
    return `<h${t}>${this.parser.parseInline(e)}</h${t}>
`;
  }
  hr(e) {
    return `<hr>
`;
  }
  list(e) {
    let { ordered: t, start: n } = e, r = "";
    for (let i = 0;i < e.items.length; i++) {
      let a = e.items[i];
      r += this.listitem(a);
    }
    let s = t ? "ol" : "ul", o = t && n !== 1 ? ' start="' + n + '"' : "";
    return "<" + s + o + `>
` + r + "</" + s + `>
`;
  }
  listitem(e) {
    return `<li>${this.parser.parse(e.tokens)}</li>
`;
  }
  checkbox({ checked: e }) {
    return "<input " + (e ? 'checked="" ' : "") + 'disabled="" type="checkbox"> ';
  }
  paragraph({ tokens: e }) {
    return `<p>${this.parser.parseInline(e)}</p>
`;
  }
  table(e) {
    let t = "", n = "";
    for (let s = 0;s < e.header.length; s++)
      n += this.tablecell(e.header[s]);
    t += this.tablerow({ text: n });
    let r = "";
    for (let s = 0;s < e.rows.length; s++) {
      let o = e.rows[s];
      n = "";
      for (let i = 0;i < o.length; i++)
        n += this.tablecell(o[i]);
      r += this.tablerow({ text: n });
    }
    return r && (r = `<tbody>${r}</tbody>`), `<table>
<thead>
` + t + `</thead>
` + r + `</table>
`;
  }
  tablerow({ text: e }) {
    return `<tr>
${e}</tr>
`;
  }
  tablecell(e) {
    let t = this.parser.parseInline(e.tokens), n = e.header ? "th" : "td";
    return (e.align ? `<${n} align="${e.align}">` : `<${n}>`) + t + `</${n}>
`;
  }
  strong({ tokens: e }) {
    return `<strong>${this.parser.parseInline(e)}</strong>`;
  }
  em({ tokens: e }) {
    return `<em>${this.parser.parseInline(e)}</em>`;
  }
  codespan({ text: e }) {
    return `<code>${P(e, true)}</code>`;
  }
  br(e) {
    return "<br>";
  }
  del({ tokens: e }) {
    return `<del>${this.parser.parseInline(e)}</del>`;
  }
  link({ href: e, title: t, text: n, tokens: r, autolink: s }) {
    let o = s ? P(n, true) : this.parser.parseInline(r), i = we(e);
    if (i === null)
      return o;
    e = P(i, s);
    let a = '<a href="' + e + '"';
    return t && (a += ' title="' + P(t) + '"'), a += ">" + o + "</a>", a;
  }
  image({ href: e, title: t, text: n, tokens: r }) {
    r && (n = this.parser.parseInline(_e(r), this.parser.textRenderer));
    let s = we(e);
    if (s === null)
      return P(n);
    e = s;
    let o = `<img src="${P(e)}" alt="${P(n)}"`;
    return t && (o += ` title="${P(t)}"`), o += ">", o;
  }
  text(e) {
    return "tokens" in e && e.tokens ? this.parser.parseInline(e.tokens) : "escaped" in e && e.escaped ? e.text : P(e.text);
  }
};
var q = class {
  parser;
  strong({ text: e, tokens: t }) {
    return t ? this.parser.parseInline(t, this) : e;
  }
  em({ text: e, tokens: t }) {
    return t ? this.parser.parseInline(t, this) : e;
  }
  codespan({ text: e }) {
    return e;
  }
  del({ text: e, tokens: t }) {
    return t ? this.parser.parseInline(t, this) : e;
  }
  html({ text: e }) {
    return e;
  }
  text({ text: e }) {
    return e;
  }
  link({ text: e, tokens: t }) {
    return t ? this.parser.parseInline(t, this) : e;
  }
  image({ text: e, tokens: t }) {
    return t ? this.parser.parseInline(t, this) : e;
  }
  br() {
    return `
`;
  }
  checkbox({ raw: e }) {
    return e;
  }
};
var S = class l {
  options;
  renderer;
  textRenderer;
  constructor(e) {
    this.options = e || $, this.options.renderer = this.options.renderer || new M, this.renderer = this.options.renderer, this.renderer.options = this.options, this.renderer.parser = this, this.textRenderer = new q, this.textRenderer.parser = this;
  }
  static parse(e, t) {
    return new l(t).parse(e);
  }
  static parseInline(e, t) {
    return new l(t).parseInline(e);
  }
  parse(e) {
    this.renderer.parser = this;
    let t = "";
    for (let n = 0;n < e.length; n++) {
      let r = e[n], s = this.options.extensions?.renderers;
      if (s && Object.hasOwn(s, r.type) && s[r.type]) {
        let i = r, a = s[i.type].call({ parser: this }, i);
        if (a !== false || !["space", "hr", "heading", "code", "table", "blockquote", "list", "checkbox", "html", "def", "paragraph", "text"].includes(i.type)) {
          t += a === false ? "" : a ?? "";
          continue;
        }
      }
      let o = r;
      switch (o.type) {
        case "space": {
          t += this.renderer.space(o);
          break;
        }
        case "hr": {
          t += this.renderer.hr(o);
          break;
        }
        case "heading": {
          t += this.renderer.heading(o);
          break;
        }
        case "code": {
          t += this.renderer.code(o);
          break;
        }
        case "table": {
          t += this.renderer.table(o);
          break;
        }
        case "blockquote": {
          t += this.renderer.blockquote(o);
          break;
        }
        case "list": {
          t += this.renderer.list(o);
          break;
        }
        case "checkbox": {
          t += this.renderer.checkbox(o);
          break;
        }
        case "html": {
          t += this.renderer.html(o);
          break;
        }
        case "def": {
          t += this.renderer.def(o);
          break;
        }
        case "paragraph": {
          t += this.renderer.paragraph(o);
          break;
        }
        case "text": {
          t += this.renderer.text(o);
          break;
        }
        default: {
          let i = 'Token with "' + o.type + '" type was not found.';
          if (this.options.silent)
            return console.error(i), "";
          throw new Error(i);
        }
      }
    }
    return t;
  }
  parseInline(e, t = this.renderer) {
    this.renderer.parser = this;
    let n = "";
    for (let r = 0;r < e.length; r++) {
      let s = e[r], o = this.options.extensions?.renderers;
      if (o && Object.hasOwn(o, s.type) && o[s.type]) {
        let a = o[s.type].call({ parser: this }, s);
        if (a !== false || !["escape", "html", "link", "image", "checkbox", "strong", "em", "codespan", "br", "del", "text"].includes(s.type)) {
          n += a === false ? "" : a ?? "";
          continue;
        }
      }
      let i = s;
      switch (i.type) {
        case "escape": {
          n += t.text(i);
          break;
        }
        case "html": {
          n += t.html(i);
          break;
        }
        case "link": {
          n += t.link(i);
          break;
        }
        case "image": {
          n += t.image(i);
          break;
        }
        case "checkbox": {
          n += t.checkbox(i);
          break;
        }
        case "strong": {
          n += t.strong(i);
          break;
        }
        case "em": {
          n += t.em(i);
          break;
        }
        case "codespan": {
          n += t.codespan(i);
          break;
        }
        case "br": {
          n += t.br(i);
          break;
        }
        case "del": {
          n += t.del(i);
          break;
        }
        case "text": {
          n += t.text(i);
          break;
        }
        default: {
          let a = 'Token with "' + i.type + '" type was not found.';
          if (this.options.silent)
            return console.error(a), "";
          throw new Error(a);
        }
      }
    }
    return n;
  }
};
var B = class {
  options;
  block;
  constructor(e) {
    this.options = e || $;
  }
  static passThroughHooks = new Set(["preprocess", "postprocess", "processAllTokens", "emStrongMask"]);
  static passThroughHooksRespectAsync = new Set(["preprocess", "postprocess", "processAllTokens"]);
  preprocess(e) {
    return e;
  }
  postprocess(e) {
    return e;
  }
  processAllTokens(e) {
    return e;
  }
  emStrongMask(e) {
    return e;
  }
  provideLexer(e = this.block) {
    return e ? y.lex : y.lexInline;
  }
  provideParser(e = this.block) {
    return e ? S.parse : S.parseInline;
  }
};
function v(l, e) {
  if (Array.isArray(e))
    for (let t = 0;t < e.length; t++)
      l.push(e[t]);
  else
    l.push(e);
}
var se = class {
  defaults = G();
  options = this.setOptions;
  parse = this.parseMarkdown(true);
  parseInline = this.parseMarkdown(false);
  Parser = S;
  Renderer = M;
  TextRenderer = q;
  Lexer = y;
  Tokenizer = C;
  Hooks = B;
  constructor(...e) {
    this.use(...e);
  }
  walkTokens(e, t) {
    let n = [];
    for (let r of e)
      switch (v(n, t.call(this, r)), r.type) {
        case "table": {
          let s = r;
          for (let o of s.header)
            v(n, this.walkTokens(o.tokens, t));
          for (let o of s.rows)
            for (let i of o)
              v(n, this.walkTokens(i.tokens, t));
          break;
        }
        case "list": {
          let s = r;
          v(n, this.walkTokens(s.items, t));
          break;
        }
        default: {
          let s = r;
          this.defaults.extensions?.childTokens?.[s.type] ? this.defaults.extensions.childTokens[s.type].forEach((o) => {
            if (s[o]) {
              let i = s[o].flat(1 / 0);
              v(n, this.walkTokens(i, t));
            }
          }) : s.tokens && v(n, this.walkTokens(s.tokens, t));
        }
      }
    return n;
  }
  use(...e) {
    let t = this.defaults.extensions || { renderers: Object.create(null), childTokens: Object.create(null) };
    return e.forEach((n) => {
      let r = { ...n };
      if (r.async = this.defaults.async || r.async || false, n.extensions && (n.extensions.forEach((s) => {
        if (!s.name)
          throw new Error("extension name required");
        if ("renderer" in s && s.renderer) {
          let o = s.renderer, i = t.renderers[s.name];
          i ? t.renderers[s.name] = function(...a) {
            let p = o.apply(this, a);
            return p === false && (p = i.apply(this, a)), p;
          } : t.renderers[s.name] = o;
        }
        if ("tokenizer" in s && s.tokenizer) {
          if (!s.level || s.level !== "block" && s.level !== "inline")
            throw new Error("extension level must be 'block' or 'inline'");
          let o = t[s.level];
          o ? o.unshift(s.tokenizer) : t[s.level] = [s.tokenizer], s.start && (s.level === "block" ? t.startBlock ? t.startBlock.push(s.start) : t.startBlock = [s.start] : s.level === "inline" && (t.startInline ? t.startInline.push(s.start) : t.startInline = [s.start]));
        }
        "childTokens" in s && s.childTokens && (t.childTokens[s.name] = s.childTokens);
      }), r.extensions = t), n.renderer) {
        let s = this.defaults.renderer || new M(this.defaults);
        for (let o in n.renderer) {
          if (!(o in s))
            throw new Error(`renderer '${o}' does not exist`);
          if (["options", "parser"].includes(o))
            continue;
          let i = o, a = n.renderer[i];
          if (a === undefined)
            continue;
          let p = s[i];
          s[i] = (...u) => {
            let d = a.apply(s, u);
            return d === false && (d = p.apply(s, u)), d === false ? "" : d ?? "";
          };
        }
        r.renderer = s;
      }
      if (n.tokenizer) {
        let s = this.defaults.tokenizer || new C(this.defaults);
        for (let o in n.tokenizer) {
          if (!(o in s))
            throw new Error(`tokenizer '${o}' does not exist`);
          if (["options", "rules", "lexer"].includes(o))
            continue;
          let i = o, a = n.tokenizer[i];
          if (a === undefined)
            continue;
          let p = s[i];
          s[i] = (...u) => {
            let d = a.apply(s, u);
            return d === false && (d = p.apply(s, u)), d;
          };
        }
        r.tokenizer = s;
      }
      if (n.hooks) {
        let s = this.defaults.hooks || new B;
        for (let o in n.hooks) {
          if (!(o in s))
            throw new Error(`hook '${o}' does not exist`);
          if (["options", "block"].includes(o))
            continue;
          let i = o, a = n.hooks[i];
          if (a === undefined)
            continue;
          let p = s[i];
          B.passThroughHooks.has(o) ? s[i] = (u) => {
            if (s.options.async && B.passThroughHooksRespectAsync.has(o))
              return (async () => {
                let k = await a.call(s, u);
                return p.call(s, k);
              })();
            let d = a.call(s, u);
            return p.call(s, d);
          } : s[i] = (...u) => {
            if (s.options.async)
              return (async () => {
                let k = await a.apply(s, u);
                return k === false && (k = await p.apply(s, u)), k;
              })();
            let d = a.apply(s, u);
            return d === false && (d = p.apply(s, u)), d;
          };
        }
        r.hooks = s;
      }
      if (n.walkTokens) {
        let s = this.defaults.walkTokens, o = n.walkTokens;
        r.walkTokens = function(i) {
          let a = [];
          return v(a, o.call(this, i)), s && v(a, s.call(this, i)), a;
        };
      }
      this.defaults = { ...this.defaults, ...r };
    }), this;
  }
  setOptions(e) {
    return this.defaults = { ...this.defaults, ...e }, this;
  }
  lexer(e, t) {
    return y.lex(e, t ?? this.defaults);
  }
  parser(e, t) {
    return S.parse(e, t ?? this.defaults);
  }
  parseMarkdown(e) {
    return (n, r) => {
      let s = { ...r }, o = { ...this.defaults, ...s }, i = this.onError(!!o.silent, !!o.async);
      if (this.defaults.async === true && s.async === false)
        return i(new Error("marked(): The async option was set to true by an extension. Remove async: false from the parse options object to return a Promise."));
      if (typeof n > "u" || n === null)
        return i(new Error("marked(): input parameter is undefined or null"));
      if (typeof n != "string")
        return i(new Error("marked(): input parameter is of type " + Object.prototype.toString.call(n) + ", string expected"));
      if (o.hooks && (o.hooks.options = o, o.hooks.block = e), o.async)
        return (async () => {
          let a = o.hooks ? await o.hooks.preprocess(n) : n, u = await (o.hooks ? await o.hooks.provideLexer(e) : e ? y.lex : y.lexInline)(a, o), d = o.hooks ? await o.hooks.processAllTokens(u) : u;
          o.walkTokens && await Promise.all(this.walkTokens(d, o.walkTokens));
          let g = await (o.hooks ? await o.hooks.provideParser(e) : e ? S.parse : S.parseInline)(d, o);
          return o.hooks ? await o.hooks.postprocess(g) : g;
        })().catch(i);
      try {
        o.hooks && (n = o.hooks.preprocess(n));
        let p = (o.hooks ? o.hooks.provideLexer(e) : e ? y.lex : y.lexInline)(n, o);
        o.hooks && (p = o.hooks.processAllTokens(p)), o.walkTokens && this.walkTokens(p, o.walkTokens);
        let d = (o.hooks ? o.hooks.provideParser(e) : e ? S.parse : S.parseInline)(p, o);
        return o.hooks && (d = o.hooks.postprocess(d)), d;
      } catch (a) {
        return i(a);
      }
    };
  }
  onError(e, t) {
    return (n) => {
      let r = n instanceof Error ? n : new Error(String(n));
      if (r.message += `
Please report this to https://github.com/markedjs/marked.`, e) {
        let s = "<p>An error occurred:</p><pre>" + P(r.message + "", true) + "</pre>";
        return t ? Promise.resolve(s) : s;
      }
      if (t)
        return Promise.reject(r);
      throw r;
    };
  }
};
var F = new se;
function O(l, e) {
  return F.parse(l, e);
}
function sn(l, e) {
  return F.parseInline(l, e);
}
O.options = O.setOptions = function(l) {
  return F.setOptions(l), O.defaults = F.defaults, ge(O.defaults), O;
};
O.getDefaults = G;
O.defaults = $;
function on(...l) {
  return F.use(...l), O.defaults = F.defaults, ge(O.defaults), O;
}
O.use = on;
O.walkTokens = function(l, e) {
  return F.walkTokens(l, e);
};
O.parseInline = sn;
O.Parser = S;
O.parser = S.parse;
O.Renderer = M;
O.TextRenderer = q;
O.Lexer = y;
O.lexer = y.lex;
O.Tokenizer = C;
O.Hooks = B;
O.parse = O;
var Xn = O.options;
var Vn = O.setOptions;
var Jn = O.walkTokens;
var Yn = O.parseInline;
var tr = S.parse;
var nr = y.lex;

// web/markdown.ts
var OPTIONS = { gfm: true };
function normalizeUrl(url) {
  return url.replace(/[\u0000-\u0020\u007f]/g, "");
}
function safeHref(url) {
  const normalized = normalizeUrl(url);
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(normalized);
  if (scheme && !["http", "https", "mailto"].includes((scheme[1] ?? "").toLowerCase())) {
    return null;
  }
  return url.trim();
}
function fileUrl(path) {
  return "/files/" + path.split("/").map(encodeURIComponent).join("/");
}
function safeImageSrc(url) {
  const trimmed = url.trim();
  if (!trimmed.startsWith("/files/") || /[?#\\\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  let segments;
  try {
    segments = trimmed.slice("/files/".length).split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
  const invalid = (segment) => segment === "" || segment === "." || segment === ".." || /[/\u0000-\u001f\u007f]/.test(segment);
  return segments.some(invalid) ? null : fileUrl(segments.join("/"));
}
var entities = new Map;
function decodeEntities(text) {
  return text.replace(/&[a-zA-Z][a-zA-Z0-9]{1,31};/g, (reference) => {
    let decoded = entities.get(reference);
    if (decoded === undefined) {
      decoded = new DOMParser().parseFromString(reference, "text/html").body.textContent ?? "";
      entities.set(reference, decoded);
    }
    return decoded;
  });
}
function el(tag, children = []) {
  const node = document.createElement(tag);
  node.append(...children);
  return node;
}
function plainText(tokens) {
  return tokens.map((input) => {
    const token = input;
    if (token.tokens)
      return plainText(token.tokens);
    if (token.type === "text" || token.type === "escape")
      return decodeEntities(token.text);
    return token.type === "br" ? " " : token.text ?? "";
  }).join("");
}
function renderInline(tokens) {
  const fragment = document.createDocumentFragment();
  for (const token of tokens ?? []) {
    fragment.append(inlineNode(token));
  }
  return fragment;
}
function inlineNode(input) {
  const token = input;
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
    case "checkbox":
      return "";
    default: {
      const generic = input;
      return generic.raw ?? generic.text ?? "";
    }
  }
}
function link(token) {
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
function image(token) {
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
function renderBlocks(tokens) {
  const fragment = document.createDocumentFragment();
  for (const token of tokens) {
    const node = blockNode(token);
    if (node) {
      fragment.append(node);
    }
  }
  return fragment;
}
function blockNode(input) {
  const token = input;
  switch (token.type) {
    case "heading":
      return el(`h${token.depth}`, [renderInline(token.tokens)]);
    case "paragraph":
      return el("p", [renderInline(token.tokens)]);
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
      if (token.codeBlockStyle !== "indented" && text.endsWith(`
`)) {
        text = text.slice(0, -1);
      }
      const code = el("code", [text]);
      if (text === "" || text.endsWith(`
`)) {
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
      return null;
  }
}
function list(token) {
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
function checkbox(checked) {
  const input = el("input");
  input.type = "checkbox";
  input.contentEditable = "false";
  input.defaultChecked = Boolean(checked);
  return input;
}
var ALIGNMENTS = new Set(["left", "center", "right"]);
function tableCell(tag, cell, align) {
  const node = el(tag, [renderInline(cell.tokens)]);
  if (align && ALIGNMENTS.has(align)) {
    node.dataset.align = align;
  }
  return node;
}
function table(token) {
  const head = el("tr", token.header.map((cell, i) => tableCell("th", cell, token.align[i])));
  const rows = token.rows.map((row) => el("tr", row.map((cell, i) => tableCell("td", cell, token.align[i]))));
  const node = el("table", [el("thead", [head])]);
  if (rows.length > 0) {
    node.append(el("tbody", rows));
  }
  return node;
}
function renderMarkdown(source) {
  return renderBlocks(y.lex(source, OPTIONS));
}

// web/serialize.ts
var BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "HR",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
  "MAIN",
  "ASIDE",
  "NAV",
  "FIGURE",
  "TABLE"
]);
var WORD = /[\p{L}\p{N}]/u;
var ZERO_WIDTH = /\u200b/g;
function isBlock(node) {
  return node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(node.tagName);
}
function inlineKind(node) {
  if (node.nodeType === Node.TEXT_NODE)
    return "text";
  if (node.nodeType !== Node.ELEMENT_NODE)
    return null;
  switch (node.tagName) {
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
function cleanText(text) {
  return text.replace(ZERO_WIDTH, "").replace(/\u00a0/g, " ");
}
function escapeText(text, before, after, inLabel) {
  let out = "";
  for (let i = 0;i < text.length; i++) {
    const char = text.charAt(i);
    const prev = i > 0 ? text.charAt(i - 1) : before;
    const next = i + 1 < text.length ? text.charAt(i + 1) : after;
    if (char === "\\" || char === "*" || char === "`" || char === "~") {
      out += "\\" + char;
    } else if (char === "[" || char === "]") {
      out += inLabel || char === "]" && next === "(" ? "\\" + char : char;
    } else if (char === "_") {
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
function inlineCode(text) {
  const code = cleanText(text).replace(/\n/g, " ");
  if (code === "")
    return "";
  let longest = 0;
  for (const run of code.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  const fence = "`".repeat(longest + 1);
  const pad = code.trim() !== "" && (code.startsWith("`") || code.endsWith("`") || code.startsWith(" ") && code.endsWith(" "));
  return pad ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`;
}
function escapeDestination(url) {
  if (/[ \t]/.test(url) && !/[<>\n\\]/.test(url)) {
    return `<${url}>`;
  }
  return url.replace(/[\\()]/g, (char) => "\\" + char).replace(/[\s<>]/g, (char) => encodeURIComponent(char));
}
function escapeTitle(title) {
  return title.replace(/[\\"]/g, (char) => "\\" + char);
}
function escapeLabel(text) {
  return text.replace(/[\\[\]]/g, (char) => "\\" + char);
}
function firstChar(node) {
  return cleanText(node?.textContent ?? "").charAt(0);
}
function coalesce(nodes) {
  const groups = [];
  for (const node of nodes) {
    const kind = inlineKind(node);
    if (kind === null)
      continue;
    if (kind === "text" && cleanText(node.data) === "" && node.data !== "") {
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
function childrenOf(group) {
  return group.nodes.flatMap((node) => [...node.childNodes]);
}
function wrap(inner, delimiter) {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  if (match[2] === "")
    return inner;
  return `${match[1]}${delimiter}${match[2]}${delimiter}${match[3]}`;
}
function serializeInline(nodes, out = { text: "" }, after = "", inLabel = false) {
  const groups = coalesce(nodes);
  for (const [g, group] of groups.entries()) {
    const before = out.text.slice(-1);
    const next = g + 1 < groups.length ? firstChar(groups[g + 1]?.nodes[0]) : after;
    switch (group.kind) {
      case "text":
        out.text += escapeText(cleanText(group.nodes.map((node) => node.data).join("")), before, next, inLabel);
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
        const delimiter = WORD.test(before) || WORD.test(next) ? "*" : "_";
        out.text += wrap(inner, delimiter);
        break;
      }
      case "code":
        out.text += inlineCode(group.nodes.map((node) => node.textContent).join(""));
        break;
      case "link": {
        const link = group.nodes[0];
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
        const image = group.nodes[0];
        const src = image.getAttribute("src");
        if (!src)
          break;
        const title = image.getAttribute("title");
        const alt = escapeLabel(image.getAttribute("alt") ?? "");
        out.text += `![${alt}](${escapeDestination(src)}${title ? ` "${escapeTitle(title)}"` : ""})`;
        break;
      }
      case "break":
        out.text += "\\\n";
        break;
      default:
        serializeInline([...group.nodes[0]?.childNodes ?? []], out, next, inLabel);
    }
  }
  return out;
}
var DELIMITER_ROW = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
function escapeLineStart(line) {
  if (/^(?:#{1,6}(?:[ \t]|$)|[-+](?:[ \t]|$)|-+[ \t]*$|=+[ \t]*$|~{3,}|>)/.test(line) || DELIMITER_ROW.test(line)) {
    return "\\" + line;
  }
  return line.replace(/^(\d{1,9})([.)])/, "$1\\$2");
}
function endsWithBreak(line) {
  return /(?:^|[^\\])(?:\\\\)*\\$/.test(line);
}
function inlineText(nodes) {
  const lines = serializeInline(nodes).text.split(`
`).map((line) => line.trim()).filter((line) => line !== "").map(escapeLineStart);
  const last = lines.length - 1;
  const tail = lines[last];
  if (tail !== undefined && endsWithBreak(tail)) {
    lines[last] = tail.slice(0, -1).trimEnd();
    if (lines[last] === "")
      lines.pop();
  }
  return lines.join(`
`);
}
function oneLine(nodes) {
  return inlineText(nodes).split(`
`).map((line) => endsWithBreak(line) ? line.slice(0, -1).trimEnd() : line).join(" ");
}
function headingText(nodes) {
  const text = oneLine(nodes);
  return text.endsWith("#") ? text.slice(0, -1) + "\\#" : text;
}
function codeText(node) {
  let text = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.data;
    } else if (child.nodeName === "BR") {
      text += `
`;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const inner = codeText(child);
      text += isBlock(child) && !inner.endsWith(`
`) ? inner + `
` : inner;
    }
  }
  return text;
}
function codeBlockText(pre) {
  let last = pre;
  while (last.lastChild)
    last = last.lastChild;
  return codeText(pre).replace(ZERO_WIDTH, "").replace(last.nodeName === "BR" ? /\n$/ : /$^/, "");
}
function codeBlock(pre) {
  const code = pre.querySelector("code");
  const text = codeBlockText(pre);
  const language = code?.dataset.language ?? "";
  const longest = Math.max(0, ...(text.match(/^ {0,3}(`{3,}|~{3,})/gm) ?? []).map((run) => run.trim().length));
  const marker = language.includes("`") ? "~" : "`";
  const fence = marker.repeat(Math.max(3, longest + 1));
  return `${fence}${language}
${text === "" ? "" : text + `
`}${fence}`;
}
function indent(text, first, rest) {
  return text.split(`
`).map((line, index) => line === "" ? "" : (index === 0 ? first : rest) + line).join(`
`);
}
function isCheckbox(node) {
  return node?.nodeName === "INPUT" && node.type === "checkbox";
}
function listBlock(list, marker) {
  const ordered = list.tagName === "OL";
  const start = Number(list.getAttribute("start") ?? 1);
  let number = Number.isInteger(start) && start >= 0 ? start : 1;
  const items = [];
  for (const child of list.childNodes) {
    if (child.nodeName === "LI") {
      items.push([...child.childNodes]);
    } else if (child.nodeName === "UL" || child.nodeName === "OL") {
      if (items.length === 0)
        items.push([]);
      items[items.length - 1]?.push(child);
    } else if (child.nodeType === Node.TEXT_NODE ? cleanText(child.data).trim() !== "" : child.nodeType === Node.ELEMENT_NODE) {
      items.push([child]);
    }
  }
  const loose = items.some((nodes) => nodes.some((node) => node.nodeName === "P"));
  const out = [];
  for (const nodes of items) {
    const prefix = ordered ? `${number++}${marker} ` : `${marker} `;
    const first = nodes.findIndex((node) => node.nodeType !== Node.TEXT_NODE || cleanText(node.data).trim() !== "");
    const task = isCheckbox(nodes[first]) ? nodes.splice(first, 1)[0] : null;
    let body = blocksOf(nodes).join(loose ? `

` : `
`);
    if (task) {
      body = `[${task.checked ? "x" : " "}]${body === "" ? "" : " " + body}`;
    } else if (/^\[[ xX]\](?:[ \t]|$)/.test(body)) {
      body = "\\" + body;
    }
    out.push(body === "" ? prefix.trimEnd() : indent(body, prefix, " ".repeat(prefix.length)));
  }
  return out.join(loose ? `

` : `
`);
}
function tableCell2(cell) {
  return cell ? oneLine([...cell.childNodes]).replace(/\|/g, "\\|") : "";
}
var DELIMITERS = { left: ":--", center: ":-:", right: "--:" };
function tableBlock(table) {
  const rows = [...table.querySelectorAll("tr")].filter((row) => row.closest("table") === table).map((row) => [...row.children].filter((cell) => cell.nodeName === "TH" || cell.nodeName === "TD")).filter((cells) => cells.length > 0);
  if (rows.length === 0)
    return "";
  const [head = [], ...body] = rows;
  const line = (cells) => `| ${cells.join(" | ")} |`;
  const fit = (cells) => Array.from({ length: head.length }, (_, i) => tableCell2(cells[i]));
  return [
    line(fit(head)),
    line(head.map((cell) => DELIMITERS[cell.dataset.align ?? ""] ?? "---")),
    ...body.map((cells) => line(fit(cells)))
  ].join(`
`);
}
function blockOf(node, alternate) {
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
      const body = blocksOf([...node.childNodes]).join(`

`);
      return body === "" ? "" : body.split(`
`).map((line) => line === "" ? ">" : `> ${line}`).join(`
`);
    }
    case "UL":
    case "OL":
      return listBlock(node, node.tagName === "UL" ? alternate ? "*" : "-" : alternate ? ")" : ".");
    case "P":
      return inlineText([...node.childNodes]);
    case "TABLE":
      return tableBlock(node);
    default:
      return blocksOf([...node.childNodes]).join(`

`);
  }
}
function blocksOf(nodes) {
  const blocks = [];
  let run = [];
  let previousList = null;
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
function serializeMarkdown(root) {
  const blocks = blocksOf([...root.childNodes]);
  return blocks.length === 0 ? "" : blocks.join(`

`) + `
`;
}

// web/slash.ts
var SLASH_COMMANDS = [
  { id: "p", label: "Text", aliases: ["paragraph", "plain"] },
  { id: "h1", label: "Heading 1", hint: "#", aliases: ["h1", "title"] },
  { id: "h2", label: "Heading 2", hint: "##", aliases: ["h2"] },
  { id: "h3", label: "Heading 3", hint: "###", aliases: ["h3"] },
  { id: "h4", label: "Heading 4", hint: "####", aliases: ["h4"] },
  { id: "h5", label: "Heading 5", hint: "#####", aliases: ["h5"] },
  { id: "h6", label: "Heading 6", hint: "######", aliases: ["h6"] },
  { id: "ul", label: "Bulleted list", hint: "-", aliases: ["ul", "bullet", "unordered"] },
  { id: "ol", label: "Numbered list", hint: "1.", aliases: ["ol", "ordered", "number"] },
  { id: "task", label: "To-do list", hint: "[ ]", aliases: ["todo", "task", "checkbox", "check"] },
  { id: "quote", label: "Quote", hint: ">", aliases: ["blockquote", "citation"] },
  { id: "codeblock", label: "Code block", hint: "```", aliases: ["pre", "snippet"] },
  { id: "table", label: "Table", aliases: ["grid"] },
  { id: "rule", label: "Divider", hint: "---", aliases: ["hr", "line", "separator", "rule"] },
  { id: "image", label: "Image", aliases: ["img", "picture", "photo", "upload"] }
];
function matchCommands(query) {
  const q = query.trim().toLowerCase();
  if (q === "")
    return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter((command) => command.label.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)) || command.label.toLowerCase().startsWith(q) || command.aliases.some((alias) => alias.startsWith(q)));
}
function createSlashMenu(root, onChoose) {
  let node = null;
  let commands = [];
  let index = 0;
  function render(node) {
    node.replaceChildren();
    if (commands.length === 0) {
      const empty = document.createElement("div");
      empty.className = "slash-menu-empty";
      empty.textContent = "No results";
      node.append(empty);
      root.removeAttribute("aria-activedescendant");
      return;
    }
    commands.forEach((command, i) => {
      const item = document.createElement("div");
      item.className = "slash-menu-item";
      item.id = `slash-command-${command.id}`;
      item.dataset.command = command.id;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(i === index));
      const label = document.createElement("span");
      label.textContent = command.label;
      item.append(label);
      if (command.hint) {
        const hint = document.createElement("span");
        hint.className = "slash-menu-hint";
        hint.textContent = command.hint;
        item.append(hint);
      }
      node.append(item);
    });
    root.setAttribute("aria-activedescendant", `slash-command-${commands[index]?.id}`);
  }
  function highlight(next) {
    index = next;
    for (const [i, item] of [...node?.querySelectorAll(".slash-menu-item") ?? []].entries()) {
      item.setAttribute("aria-selected", String(i === index));
      if (i === index)
        item.scrollIntoView({ block: "nearest" });
    }
    root.setAttribute("aria-activedescendant", `slash-command-${commands[index]?.id}`);
  }
  function place(node, rect) {
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, document.documentElement.clientWidth - width - 8));
    const below = rect.bottom + 6;
    const top = below + height > window.innerHeight - 8 && rect.top - height - 6 > 8 ? rect.top - height - 6 : below;
    node.style.left = `${left + window.scrollX}px`;
    node.style.top = `${top + window.scrollY}px`;
  }
  function show(query, rect) {
    const previous = commands[index]?.id;
    commands = matchCommands(query);
    const kept = commands.findIndex((command) => command.id === previous);
    index = kept === -1 ? 0 : kept;
    if (!node) {
      node = document.createElement("div");
      node.className = "slash-menu";
      node.id = "slash-menu";
      node.setAttribute("role", "listbox");
      node.setAttribute("aria-label", "Insert block");
      node.addEventListener("mousedown", (event) => event.preventDefault());
      node.addEventListener("click", (event) => {
        const item = closest(event.target, ".slash-menu-item");
        if (item?.dataset.command)
          onChoose(item.dataset.command);
      });
      node.addEventListener("mousemove", (event) => {
        const item = closest(event.target, ".slash-menu-item");
        const i = item ? commands.findIndex((command) => command.id === item.dataset.command) : -1;
        if (i !== -1 && i !== index)
          highlight(i);
      });
      document.body.append(node);
      root.setAttribute("aria-controls", node.id);
      root.setAttribute("aria-expanded", "true");
    }
    render(node);
    place(node, rect);
    node.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }
  function close() {
    node?.remove();
    node = null;
    commands = [];
    index = 0;
    root.removeAttribute("aria-activedescendant");
    root.removeAttribute("aria-controls");
    root.removeAttribute("aria-expanded");
  }
  function move(delta) {
    if (commands.length > 0)
      highlight((index + delta + commands.length) % commands.length);
  }
  function active() {
    return commands[index]?.id ?? null;
  }
  return { show, close, move, active };
}

// web/editor.ts
var MAC = /Mac|iPhone|iPad/.test(navigator.platform);
var TEXT_BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, pre, th, td, div";
var BLOCK_NAMES = /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR|TABLE)$/;
var DROP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "TEMPLATE",
  "NOSCRIPT",
  "HEAD",
  "TITLE",
  "META",
  "LINK",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "SVG",
  "MATH",
  "CANVAS",
  "VIDEO",
  "AUDIO",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "FORM"
]);
var HISTORY_LIMIT = 200;
var TYPING_PAUSE = 1000;
function isMod(event) {
  return MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
function element(node) {
  return node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement ?? null;
}
function isElement(node) {
  return node.nodeType === Node.ELEMENT_NODE;
}
function currentSelection() {
  const selection = window.getSelection();
  if (!selection)
    throw new Error("No selection");
  return selection;
}
function parentOf(node) {
  const parent = node.parentElement;
  if (!parent)
    throw new Error("Node without a parent");
  return parent;
}
function tableOf(node) {
  const table = node.closest("table");
  if (!table)
    throw new Error("Cell outside a table");
  return table;
}
function isTaskBox(target) {
  const node = target;
  if (node?.nodeName !== "INPUT" || node.type !== "checkbox" || node.parentElement?.tagName !== "LI")
    return false;
  for (let previous = node.previousSibling;previous; previous = previous.previousSibling) {
    if (previous.nodeType !== Node.TEXT_NODE || previous.data.replace(/[\u200b\s]/g, "") !== "")
      return false;
  }
  return true;
}
function isEmpty(block) {
  return block.textContent.replace(/[\u200b\s]/g, "") === "" && !block.querySelector("img");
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
  const selection = currentSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}
function joinTextSiblings(text, offset) {
  let merged = false;
  while (text.previousSibling?.nodeType === Node.TEXT_NODE) {
    const previous = text.previousSibling;
    text.insertData(0, previous.data);
    offset += previous.data.length;
    previous.remove();
    merged = true;
  }
  while (text.nextSibling?.nodeType === Node.TEXT_NODE) {
    const next = text.nextSibling;
    text.appendData(next.data);
    next.remove();
    merged = true;
  }
  if (merged)
    setCaret(text, offset);
  return offset;
}
function keepSelection(change, from = null, to = null) {
  const selection = currentSelection();
  const map = (node) => node === from ? to : node;
  const saved = selection.rangeCount > 0 ? [map(selection.anchorNode), selection.anchorOffset, map(selection.focusNode), selection.focusOffset] : null;
  change();
  if (saved && saved[0]?.isConnected && saved[2]?.isConnected) {
    try {
      selection.setBaseAndExtent(saved[0], saved[1], saved[2], saved[3]);
    } catch {}
  }
}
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
function codeBlock2(language = "") {
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  if (language)
    code.dataset.language = language;
  code.append(document.createElement("br"));
  pre.append(code);
  return pre;
}
var SVG = "http://www.w3.org/2000/svg";
var COPY_ICON = [["rect", { x: 8.5, y: 8.5, width: 11, height: 11, rx: 2 }], ["path", { d: "M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" }]];
var CHECK_ICON = [["path", { d: "M5 12.5l4.5 4.5L19 7.5" }]];
function svgIcon(shapes) {
  const svg = document.createElementNS(SVG, "svg");
  const attributes = { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
  for (const [name, value] of Object.entries(attributes))
    svg.setAttribute(name, String(value));
  for (const [tag, shapeAttributes] of shapes) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(shapeAttributes))
      shape.setAttribute(name, String(value));
    svg.append(shape);
  }
  return svg;
}
function codeText2(node) {
  let text = "";
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const current = walker.currentNode;
    if (current.nodeType === Node.TEXT_NODE)
      text += current.data;
    else if (current.nodeName === "BR")
      text += `
`;
  }
  return text;
}
var ALIGNMENTS2 = ["left", "center", "right"];
function rowsOf(table) {
  return [...table.querySelectorAll("tr")].filter((row) => row.closest("table") === table);
}
function columnCount(table) {
  return Math.max(0, ...rowsOf(table).map((row) => row.cells.length));
}
function columnOf(cell) {
  return [...parentOf(cell).cells].indexOf(cell);
}
function alignOf(table, index) {
  const align = rowsOf(table)[0]?.cells[index]?.dataset.align;
  return align !== undefined && ALIGNMENTS2.includes(align) ? align : null;
}
function newCell(tag, align) {
  const cell = document.createElement(tag);
  if (align)
    cell.dataset.align = align;
  cell.append(document.createElement("br"));
  return cell;
}
function newRow(table, tag) {
  const row = document.createElement("tr");
  const count = Math.max(1, columnCount(table));
  for (let i = 0;i < count; i++)
    row.append(newCell(tag, alignOf(table, i)));
  return row;
}
function retag(row, tag) {
  for (const cell of [...row.cells]) {
    if (cell.tagName === tag.toUpperCase())
      continue;
    const replacement = document.createElement(tag);
    if (cell.dataset.align)
      replacement.dataset.align = cell.dataset.align;
    replacement.append(...cell.childNodes);
    cell.replaceWith(fill(replacement));
  }
}
function bodyOf(table) {
  let body = table.tBodies[0];
  if (!body) {
    body = document.createElement("tbody");
    table.append(body);
  }
  return body;
}
function headOf(table) {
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
  for (let i = 0;i < columns; i++)
    head.append(newCell("th"));
  headOf(table).append(head);
  for (let r = 1;r < rows; r++) {
    const row = document.createElement("tr");
    for (let i = 0;i < columns; i++)
      row.append(newCell("td"));
    bodyOf(table).append(row);
  }
  return table;
}
function insertRow(cell, after) {
  const row = parentOf(cell);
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
  if (row === header)
    bodyOf(table).prepend(added);
  else
    row[after ? "after" : "before"](added);
  return added;
}
function insertColumn(cell, after) {
  const table = tableOf(cell);
  const index = columnOf(cell) + (after ? 1 : 0);
  const rows = rowsOf(table);
  let added = null;
  for (const row of rows) {
    const created = newCell(row === rows[0] ? "th" : "td");
    row.insertBefore(created, row.cells[index] ?? null);
    if (row === cell.parentElement)
      added = created;
  }
  return added;
}
function deleteRow(cell) {
  const row = parentOf(cell);
  const table = tableOf(row);
  const rows = rowsOf(table);
  const index = rows.indexOf(row);
  const column = columnOf(cell);
  if (rows.length === 1)
    return null;
  if (index === 0 && rows[1]) {
    retag(rows[1], "th");
    headOf(table).append(rows[1]);
  }
  row.remove();
  if (table.tBodies[0]?.rows.length === 0)
    table.tBodies[0].remove();
  const next = rowsOf(table)[Math.min(index, rows.length - 2)];
  if (!next)
    return null;
  return next.cells[Math.min(column, next.cells.length - 1)] ?? null;
}
function deleteColumn(cell) {
  const table = tableOf(cell);
  const index = columnOf(cell);
  const row = parentOf(cell);
  if (columnCount(table) <= 1)
    return null;
  for (const each of rowsOf(table)) {
    each.cells[index]?.remove();
    if (each.cells.length === 0)
      each.remove();
  }
  if (!row.isConnected || rowsOf(table).length === 0)
    return null;
  return row.cells[Math.min(index, row.cells.length - 1)] ?? null;
}
function alignColumn(cell, align) {
  const table = tableOf(cell);
  const index = columnOf(cell);
  const next = alignOf(table, index) === align ? null : align;
  for (const row of rowsOf(table)) {
    const each = row.cells[index];
    if (!each)
      continue;
    if (next)
      each.dataset.align = next;
    else
      delete each.dataset.align;
  }
}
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
  root;
  paused = false;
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
    const selection = currentSelection();
    let caret = null;
    if (selection.rangeCount > 0 && this.root.contains(selection.anchorNode)) {
      caret = {
        anchor: pathOf(this.root, selection.anchorNode),
        anchorOffset: selection.anchorOffset,
        focus: pathOf(this.root, selection.focusNode),
        focusOffset: selection.focusOffset
      };
    }
    return { nodes: [...this.root.childNodes].map((node) => node.cloneNode(true)), caret };
  }
  restore(state) {
    this.root.replaceChildren(...state.nodes.map((node) => node.cloneNode(true)));
    const anchor = state.caret && nodeAt(this.root, state.caret.anchor);
    const focus = state.caret && nodeAt(this.root, state.caret.focus);
    try {
      if (anchor && focus && state.caret) {
        currentSelection().setBaseAndExtent(anchor, state.caret.anchorOffset, focus, state.caret.focusOffset);
        return;
      }
    } catch {}
    setCaret(this.root, this.root.childNodes.length);
  }
  record(kind = "command") {
    if (this.paused)
      return;
    const now = Date.now();
    const typing = kind === "insert" || kind === "delete";
    if (typing && kind === this.lastKind && now - this.lastTime < TYPING_PAUSE) {
      this.lastTime = now;
      return;
    }
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > HISTORY_LIMIT)
      this.undoStack.shift();
    this.redoStack = [];
    this.lastKind = typing ? kind : null;
    this.lastTime = now;
  }
  undo() {
    const state = this.undoStack.pop();
    if (!state)
      return false;
    this.redoStack.push(this.snapshot());
    this.restore(state);
    this.lastKind = null;
    return true;
  }
  redo() {
    const state = this.redoStack.pop();
    if (!state)
      return false;
    this.undoStack.push(this.snapshot());
    this.restore(state);
    this.lastKind = null;
    return true;
  }
}
function styleOf(node) {
  return (node.getAttribute("style") ?? "").toLowerCase();
}
function sameOriginImageSrc(raw) {
  try {
    const url = new URL(raw, window.location.href);
    return url.origin === window.location.origin && !url.search && !url.hash ? safeImageSrc(url.pathname) : null;
  } catch {
    return null;
  }
}
function markdownImages(text) {
  if (!text.startsWith("!["))
    return null;
  const rendered = renderMarkdown(text);
  const only = rendered.childNodes.length === 1 ? rendered.firstChild : null;
  if (only?.nodeName !== "P")
    return null;
  const parts = [...only.childNodes].filter((node) => !(node.nodeType === Node.TEXT_NODE && node.data.trim() === ""));
  return parts.length > 0 && parts.every((node) => node.nodeName === "IMG") ? parts : null;
}
function sanitize(source, target) {
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.data.replace(/\s+/g, " ");
      const betweenBlocks = /^(UL|OL|BLOCKQUOTE)$/.test(target.tagName) || BLOCK_NAMES.test(target.lastChild?.nodeName ?? "");
      if (text.trim() !== "" || text !== "" && target.hasChildNodes() && !betweenBlocks) {
        target.append(text);
      }
      continue;
    }
    if (node.nodeName === "INPUT" && node.type === "checkbox" && target.tagName === "LI" && target.textContent.trim() === "" && !target.querySelector("input")) {
      target.append(checkbox(node.checked));
      continue;
    }
    if (!isElement(node) || DROP_TAGS.has(node.tagName)) {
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
    } else if (tag === "TABLE") {
      const table = sanitizeTable(node);
      if (table)
        target.append(table);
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
function flattenCell(cell) {
  for (const node of [...cell.childNodes]) {
    if (!isElement(node))
      continue;
    flattenCell(node);
    if (!/^(STRONG|EM|DEL|CODE|A)$/.test(node.tagName)) {
      node.replaceWith(" ", ...node.childNodes, " ");
    }
  }
  return cell;
}
function sanitizeTable(source) {
  const rows = [...source.querySelectorAll("tr")].filter((row) => row.closest("table") === source).map((row) => [...row.children].filter((cell) => cell.tagName === "TH" || cell.tagName === "TD")).filter((cells) => cells.length > 0);
  if (!rows[0])
    return null;
  const align = rows[0].map((cell) => {
    const value = (cell.getAttribute("align") ?? /text-align:\s*(\w+)/.exec(styleOf(cell))?.[1] ?? "").toLowerCase();
    return ["left", "center", "right"].includes(value) ? value : null;
  });
  const tr = (cells, tag) => {
    const row = document.createElement("tr");
    cells.forEach((cell, i) => {
      const out = flattenCell(sanitize(cell, document.createElement(tag)));
      out.normalize();
      const walker = document.createTreeWalker(out, NodeFilter.SHOW_TEXT);
      while (walker.nextNode())
        walker.currentNode.data = walker.currentNode.data.replace(/\s+/g, " ");
      if (align[i])
        out.dataset.align = align[i];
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
function toBlocks(container) {
  const isBlockNode = (node) => isElement(node) && BLOCK_NAMES.test(node.tagName);
  const out = document.createDocumentFragment();
  let paragraph = null;
  let list = null;
  for (const node of [...container.childNodes]) {
    if (node.nodeName === "LI") {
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
      if (node.tagName === "P" && [...node.childNodes].some(isBlockNode)) {
        out.append(toBlocks(node));
      } else if (!(node.tagName === "P" && node.textContent.trim() === "" && !node.querySelector("br"))) {
        out.append(node);
      }
    } else {
      if (!paragraph) {
        if (node.nodeType === Node.TEXT_NODE && node.data.trim() === "")
          continue;
        paragraph = document.createElement("p");
        out.append(paragraph);
      }
      paragraph.append(node);
    }
  }
  return out;
}
function createEditor(root, { onChange, onSave, onOpenLink, onState = () => {}, onPickImages = () => {}, onDropFiles = () => {} }) {
  const history = new History(root);
  let popover = null;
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
  function normalize() {
    for (const styled of root.querySelectorAll("[style]")) {
      styled.removeAttribute("style");
    }
    const wrappers = root.querySelectorAll("span, font");
    if (wrappers.length > 0) {
      keepSelection(() => {
        for (const wrapper of wrappers)
          wrapper.replaceWith(...wrapper.childNodes);
      });
    }
    const isStray = (node) => node.nodeType === Node.TEXT_NODE || isElement(node) && !node.matches("p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, pre, hr, table, div");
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
    const cellBlocks = root.querySelectorAll(":is(th, td) :is(p, div, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre)");
    if (cellBlocks.length > 0) {
      keepSelection(() => {
        for (const block of cellBlocks)
          block.replaceWith(...block.childNodes);
      });
    }
    for (const cell of root.querySelectorAll("th, td")) {
      if (!cell.hasChildNodes())
        fill(cell);
    }
    for (const input of root.querySelectorAll("input")) {
      if (!isTaskBox(input))
        input.remove();
    }
    const last = root.lastElementChild;
    if (!last || !last.matches("p, h1, h2, h3, h4, h5, h6, div")) {
      root.append(emptyParagraph());
    }
  }
  function load(fragment) {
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
    if (selection.rangeCount === 0)
      return null;
    const range = selection.getRangeAt(0);
    return root.contains(range.commonAncestorContainer) ? range : null;
  }
  function currentBlock(range = selectionRange()) {
    const start = element(range?.startContainer);
    const block = start?.closest(TEXT_BLOCKS);
    return block && root.contains(block) && block !== root ? block : null;
  }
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
    while (first && first.data === "")
      first = walker.nextNode();
    setCaret(first ?? block, 0);
  }
  function command(name, value) {
    history.record();
    document.execCommand(name, false, value);
    changed();
  }
  function setBlock(tag, toggle = true) {
    const block = currentBlock();
    if (!block || block.closest("pre, th, td") || block.tagName === "LI")
      return;
    const target = tag.toUpperCase();
    if (!toggle && block.tagName === target)
      return;
    history.record();
    replaceTag(block, toggle && block.tagName === target ? "p" : tag);
    changed();
  }
  function topLevel(node) {
    while (node && node.parentNode !== root)
      node = node.parentNode;
    return node;
  }
  function toggleQuote() {
    const block = currentBlock();
    if (!block || block.closest("th, td"))
      return;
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
    if (!block || block.closest("th, td"))
      return;
    const pre = block.closest("pre");
    if (!pre && block.tagName === "LI")
      return;
    history.record();
    if (pre) {
      const lines = codeText2(pre).replace(/\n$/, "").split(`
`);
      const paragraphs = lines.map((line) => {
        const p = document.createElement("p");
        if (line !== "")
          p.append(line);
        return fill(p);
      });
      pre.replaceWith(...paragraphs);
      if (paragraphs[0])
        caretToStart(paragraphs[0]);
    } else {
      const pre = codeBlock2();
      const text = block.textContent.replace(/\u200b/g, "");
      const code = pre.firstChild;
      if (text !== "")
        code.replaceChildren(text);
      block.replaceWith(pre);
      setCaret(code, code.childNodes.length);
    }
    changed();
  }
  function insertRule() {
    const block = currentBlock();
    if (!block || block.closest("th, td"))
      return;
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
    if (!block || block.closest("pre, th, td"))
      return;
    history.record();
    const table = createTable();
    const p = emptyParagraph();
    const top = topLevel(block);
    if (top.matches("p, div") && isEmpty(top)) {
      top.replaceWith(table, p);
    } else {
      top.after(table, p);
    }
    setCaret(table.querySelector("th"), 0);
    changed();
  }
  function insertImages(images, at) {
    if (!enabled() || images.length === 0)
      return;
    let range = at && root.contains(at.startContainer) ? at : null;
    if (!range) {
      restoreFocus();
      range = selectionRange();
    }
    if (!range)
      return;
    history.record();
    const pre = element(range.startContainer)?.closest("pre");
    if (pre && root.contains(pre)) {
      const p = emptyParagraph();
      topLevel(pre).after(p);
      range = document.createRange();
      range.setStart(p, 0);
    } else {
      range.deleteContents();
    }
    const fragment = document.createDocumentFragment();
    let last = null;
    for (const { src, alt } of images) {
      last = document.createElement("img");
      last.setAttribute("src", src);
      last.setAttribute("alt", alt);
      fragment.append(last);
    }
    range.insertNode(fragment);
    if (last?.parentNode)
      setCaret(last.parentNode, [...last.parentNode.childNodes].indexOf(last) + 1);
    changed();
  }
  function tableAction(action, cell) {
    if (!cell.isConnected || !root.contains(cell))
      return;
    const table = tableOf(cell);
    const column = columnOf(cell);
    history.record();
    let target = cell;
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
    if (action === "delete-table" || action.startsWith("delete-") && target === null) {
      const p = emptyParagraph();
      table.replaceWith(p);
      target = p;
    }
    if (target)
      setCaret(target, 0);
    changed();
  }
  const TABLE_MENU = [
    [
      ["row-above", "Insert row above"],
      ["row-below", "Insert row below"],
      ["column-left", "Insert column left"],
      ["column-right", "Insert column right"]
    ],
    [
      ["align-left", "Align left"],
      ["align-center", "Align center"],
      ["align-right", "Align right"]
    ],
    [
      ["delete-row", "Delete row"],
      ["delete-column", "Delete column"],
      ["delete-table", "Delete table"]
    ]
  ];
  function openTableMenu(cell, x, y) {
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
    menu.addEventListener("mousedown", (event) => event.preventDefault());
    menu.addEventListener("click", (event) => {
      const item = closest(event.target, "button");
      if (!item)
        return;
      closePopover(true);
      tableAction(item.dataset.action ?? "", cell);
      onState();
    });
    menu.addEventListener("keydown", (event) => {
      const index = items.indexOf(document.activeElement);
      let next = null;
      if (event.key === "ArrowDown")
        next = items[(index + 1) % items.length];
      else if (event.key === "ArrowUp")
        next = items[(index - 1 + items.length) % items.length];
      else if (event.key === "Home")
        next = items[0];
      else if (event.key === "End")
        next = items[items.length - 1];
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
      if (popover?.node === menu && !menu.contains(event.relatedTarget))
        closePopover(false);
    });
    items[0]?.focus();
  }
  function restoreFocus() {
    if (selectionRange())
      return;
    root.focus({ preventScroll: true });
    if (lastRange && root.contains(lastRange.startContainer) && root.contains(lastRange.endContainer)) {
      const selection = currentSelection();
      selection.removeAllRanges();
      selection.addRange(lastRange);
    } else {
      const last = root.lastElementChild;
      if (last)
        caretToStart(last);
    }
  }
  const ACTIONS = {
    bold: () => command("bold"),
    italic: () => command("italic"),
    code: toggleInlineCode,
    link: openLinkPopover,
    block: (tag) => {
      if (tag)
        setBlock(tag, false);
    },
    ul: () => toggleList("ul"),
    ol: () => toggleList("ol"),
    quote: toggleQuote,
    codeblock: toggleCodeBlock,
    table: insertTable,
    rule: insertRule,
    image: () => onPickImages(selectionRange()?.cloneRange() ?? null),
    undo: () => undo(),
    redo: () => redo()
  };
  function run(action, value) {
    if (!enabled() || !ACTIONS[action])
      return;
    restoreFocus();
    ACTIONS[action](value);
    onState();
  }
  function state() {
    if (!enabled())
      return null;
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
      list: item ? parentOf(item).tagName.toLowerCase() : null,
      quote: Boolean(within("blockquote")),
      table: Boolean(within("table")),
      codeBlock: inCode,
      inItem: Boolean(item),
      canUndo: history.undoStack.length > 0,
      canRedo: history.redoStack.length > 0
    };
  }
  function toggleList(tag) {
    const block = currentBlock();
    if (block?.tagName === "LI") {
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
    if (!block || block.closest("pre, th, td"))
      return;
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
        if (start !== 1)
          list.setAttribute("start", String(start));
        list.append(item);
        block.replaceWith(list);
      }
    }, block, item);
    return fill(item);
  }
  function indentItem(item) {
    const previous = item.previousElementSibling;
    if (previous?.tagName !== "LI")
      return false;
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
  function outdentItem(item) {
    const list = parentOf(item);
    const parentItem = list.parentElement;
    if (parentItem?.tagName !== "LI")
      return false;
    keepSelection(() => {
      const following = [];
      for (let next = item.nextSibling;next; next = next.nextSibling)
        following.push(next);
      if (following.length > 0) {
        let sublist = item.lastElementChild;
        if (sublist?.tagName !== list.tagName) {
          sublist = document.createElement(list.tagName);
          item.append(sublist);
        }
        sublist.append(...following);
      }
      parentItem.after(item);
      if (list.children.length === 0)
        list.remove();
    });
    return true;
  }
  function toggleInlineCode() {
    const range = selectionRange();
    if (!range)
      return;
    const existing = element(range.commonAncestorContainer)?.closest("code");
    if (existing && !existing.closest("pre") && root.contains(existing)) {
      history.record();
      keepSelection(() => existing.replaceWith(...existing.childNodes));
      changed();
      return;
    }
    if (range.collapsed || element(range.commonAncestorContainer)?.closest("pre"))
      return;
    const text = range.toString();
    if (text.includes(`
`) || currentBlock(range) !== element(range.endContainer)?.closest(TEXT_BLOCKS))
      return;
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
  let chip = null;
  function hideLinkChip() {
    chip?.node.remove();
    chip = null;
  }
  function updateLinkChip() {
    const range = selectionRange();
    const link = enabled() && range && !popover ? element(range.startContainer)?.closest("a[href]") : null;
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
      node.addEventListener("mousedown", (event) => event.preventDefault());
      open.addEventListener("click", () => onOpenLink(link));
      node.append(address, open);
      document.body.append(node);
      chip = { node, link, address };
    }
    const href = link.getAttribute("href") ?? "";
    chip.address.textContent = href;
    chip.address.title = href;
    const rect = link.getBoundingClientRect();
    chip.node.style.top = `${rect.bottom + window.scrollY + 6}px`;
    chip.node.style.left = `${Math.max(8, Math.min(rect.left + window.scrollX, document.documentElement.clientWidth - chip.node.offsetWidth - 8))}px`;
  }
  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "code-copy";
  copyButton.title = "Copy code";
  copyButton.setAttribute("aria-label", "Copy code");
  copyButton.hidden = true;
  document.body.append(copyButton);
  let copyTarget = null;
  let hoveredCode = null;
  let copiedTimer = 0;
  function setCopyIcon(shapes) {
    copyButton.replaceChildren(svgIcon(shapes));
  }
  setCopyIcon(COPY_ICON);
  function codeBlockAt(node) {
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
  copyButton.addEventListener("mousedown", (event) => event.preventDefault());
  copyButton.addEventListener("click", async () => {
    if (!copyTarget)
      return;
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
    hoveredCode = codeBlockAt(event.relatedTarget);
    updateCodeCopy();
  });
  root.addEventListener("mouseover", (event) => {
    hoveredCode = codeBlockAt(event.target);
    updateCodeCopy();
  });
  root.addEventListener("mouseleave", (event) => {
    if (copyButton.contains(event.relatedTarget))
      return;
    hoveredCode = null;
    updateCodeCopy();
  });
  root.addEventListener("input", updateCodeCopy);
  window.addEventListener("resize", updateCodeCopy);
  function closePopover(restore) {
    if (!popover)
      return;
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
    if (!range)
      return;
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
      if (popover?.node === form)
        closePopover(false);
    });
    input.focus();
    input.select();
  }
  function linkValue(raw) {
    const value = raw.trim();
    if (value === "" || /^[a-z][a-z0-9+.-]*:/i.test(value) || /^[/#?.]/.test(value))
      return value;
    return /^[^\s/@]+@[^\s/@]+$/.test(value) ? `mailto:${value}` : `https://${value}`;
  }
  function applyLink(value, existing) {
    const range = popover?.range;
    closePopover(true);
    if (!range)
      return;
    history.record();
    if (value === "") {
      if (existing)
        keepSelection(() => existing.replaceWith(...existing.childNodes));
      changed();
      return;
    }
    const href = safeHref(value);
    if (href === null)
      return;
    if (existing) {
      existing.setAttribute("href", href);
    } else if (range.collapsed) {
      const link = document.createElement("a");
      link.setAttribute("href", href);
      link.textContent = value;
      range.insertNode(link);
      if (link.parentNode)
        setCaret(link.parentNode, [...link.parentNode.childNodes].indexOf(link) + 1);
    } else {
      document.execCommand("createLink", false, href);
    }
    changed();
  }
  function blockAutoformat() {
    const range = selectionRange();
    if (!range?.collapsed)
      return false;
    const block = currentBlock(range);
    if (!block || !block.matches("p, div") || block.closest("li, pre"))
      return false;
    const prefix = textBefore(block, range);
    const heading = /^(#{1,6}) $/.exec(prefix);
    const bullet = /^[-*+] $/.test(prefix);
    const ordered = /^(\d{1,9})[.)] $/.exec(prefix);
    const quote = prefix === "> ";
    if (!heading && !bullet && !ordered && !quote)
      return false;
    history.record();
    removePrefix(block, prefix.length);
    let target;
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
    { pattern: /(?<![\\!])\[([^\]]+)\]\(([^()\s]+)\)$/, tag: "a" }
  ];
  function inlineAutoformat() {
    const range = selectionRange();
    if (!range?.collapsed || range.startContainer.nodeType !== Node.TEXT_NODE)
      return false;
    const text = range.startContainer;
    const parent = parentOf(text);
    if (parent.closest("pre, code, a"))
      return false;
    const offset = joinTextSiblings(text, range.startOffset);
    const before = text.data.slice(0, offset);
    for (const rule of INLINE_RULES) {
      const match = rule.pattern.exec(before);
      if (!match)
        continue;
      const href = rule.tag === "a" ? safeHref(match[2] ?? "") : null;
      if (rule.tag === "a" && href === null)
        continue;
      history.record();
      const node = document.createElement(rule.tag);
      node.textContent = match[1] ?? "";
      if (href)
        node.setAttribute("href", href);
      const rest = document.createTextNode("​" + text.data.slice(offset));
      text.data = before.slice(0, match.index);
      text.after(node, rest);
      setCaret(rest, 1);
      changed();
      return true;
    }
    return false;
  }
  let slash = null;
  const slashMenu = createSlashMenu(root, applySlash);
  function slashQuery() {
    const range = selectionRange();
    if (!slash || !range?.collapsed)
      return null;
    const { text, offset } = slash;
    if (range.startContainer !== text || !text.isConnected || range.startOffset <= offset || text.data[offset] !== "/")
      return null;
    return text.data.slice(offset + 1, range.startOffset);
  }
  function closeSlash() {
    if (!slash)
      return;
    slash = null;
    slashMenu.close();
  }
  function updateSlash() {
    if (!slash)
      return;
    const query = slashQuery();
    if (query === null || /\s$/.test(query) && matchCommands(query).length === 0) {
      closeSlash();
      return;
    }
    const at = document.createRange();
    at.setStart(slash.text, slash.offset);
    at.setEnd(slash.text, slash.offset + 1);
    slashMenu.show(query, at.getBoundingClientRect());
  }
  function openSlash() {
    const range = selectionRange();
    if (!range?.collapsed || range.startContainer.nodeType !== Node.TEXT_NODE)
      return;
    const text = range.startContainer;
    const offset = range.startOffset - 1;
    if (offset < 0 || text.data[offset] !== "/" || parentOf(text).closest("pre, code, a, th, td"))
      return;
    const block = currentBlock(range);
    if (!block)
      return;
    const before = textBefore(block, range).slice(0, -1);
    if (before !== "" && !/\s$/.test(before))
      return;
    slash = { text, offset };
    updateSlash();
  }
  function handleSlashKey(event) {
    if (event.altKey || event.ctrlKey || event.metaKey)
      return false;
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
  function leaveList(item) {
    const list = parentOf(item);
    const rest = document.createElement(list.tagName);
    for (let next = item.nextSibling;next; next = item.nextSibling)
      rest.append(next);
    const p = emptyParagraph();
    list.after(p);
    if (rest.children.length > 0)
      p.after(rest);
    item.remove();
    if (list.children.length === 0)
      list.remove();
    setCaret(p, 0);
    return p;
  }
  function liftItem(item) {
    const list = parentOf(item);
    if (list.parentElement?.tagName !== "LI")
      return leaveList(item);
    const top = topLevel(item);
    item.remove();
    if (list.children.length === 0)
      list.remove();
    const p = emptyParagraph();
    top.after(p);
    setCaret(p, 0);
    return p;
  }
  function applySlash(id) {
    const query = slashQuery();
    const at = slash;
    closeSlash();
    if (query === null || !at)
      return;
    history.record();
    history.paused = true;
    try {
      at.text.deleteData(at.offset, query.length + 1);
      setCaret(at.text, at.offset);
      let block = currentBlock();
      if (block?.parentElement?.tagName === "LI")
        block = block.parentElement;
      if (block) {
        if (!isEmpty(block) || block.querySelector("ul, ol")) {
          const below = block.tagName === "LI" ? document.createElement("li") : document.createElement("p");
          block.after(below);
          block = below;
        }
        const box = [...block.children].find(isTaskBox);
        block.replaceChildren(...box ? [box] : [], document.createElement("br"));
        setCaret(block, box ? 1 : 0);
        runSlashCommand(id, block);
      }
    } finally {
      history.paused = false;
    }
    changed();
  }
  function runSlashCommand(id, block) {
    if (block.tagName === "LI") {
      const list = parentOf(block).tagName;
      const box = [...block.children].find(isTaskBox);
      if ((id === "ul" || id === "task") && list === "UL") {
        if (id === "task" && !box)
          block.prepend(checkbox(false));
        if (id === "ul" && box)
          box.remove();
        setCaret(block, id === "task" ? 1 : 0);
        return;
      }
      if (id === "ol" && list === "OL")
        return;
      block = liftItem(block);
    }
    if (/^(p|h[1-6])$/.test(id)) {
      setBlock(id, false);
      return;
    }
    if (/^H[1-6]$/.test(block.tagName))
      block = replaceTag(block, "p");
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
        if (!block.closest("blockquote"))
          toggleQuote();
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
  function splitTaskItem(item, range) {
    if (!range.collapsed)
      range.deleteContents();
    const created = document.createElement("li");
    created.append(checkbox(false));
    if (textBefore(item, range) === "" && !item.querySelector("img")) {
      created.append(document.createElement("br"));
      item.before(created);
      return;
    }
    const tail = document.createRange();
    tail.setStart(range.startContainer, range.startOffset);
    tail.setEnd(item, item.childNodes.length);
    created.append(tail.extractContents());
    item.after(created);
    for (const p of created.querySelectorAll("p"))
      fill(p);
    if (created.textContent.replace(/\u200b/g, "") === "" && !created.querySelector("br, img")) {
      created.append(document.createElement("br"));
    }
    const walker = document.createTreeWalker(created, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();
    while (text && text.data === "")
      text = walker.nextNode();
    if (text) {
      setCaret(text, 0);
    } else {
      const br = created.querySelector("br");
      if (br?.parentNode)
        setCaret(br.parentNode, [...br.parentNode.childNodes].indexOf(br));
    }
  }
  function handleEnter(event) {
    const range = selectionRange();
    const block = currentBlock(range);
    if (!range || !block)
      return false;
    if (block.closest("th, td"))
      return true;
    const pre = block.closest("pre");
    if (pre) {
      history.record();
      if (!range.collapsed)
        range.deleteContents();
      const code = pre.querySelector("code") ?? pre;
      const before = document.createRange();
      before.setStart(code, 0);
      before.setEnd(range.startContainer, range.startOffset);
      const after = document.createRange();
      after.setStart(range.endContainer, range.endOffset);
      after.setEnd(code, code.childNodes.length);
      const textBeforeCaret = codeText2(before.cloneContents());
      if (codeText2(after.cloneContents()).replace(/\n+$/, "") === "" && textBeforeCaret.endsWith(`
`)) {
        while (code.lastChild && (code.lastChild.nodeName === "BR" || code.lastChild.nodeType === Node.TEXT_NODE && /^\n*$/.test(code.lastChild.data))) {
          code.lastChild.remove();
        }
        if (code.lastChild?.nodeType === Node.TEXT_NODE) {
          code.lastChild.data = code.lastChild.data.replace(/\n$/, "");
        }
        if (!code.hasChildNodes())
          code.append(document.createElement("br"));
        const p = emptyParagraph();
        pre.after(p);
        setCaret(p, 0);
      } else {
        document.execCommand("insertLineBreak");
      }
      changed();
      return true;
    }
    if (!event.shiftKey && range.collapsed && block.tagName === "LI" && block.textContent.replace(/[\u200b\s]/g, "") === "" && !block.querySelector("img, ul, ol")) {
      history.record();
      if (!outdentItem(block))
        leaveList(block);
      changed();
      return true;
    }
    const item = block.closest("li");
    if (!event.shiftKey && item && root.contains(item) && (block === item || block.parentElement === item) && isTaskBox(item.firstElementChild)) {
      history.record();
      splitTaskItem(item, range);
      changed();
      return true;
    }
    if (event.shiftKey || !range.collapsed || !block.matches("p, div"))
      return false;
    const text = block.textContent.replace(/\u00a0/g, " ").trim();
    const fence = /^(?:```|~~~)([^`\s]*)$/.exec(text);
    if (fence && !block.closest("li")) {
      history.record();
      const code = codeBlock2(fence[1]);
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
    const quote = block.parentElement;
    if (quote?.tagName === "BLOCKQUOTE" && text === "" && block === quote.lastElementChild) {
      history.record();
      quote.after(block);
      if (quote.children.length === 0)
        quote.remove();
      setCaret(block, 0);
      changed();
      return true;
    }
    return false;
  }
  function handleBackspace() {
    const range = selectionRange();
    if (!range?.collapsed)
      return false;
    const block = currentBlock(range);
    if (!block || textBefore(block, range) !== "")
      return false;
    if (block.closest("th, td"))
      return true;
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(range.startContainer, range.startOffset);
    if (before.cloneContents().querySelector?.("img"))
      return false;
    const item = block.closest("li");
    const box = item?.firstElementChild;
    if (item && box && isTaskBox(box) && root.contains(item) && textBefore(item, range) === "") {
      history.record();
      keepSelection(() => box.remove());
      changed();
      return true;
    }
    const table = block.previousElementSibling;
    if (table?.tagName === "TABLE") {
      const cells = table.querySelectorAll("th, td");
      const cell = cells[cells.length - 1];
      if (isEmpty(block)) {
        history.record();
        block.remove();
        changed();
      }
      if (cell)
        setCaret(cell, cell.childNodes.length);
      return true;
    }
    if (/^H[1-6]$/.test(block.tagName)) {
      history.record();
      caretToStart(replaceTag(block, "p"));
      changed();
      return true;
    }
    const pre = block.closest("pre");
    if (pre && codeText2(pre).replace(/\n+$/, "") === "") {
      history.record();
      const p = emptyParagraph();
      pre.replaceWith(p);
      setCaret(p, 0);
      changed();
      return true;
    }
    if (pre)
      return true;
    const quote = block.parentElement;
    if (quote?.tagName === "BLOCKQUOTE" && block === quote.firstElementChild) {
      history.record();
      keepSelection(() => {
        quote.before(block);
        if (quote.children.length === 0)
          quote.remove();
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
    if (!range?.collapsed)
      return false;
    const block = currentBlock(range);
    if (!block || textAfter(block, range) !== "")
      return false;
    if (block.closest("th, td"))
      return true;
    const table = block.nextElementSibling;
    if (table?.tagName === "TABLE") {
      const cell = table.querySelector("th, td");
      if (isEmpty(block)) {
        history.record();
        block.remove();
        changed();
      }
      if (cell)
        setCaret(cell, 0);
      return true;
    }
    return false;
  }
  function handleTab(event) {
    const range = selectionRange();
    const block = currentBlock(range);
    if (!range || !block)
      return false;
    const cell = block.closest("th, td");
    if (cell) {
      const cells = [...tableOf(cell).querySelectorAll("th, td")];
      const next = cells[cells.indexOf(cell) + (event.shiftKey ? -1 : 1)];
      if (!next && !event.shiftKey) {
        history.record();
        setCaret(insertRow(cell, true).cells[0], 0);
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
      if (event.shiftKey)
        return true;
      history.record();
      range.deleteContents();
      insertText(range, "  ");
      changed();
      return true;
    }
    const item = element(range.startContainer)?.closest("li");
    if (!item || !root.contains(item))
      return false;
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
    if (event.altKey)
      return false;
    if (event.shiftKey) {
      if (event.code === "Digit7")
        toggleList("ol");
      else if (event.code === "Digit8")
        toggleList("ul");
      else if (key === "z")
        redo();
      else
        return false;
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
        if (MAC)
          return false;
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
    if (!enabled() || event.isComposing)
      return;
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
    if (handled)
      event.preventDefault();
  });
  root.addEventListener("beforeinput", (event) => {
    if (!enabled())
      return;
    const type = event.inputType;
    if (type === "historyUndo" || type === "historyRedo") {
      event.preventDefault();
      if (type === "historyUndo")
        undo();
      else
        redo();
      return;
    }
    if (type === "insertFromDrop" || type === "insertFromPaste" || type === "insertFromPasteAsQuotation") {
      return;
    }
    if (type.startsWith("format") && type !== "formatBold" && type !== "formatItalic") {
      event.preventDefault();
      return;
    }
    history.record(type.startsWith("insert") ? "insert" : type.startsWith("delete") ? "delete" : "command");
  });
  root.addEventListener("input", (event) => {
    if (!enabled())
      return;
    if (event.inputType === "insertText" && event.data !== null) {
      const last = event.data.slice(-1);
      if ((last === " " || last === " ") && blockAutoformat())
        return;
      if ("*_`)".includes(last) && inlineAutoformat())
        return;
    }
    changed();
    if (slash)
      updateSlash();
    else if (event.inputType === "insertText" && event.data?.endsWith("/"))
      openSlash();
  });
  root.addEventListener("focusout", () => closeSlash());
  function insertSanitized(dataTransfer, range) {
    const html = dataTransfer.getData("text/html");
    const plain = dataTransfer.getData("text/plain");
    const inCode = element(range.startContainer)?.closest("pre");
    history.record();
    range.deleteContents();
    let nodes;
    const images = inCode ? null : markdownImages(plain.trim());
    if (images) {
      nodes = images;
    } else if (html && !inCode) {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const blocks = toBlocks(sanitize(parsed.body, document.createElement("div")));
      const only = blocks.childNodes.length === 1 ? blocks.firstChild : null;
      nodes = only?.nodeName === "P" ? [...only.childNodes] : [...blocks.childNodes];
    } else {
      const text = plain.replace(/\r\n?/g, `
`);
      const withBreaks = (line) => line.split(`
`).flatMap((part, index) => index === 0 ? [document.createTextNode(part)] : [document.createElement("br"), document.createTextNode(part)]);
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
    if (nodes.length === 0)
      return;
    const isBlockNode = (node) => isElement(node) && BLOCK_NAMES.test(node.tagName);
    const block = currentBlock(range);
    const last = nodes[nodes.length - 1];
    if (nodes.some(isBlockNode) && block && !block.closest("li, pre, th, td")) {
      const tail = document.createRange();
      tail.setStart(range.startContainer, range.startOffset);
      tail.setEnd(block, block.childNodes.length);
      const rest = tail.extractContents();
      const after = block.cloneNode(false);
      after.append(rest);
      block.after(...nodes, after);
      if (block.textContent.trim() === "" && !block.querySelector("img"))
        block.remove();
      if (after.textContent.trim() === "" && !after.querySelector("img")) {
        after.remove();
      }
      const walker = document.createTreeWalker(last, NodeFilter.SHOW_TEXT);
      let end = null;
      while (walker.nextNode())
        end = walker.currentNode;
      if (end)
        setCaret(end, end.data.length);
      else if (last.parentNode)
        setCaret(last.parentNode, [...last.parentNode.childNodes].indexOf(last) + 1);
    } else {
      const fragment = document.createDocumentFragment();
      for (const node of nodes) {
        fragment.append(isBlockNode(node) ? node.tagName === "PRE" ? node.textContent : node.textContent + " " : node);
      }
      range.insertNode(fragment);
      if (last.isConnected) {
        if (last.nodeType === Node.TEXT_NODE)
          setCaret(last, last.data.length);
        else if (last.parentNode)
          setCaret(last.parentNode, [...last.parentNode.childNodes].indexOf(last) + 1);
      }
    }
    changed();
  }
  root.addEventListener("paste", (event) => {
    if (!enabled() || !event.clipboardData)
      return;
    event.preventDefault();
    const range = selectionRange();
    if (range)
      insertSanitized(event.clipboardData, range);
  });
  root.addEventListener("dragover", (event) => {
    if (enabled() && event.dataTransfer?.types.includes("Files")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  });
  root.addEventListener("drop", (event) => {
    if (!enabled() || !event.dataTransfer)
      return;
    event.preventDefault();
    const position = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    const range = position ? (() => {
      const r = document.createRange();
      r.setStart(position.offsetNode, position.offset);
      return r;
    })() : document.caretRangeFromPoint?.(event.clientX, event.clientY);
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
    if (enabled())
      event.preventDefault();
  });
  root.addEventListener("click", (event) => {
    const box = event.target;
    if (!isTaskBox(box) || !root.contains(box))
      return;
    if (!enabled()) {
      event.preventDefault();
      return;
    }
    box.checked = !box.checked;
    history.record();
    box.checked = !box.checked;
    box.defaultChecked = box.checked;
    changed();
  });
  root.addEventListener("contextmenu", (event) => {
    if (!enabled())
      return;
    const from = event.target === root ? element(selectionRange()?.startContainer) : event.target;
    const cell = from?.closest?.("th, td");
    if (!cell || !root.contains(cell))
      return;
    event.preventDefault();
    const keyboard = event.target === root || event.clientX === 0 && event.clientY === 0;
    const rect = cell.getBoundingClientRect();
    openTableMenu(cell, keyboard ? rect.left : event.clientX, keyboard ? rect.bottom + 4 : event.clientY);
  });
  root.addEventListener("click", (event) => {
    if (!enabled() || !isMod(event))
      return;
    const link = closest(event.target, "a[href]");
    if (link && root.contains(link)) {
      event.preventDefault();
      onOpenLink(link);
    }
  });
  document.addEventListener("selectionchange", () => {
    if (popover && !popover.node.contains(document.activeElement))
      closePopover();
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

// web/search.ts
var CONTENT_DELAY = 150;
var MAX_NAME_RESULTS = 8;
var MAX_CONTENT_RESULTS = 10;
var dialog2 = byId("search-dialog", HTMLDialogElement);
var input2 = byId("search-input", HTMLInputElement);
var list2 = byId("search-results");
var note = byId("search-note");
function el2(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}
function baseName(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}
function termsOf(query) {
  return query.toLowerCase().split(/\s+/).filter((term) => term !== "");
}
function plainText2(markdown) {
  return markdown.replace(/!?\[([^\]]*)\]\([^)\s]*\)?/g, "$1").split(`
`).filter((line) => !/^\s*(```|~~~|\|?\s*:?-{3,}|[-*_](\s*[-*_]){2,}\s*$)/.test(line)).map((line) => line.replace(/^\s*(>\s*)*/, "").replace(/^#{1,6}\s+/, "").replace(/^([-*+]|\d+[.)])\s+/, "").replace(/^\[[ xX]\]\s+/, "")).join(" ").replace(/\|/g, " ").replace(/`+/g, "").replace(/(^|[^\w*_~])[*_~]+(?=\S)/g, "$1").replace(/(\S)[*_~]+(?=[^\w*_~]|$)/g, "$1").replace(/\s+/g, " ").trim();
}
function nameScore(item, terms) {
  const name = (item.kind === "doc" ? item.title : baseName(item.path)).toLowerCase();
  const path = item.path.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (name.startsWith(term))
      score += 3;
    else if (name.includes(term))
      score += 2;
    else if (path.includes(term))
      score += 1;
    else
      return -1;
  }
  return score;
}
function createSearch({
  items,
  search,
  open,
  icon
}) {
  let names = [];
  let contents = [];
  let contentState = "idle";
  let options = [];
  let active = -1;
  let timer;
  let requests = 0;
  function setActive(index) {
    options[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = options[active];
    if (option) {
      option.setAttribute("aria-selected", "true");
      input2.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    } else {
      input2.removeAttribute("aria-activedescendant");
    }
  }
  function option(item, detail) {
    const title = item.kind === "file" ? baseName(item.path) : item.title;
    return el2("div", { class: "search-option", role: "option", id: `search-option-${options.length}`, "aria-selected": "false", "data-path": item.path, title: item.path }, [
      icon(item),
      el2("span", { class: "search-text" }, [
        el2("span", { class: "search-title" }, [title]),
        el2("span", { class: "search-detail" }, [detail])
      ])
    ]);
  }
  function group(id, label, entries) {
    const nodes = entries.map(([item, detail]) => {
      const node = option(item, detail);
      options.push(node);
      return node;
    });
    return el2("div", { class: "search-group", role: "group", "aria-labelledby": id }, [
      el2("div", { class: "search-group-label", id, role: "presentation" }, [label]),
      ...nodes
    ]);
  }
  function render() {
    const keep = options[active]?.dataset.path;
    options = [];
    list2.replaceChildren();
    if (names.length > 0) {
      list2.append(group("search-group-names", "Names", names.map((item) => [item, `/${item.path}`])));
    }
    if (contents.length > 0) {
      list2.append(group("search-group-content", "Content", contents.map((item) => [{ ...item, kind: "doc" }, plainText2(item.snippet)])));
    }
    list2.hidden = options.length === 0;
    input2.setAttribute("aria-expanded", String(options.length > 0));
    let text = "";
    if (input2.value.trim() === "")
      text = "Type to search names and content.";
    else if (options.length === 0)
      text = contentState === "loading" ? "Searching…" : contentState === "error" ? "Could not search." : "No results.";
    note.textContent = text;
    note.hidden = text === "";
    active = -1;
    const index = options.findIndex((node) => node.dataset.path === keep);
    setActive(index === -1 ? options.length > 0 ? 0 : -1 : index);
  }
  function update() {
    const query = input2.value.trim();
    const terms = termsOf(query);
    names = terms.length === 0 ? [] : items().map((item) => [nameScore(item, terms), item]).filter(([score]) => score >= 0).sort(([a, x], [b, y]) => b - a || (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)).slice(0, MAX_NAME_RESULTS).map(([, item]) => item);
    clearTimeout(timer);
    const request = ++requests;
    const shown = new Set(names.map((item) => item.path));
    contents = contents.filter((item) => !shown.has(item.path));
    contentState = terms.length === 0 ? "idle" : "loading";
    if (terms.length === 0) {
      contents = [];
    } else {
      timer = setTimeout(async () => {
        let results;
        try {
          results = await search(query);
        } catch (error) {
          console.error(error);
          results = null;
        }
        if (request !== requests)
          return;
        const named = new Set(names.map((item) => item.path));
        contents = (results ?? []).filter((item) => !named.has(item.path)).slice(0, MAX_CONTENT_RESULTS);
        contentState = results ? "done" : "error";
        render();
      }, CONTENT_DELAY);
    }
    render();
  }
  function optionIndex(target) {
    const node = closest(target, '[role="option"]');
    return node ? options.indexOf(node) : -1;
  }
  function choose(index) {
    const path = options[index]?.dataset.path;
    if (path !== undefined) {
      dialog2.close();
      open(path);
    }
  }
  input2.addEventListener("input", update);
  input2.addEventListener("keydown", (event) => {
    if (event.isComposing)
      return;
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
  list2.addEventListener("mousedown", (event) => event.preventDefault());
  list2.addEventListener("mousemove", (event) => {
    const index = optionIndex(event.target);
    if (index !== -1 && index !== active)
      setActive(index);
  });
  list2.addEventListener("click", (event) => choose(optionIndex(event.target)));
  dialog2.addEventListener("click", (event) => {
    if (event.target === dialog2)
      dialog2.close();
  });
  dialog2.addEventListener("close", () => {
    clearTimeout(timer);
    requests++;
  });
  return {
    isOpen: () => dialog2.open,
    open() {
      if (!dialog2.open) {
        dialog2.showModal();
        update();
      }
      input2.focus();
      input2.select();
    }
  };
}

// web/settings.ts
import config from "/config.js";

// web/sync.ts
var manual = byId("sync-manual", HTMLInputElement);
var onChange = byId("sync-on-change", HTMLInputElement);
var interval = byId("sync-interval", HTMLInputElement);
var error2 = byId("sync-error");
var saved = null;
function showError(message) {
  error2.textContent = message;
  error2.hidden = !message;
}
function show(settings) {
  saved = settings;
  manual.checked = settings.manual;
  onChange.checked = settings.on_change;
  interval.value = String(settings.interval_secs);
  onChange.disabled = settings.manual;
  interval.disabled = settings.manual;
  window.dispatchEvent(new CustomEvent("trama:sync-settings", { detail: settings }));
}
async function request(method, body) {
  const response = await fetch("/_desktop/sync-settings", {
    method,
    headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error?.message ?? `Request failed (${response.status})`);
  }
  return data;
}
async function loadSyncSettings() {
  showError("");
  try {
    show(await request("GET"));
  } catch (problem) {
    showError(problem.message);
  }
}
async function save() {
  if (saved === null)
    return;
  const settings = {
    manual: manual.checked,
    on_change: onChange.checked,
    interval_secs: Number(interval.value)
  };
  if (!Number.isInteger(settings.interval_secs)) {
    showError("Enter a whole number of seconds.");
    return;
  }
  showError("");
  try {
    show(await request("POST", settings));
  } catch (problem) {
    showError(problem.message);
    manual.checked = saved.manual;
    onChange.checked = saved.on_change;
  }
}
manual.addEventListener("change", save);
onChange.addEventListener("change", save);
interval.addEventListener("change", save);
interval.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    save();
  }
});

// web/tokens.ts
var list3 = byId("token-list");
var empty = byId("token-empty");
var fresh = byId("token-new");
var freshValue = byId("token-value", HTMLInputElement);
var copyButton = byId("token-copy", HTMLButtonElement);
var nameInput = byId("token-name", HTMLInputElement);
var createButton = byId("token-create", HTMLButtonElement);
var error3 = byId("token-error");
byId("mcp-url").textContent = `${location.origin}/mcp`;
async function request2(url, { method = "GET", body } = {}) {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin"
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error?.message ?? `Request failed (${response.status})`);
  }
  return data;
}
function formatDate(timestamp) {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(timestamp);
}
function showError2(message) {
  error3.textContent = message;
  error3.hidden = !message;
}
function row(token) {
  const item = document.createElement("li");
  item.className = "token";
  const text = document.createElement("div");
  text.className = "token-text";
  const name = document.createElement("span");
  name.className = "token-name";
  name.textContent = token.name;
  const meta = document.createElement("span");
  meta.className = "token-meta";
  const used = token.last_used_at ? `last used ${formatDate(token.last_used_at)}` : "never used";
  meta.textContent = `Created ${formatDate(token.created_at)}, ${used}`;
  text.append(name, meta);
  const revoke = document.createElement("button");
  revoke.type = "button";
  revoke.className = "text-button";
  revoke.textContent = "Revoke";
  revoke.setAttribute("aria-label", `Revoke ${token.name}`);
  revoke.addEventListener("click", () => confirmRevoke(token));
  item.append(text, revoke);
  return item;
}
async function confirmRevoke(token) {
  const revoked = await openDialog({
    heading: "Revoke token?",
    text: `Agents using “${token.name}” will lose access right away. This cannot be undone.`,
    confirmLabel: "Revoke",
    danger: true,
    onSubmit: async () => {
      try {
        await request2(`/api/tokens/${encodeURIComponent(token.id)}`, { method: "DELETE" });
      } catch (problem) {
        return problem.message;
      }
    }
  });
  if (revoked) {
    await loadTokens();
  }
}
async function loadTokens() {
  showError2("");
  try {
    const { items } = await request2("/api/tokens");
    const active = items.filter((token) => token.revoked_at === null);
    list3.replaceChildren(...active.map(row));
    empty.hidden = active.length > 0;
  } catch (problem) {
    showError2(problem.message);
  }
}
function forgetNewToken() {
  fresh.hidden = true;
  freshValue.value = "";
  copyButton.textContent = "Copy";
}
async function createToken() {
  const name = nameInput.value.trim();
  if (!name) {
    showError2("Give the token a name, such as the agent that will use it.");
    nameInput.focus();
    return;
  }
  createButton.disabled = true;
  showError2("");
  try {
    const created = await request2("/api/tokens", { method: "POST", body: { name } });
    nameInput.value = "";
    await loadTokens();
    freshValue.value = created.token;
    copyButton.textContent = "Copy";
    fresh.hidden = false;
    freshValue.focus();
    freshValue.select();
  } catch (problem) {
    showError2(problem.message);
  } finally {
    createButton.disabled = false;
  }
}
createButton.addEventListener("click", createToken);
nameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    createToken();
  }
});
copyButton.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(freshValue.value);
    copyButton.textContent = "Copied";
  } catch {
    freshValue.select();
  }
});

// web/settings.ts
var READING_SIZES = ["sm", "md", "lg", "xl", "2xl", "full"];
var DEFAULT_READING_SIZE = "md";
var STORAGE_KEY = "trama.readingSize";
var dialog3 = byId("settings-dialog", HTMLDialogElement);
var readingSize = byId("reading-size");
var tabs = [...dialog3.querySelectorAll('[role="tab"]')].filter((tab) => {
  const shown = config.settings?.[tab.dataset.setting ?? ""] === true;
  if (!shown) {
    tab.hidden = true;
    panelOf(tab).hidden = true;
  }
  return shown;
});
byId("settings").hidden = tabs.length === 0;
function panelOf(tab) {
  return byId(tab.getAttribute("aria-controls") ?? "");
}
var currentTab = tabs[0];
function storedReadingSize() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value !== null && READING_SIZES.includes(value) ? value : DEFAULT_READING_SIZE;
  } catch {
    return DEFAULT_READING_SIZE;
  }
}
function applyReadingSize(size) {
  document.documentElement.dataset.reading = size;
}
applyReadingSize(storedReadingSize());
readingSize.addEventListener("change", (event) => {
  const size = event.target.value;
  if (!READING_SIZES.includes(size))
    return;
  applyReadingSize(size);
  try {
    localStorage.setItem(STORAGE_KEY, size);
  } catch {}
});
function selectTab(tab) {
  currentTab = tab;
  for (const other of tabs) {
    const selected = other === tab;
    other.setAttribute("aria-selected", String(selected));
    other.tabIndex = selected ? 0 : -1;
    panelOf(other).hidden = !selected;
  }
  if (tab.id === "settings-tab-mcp") {
    loadTokens();
  } else if (tab.id === "settings-tab-sync") {
    loadSyncSettings();
  }
}
for (const tab of tabs) {
  tab.addEventListener("click", () => selectTab(tab));
}
find(dialog3, '[role="tablist"]').addEventListener("keydown", (event) => {
  const index = tabs.indexOf(document.activeElement);
  if (index === -1)
    return;
  let next;
  if (event.key === "ArrowDown" || event.key === "ArrowRight")
    next = tabs[(index + 1) % tabs.length];
  else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
    next = tabs[(index - 1 + tabs.length) % tabs.length];
  else if (event.key === "Home")
    next = tabs[0];
  else if (event.key === "End")
    next = tabs[tabs.length - 1];
  else
    return;
  event.preventDefault();
  if (!next)
    return;
  selectTab(next);
  next.focus();
});
function openSettings() {
  const size = document.documentElement.dataset.reading;
  for (const input of readingSize.querySelectorAll("input")) {
    input.checked = input.value === size;
  }
  if (currentTab)
    selectTab(currentTab);
  dialog3.showModal();
  currentTab?.focus();
}
dialog3.addEventListener("close", forgetNewToken);

// web/toolbar.ts
var MAC2 = /Mac|iPhone|iPad/.test(navigator.platform);
function shortcutLabel(keys) {
  return MAC2 ? "⌘" + keys.replace("Shift+", "⇧") : "Ctrl+" + keys;
}
function createToolbar(toolbar, editor) {
  const select = find(toolbar, "select[data-action]", HTMLSelectElement);
  const buttons = [...toolbar.querySelectorAll("button[data-action]")];
  for (const button of buttons) {
    const label = button.getAttribute("aria-label") ?? "";
    const keys = button.dataset.shortcut;
    button.title = keys ? `${label} (${shortcutLabel(keys)})` : label;
    if (keys) {
      button.setAttribute("aria-keyshortcuts", (MAC2 ? "Meta+" : "Control+") + keys);
    }
  }
  toolbar.addEventListener("mousedown", (event) => {
    if (closest(event.target, "button")) {
      event.preventDefault();
    }
  });
  toolbar.addEventListener("click", (event) => {
    const button = closest(event.target, "button[data-action]");
    if (button && !button.disabled && button.dataset.action) {
      editor.run(button.dataset.action);
    }
  });
  select.addEventListener("change", () => editor.run("block", select.value));
  toolbar.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
      return;
    if (event.target === select)
      return;
    const controls = [select, ...buttons].filter((control) => !control.disabled);
    const index = controls.indexOf(document.activeElement);
    if (index === -1)
      return;
    event.preventDefault();
    const next = controls[(index + (event.key === "ArrowRight" ? 1 : controls.length - 1)) % controls.length];
    next?.focus();
  });
  function press(action, pressed, disabled = false) {
    const button = find(toolbar, `button[data-action="${action}"]`, HTMLButtonElement);
    if (button.hasAttribute("aria-pressed")) {
      button.setAttribute("aria-pressed", String(pressed));
    }
    button.disabled = disabled;
  }
  function update() {
    const state = editor.state();
    toolbar.hidden = state === null;
    if (state === null)
      return;
    const inCode = state.codeBlock;
    const inTable = state.table;
    press("bold", state.bold, inCode);
    press("italic", state.italic, inCode);
    press("code", state.code, inCode);
    press("link", state.link, inCode);
    press("ul", state.list === "ul", inCode || inTable);
    press("ol", state.list === "ol", inCode || inTable);
    press("quote", state.quote, inTable);
    press("codeblock", inCode, state.inItem || inTable);
    press("table", false, inCode || inTable);
    press("rule", false, inTable);
    press("image", false, inCode);
    press("undo", false, !state.canUndo);
    press("redo", false, !state.canRedo);
    select.value = state.block;
    select.disabled = inCode || state.inItem || inTable;
  }
  return { update };
}

// web/viewer.ts
var SVG2 = "http://www.w3.org/2000/svg";
var STEP = 1.25;
var ICONS = {
  zoomOut: [["circle", { cx: 11, cy: 11, r: 6.5 }], ["path", { d: "M20 20l-4.4-4.4" }], ["path", { d: "M8 11h6" }]],
  zoomIn: [["circle", { cx: 11, cy: 11, r: 6.5 }], ["path", { d: "M20 20l-4.4-4.4" }], ["path", { d: "M8 11h6" }], ["path", { d: "M11 8v6" }]],
  fit: [["path", { d: "M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8" }], ["path", { d: "M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8" }], ["path", { d: "M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16" }], ["path", { d: "M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" }], ["rect", { x: 8, y: 8.5, width: 8, height: 7, rx: 1 }]],
  actual: [["rect", { x: 3.5, y: 5.5, width: 17, height: 13, rx: 2 }], ["path", { d: "M8 10l1.5-1v6" }], ["path", { d: "M14.5 10l1.5-1v6" }], ["path", { d: "M12 11v.01" }], ["path", { d: "M12 14v.01" }]],
  rotateLeft: [["path", { d: "M4.5 4.5v5h5" }], ["path", { d: "M5 13.5a7.5 7.5 0 1 0 1.8-6.9L4.5 9.5" }]],
  rotateRight: [["path", { d: "M19.5 4.5v5h-5" }], ["path", { d: "M19 13.5a7.5 7.5 0 1 1-1.8-6.9l2.3 2.9" }]],
  reset: [["path", { d: "M19.5 9A8 8 0 0 0 5 7.5" }], ["path", { d: "M4.5 4v4h4" }], ["path", { d: "M4.5 15A8 8 0 0 0 19 16.5" }], ["path", { d: "M19.5 20v-4h-4" }]],
  fullscreen: [["path", { d: "M14 4h6v6" }], ["path", { d: "M20 4l-6.5 6.5" }], ["path", { d: "M10 20H4v-6" }], ["path", { d: "M4 20l6.5-6.5" }]],
  exitFullscreen: [["path", { d: "M14 4v6h6" }], ["path", { d: "M20 4l-6 6" }], ["path", { d: "M10 20v-6H4" }], ["path", { d: "M4 20l6-6" }]],
  download: [["path", { d: "M12 4v11" }], ["path", { d: "M7.5 10.5L12 15l4.5-4.5" }], ["path", { d: "M5 19.5h14" }]]
};
function setIcon(button, shapes) {
  const svg = document.createElementNS(SVG2, "svg");
  const attributes = { viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
  for (const [name, value] of Object.entries(attributes)) {
    svg.setAttribute(name, String(value));
  }
  for (const [tag, shapeAttributes] of shapes) {
    const shape = document.createElementNS(SVG2, tag);
    for (const [name, value] of Object.entries(shapeAttributes)) {
      shape.setAttribute(name, String(value));
    }
    svg.append(shape);
  }
  button.replaceChildren(svg);
}
function control(label, shapes) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tool";
  button.title = label;
  button.setAttribute("aria-label", label);
  setIcon(button, shapes);
  return button;
}
function createImageViewer({
  src,
  alt,
  vector = false,
  download
}) {
  const image = document.createElement("img");
  image.className = "viewer-image";
  image.alt = alt;
  image.draggable = false;
  const stage = document.createElement("div");
  stage.className = "viewer-stage";
  stage.append(image);
  const zoomOut = control("Zoom out", ICONS.zoomOut);
  const zoomIn = control("Zoom in", ICONS.zoomIn);
  const level = document.createElement("output");
  level.className = "viewer-level";
  level.setAttribute("aria-live", "polite");
  const fit = control("Fit to screen", ICONS.fit);
  const actual = control("Actual size", ICONS.actual);
  const rotateLeft = control("Rotate left", ICONS.rotateLeft);
  const rotateRight = control("Rotate right", ICONS.rotateRight);
  const reset = control("Reset", ICONS.reset);
  const fullscreen = control("Full screen", ICONS.fullscreen);
  fullscreen.hidden = !document.fullscreenEnabled;
  const controls = document.createElement("div");
  controls.className = "viewer-controls";
  controls.setAttribute("role", "toolbar");
  controls.setAttribute("aria-label", "Image controls");
  controls.append(zoomOut, level, zoomIn, fit, actual, rotateLeft, rotateRight, reset, fullscreen);
  if (download) {
    const link = document.createElement("a");
    link.className = "tool";
    link.href = download.href;
    link.download = download.name;
    link.title = "Download";
    link.setAttribute("aria-label", "Download");
    setIcon(link, ICONS.download);
    controls.append(link);
  }
  const buttons = [zoomOut, zoomIn, fit, actual, rotateLeft, rotateRight, reset, fullscreen];
  for (const button of buttons) {
    button.disabled = true;
  }
  const root = document.createElement("div");
  root.className = "viewer";
  root.dataset.state = "loading";
  root.append(controls, stage);
  let width = 0;
  let height = 0;
  let scale = 1;
  let rotation = 0;
  let x = 0;
  let y = 0;
  let fitted = true;
  function fitScale() {
    const turned = rotation % 180 !== 0;
    const w = turned ? height : width;
    const h = turned ? width : height;
    const scaled = Math.min(stage.clientWidth / w, stage.clientHeight / h);
    return vector ? scaled : Math.min(scaled, 1);
  }
  function limits() {
    const base = Math.min(fitScale(), 1);
    return [base / 4, Math.max(base, 1) * 16];
  }
  function render() {
    image.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${rotation}deg) scale(${scale})`;
    level.textContent = `${Math.round(scale * 100)}%`;
    const [min, max] = limits();
    zoomOut.disabled = scale <= min + 0.000001;
    zoomIn.disabled = scale >= max - 0.000001;
  }
  function applyFit() {
    scale = fitScale();
    x = 0;
    y = 0;
    fitted = true;
    render();
  }
  function zoomTo(next, px = 0, py = 0) {
    const [min, max] = limits();
    const clamped = Math.min(max, Math.max(min, next));
    const ratio = clamped / scale;
    x = px - (px - x) * ratio;
    y = py - (py - y) * ratio;
    scale = clamped;
    fitted = false;
    render();
  }
  function fromCenter(clientX, clientY) {
    const box = stage.getBoundingClientRect();
    return [clientX - box.left - box.width / 2, clientY - box.top - box.height / 2];
  }
  function rotate(by) {
    rotation = (rotation + by + 360) % 360;
    if (fitted) {
      applyFit();
    } else {
      render();
    }
  }
  image.addEventListener("load", () => {
    width = image.naturalWidth || stage.clientWidth;
    height = image.naturalHeight || stage.clientHeight;
    image.style.width = `${width}px`;
    image.style.height = `${height}px`;
    root.dataset.state = "ready";
    for (const button of buttons) {
      button.disabled = false;
    }
    applyFit();
  });
  image.addEventListener("error", () => {
    root.dataset.state = "error";
    level.hidden = true;
    for (const button of buttons) {
      button.hidden = true;
    }
    stage.replaceChildren(Object.assign(document.createElement("p"), { className: "viewer-note", textContent: "The image could not be shown." }));
  });
  zoomOut.addEventListener("click", () => zoomTo(scale / STEP));
  zoomIn.addEventListener("click", () => zoomTo(scale * STEP));
  fit.addEventListener("click", applyFit);
  actual.addEventListener("click", () => {
    x = 0;
    y = 0;
    zoomTo(1);
  });
  rotateLeft.addEventListener("click", () => rotate(-90));
  rotateRight.addEventListener("click", () => rotate(90));
  reset.addEventListener("click", () => {
    rotation = 0;
    applyFit();
  });
  fullscreen.addEventListener("click", () => {
    if (document.fullscreenElement === root) {
      document.exitFullscreen();
    } else {
      root.requestFullscreen().catch(() => {});
    }
  });
  root.addEventListener("fullscreenchange", () => {
    const full = document.fullscreenElement === root;
    fullscreen.title = full ? "Exit full screen" : "Full screen";
    fullscreen.setAttribute("aria-label", fullscreen.title);
    setIcon(fullscreen, full ? ICONS.exitFullscreen : ICONS.fullscreen);
  });
  stage.addEventListener("wheel", (event) => {
    if (root.dataset.state !== "ready") {
      return;
    }
    event.preventDefault();
    const delta = event.deltaMode === 0 ? event.deltaY : event.deltaY * 40;
    const speed = event.ctrlKey ? 0.01 : 0.002;
    zoomTo(scale * Math.exp(-delta * speed), ...fromCenter(event.clientX, event.clientY));
  }, { passive: false });
  const pointers = new Map;
  let gesture = null;
  function startGesture() {
    const points = [...pointers.values()];
    const [a, b] = points;
    if (points.length === 1 && a) {
      gesture = { kind: "pan", from: a, x, y };
    } else if (points.length === 2 && a && b) {
      gesture = { kind: "pinch", distance: Math.hypot(a.x - b.x, a.y - b.y), scale, mid: [(a.x + b.x) / 2, (a.y + b.y) / 2], x, y };
    } else {
      gesture = null;
    }
  }
  stage.addEventListener("pointerdown", (event) => {
    if (root.dataset.state !== "ready" || event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {}
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    root.dataset.dragging = "true";
    startGesture();
  });
  stage.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId) || gesture === null) {
      return;
    }
    const point = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, point);
    if (gesture.kind === "pan") {
      x = gesture.x + point.x - gesture.from.x;
      y = gesture.y + point.y - gesture.from.y;
      fitted = false;
      render();
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const [min, max] = limits();
      const next = Math.min(max, Math.max(min, gesture.scale * Math.hypot(a.x - b.x, a.y - b.y) / gesture.distance));
      const [fromX, fromY] = fromCenter(...gesture.mid);
      const [toX, toY] = fromCenter((a.x + b.x) / 2, (a.y + b.y) / 2);
      x = toX - (fromX - gesture.x) * (next / gesture.scale);
      y = toY - (fromY - gesture.y) * (next / gesture.scale);
      scale = next;
      fitted = false;
      render();
    }
  });
  function endPointer(event) {
    if (!pointers.delete(event.pointerId)) {
      return;
    }
    if (pointers.size === 0) {
      delete root.dataset.dragging;
    }
    startGesture();
  }
  stage.addEventListener("pointerup", endPointer);
  stage.addEventListener("pointercancel", endPointer);
  const resize = new ResizeObserver(() => {
    if (root.dataset.state === "ready" && fitted) {
      applyFit();
    }
  });
  resize.observe(stage);
  image.src = src;
  return {
    element: root,
    destroy() {
      resize.disconnect();
      if (document.fullscreenElement === root) {
        document.exitFullscreen().catch(() => {});
      }
    }
  };
}

// web/app.ts
var DOC_PREFIX = "/d/";
var WIDE = window.matchMedia("(min-width: 960px)");
var MAX_LIST_PAGES = 50;
var SAVE_DELAY = 1000;
var MAX_FILE_BYTES = 10 * 1024 * 1024;
var MAX_DOCUMENT_BYTES = 1024 * 1024;
var IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];
var DESKTOP = document.documentElement.dataset.shell === "desktop";
var app = byId("app");
var drawer = byId("drawer");
var newDoc = byId("new-doc");
var uploadButton = byId("upload");
var signOut = byId("sign-out");
var settingsButton = byId("settings");
var searchButton = byId("search");
var fileInput = byId("file-input", HTMLInputElement);
var dropRoot = byId("drop-root");
var drawerToggle = byId("drawer-toggle");
var scrim = byId("scrim");
var docList = byId("doc-list");
var article = byId("doc");
var details = byId("details");
var barPath = byId("bar-path");
var modeSwitch = byId("mode-switch");
var raw = byId("raw", HTMLTextAreaElement);
var statusText = byId("status-text");
var statusRetry = byId("status-retry");
var syncStatus = byId("sync-status");
var conflict = byId("conflict");
var conflictReload = byId("conflict-reload");
var conflictOverwrite = byId("conflict-overwrite");
var navigation = 0;
var current = null;
var viewing = null;
var viewedFile = null;
var viewer = null;
var viewerUrl = null;
var previews = 0;
var saveTimer = null;
var saveQueue = Promise.resolve();
var saving = 0;
var rawMode = false;

class ApiError extends Error {
  status;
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
async function api(url, { method = "GET", body, raw } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  } else if (raw !== undefined) {
    headers["Content-Type"] = "application/octet-stream";
  }
  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? raw : JSON.stringify(body),
    credentials: "same-origin"
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.error?.message);
  }
  return response.status === 204 ? null : response.json();
}
function el3(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}
function formatDate2(timestamp) {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(timestamp);
}
function folderOf(path) {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}
function displayPath(path) {
  return `/${path}`;
}
function setPath(path) {
  barPath.textContent = path ? displayPath(path) : "";
}
function baseName2(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}
function joinPath(folder, name) {
  return folder === "" ? name : `${folder}/${name}`;
}
function isDocPath(path) {
  return path.endsWith(".md");
}
function formatSize(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}
var SVG3 = "http://www.w3.org/2000/svg";
var PLUS = [["path", { d: "M12 6v12" }], ["path", { d: "M6 12h12" }]];
var MORE = [6, 12, 18].map((cx) => ["circle", { cx, cy: 12, r: 1.1, fill: "currentColor" }]);
var UPLOAD = [["path", { d: "M12 15V6" }], ["path", { d: "M8.5 9.5L12 6l3.5 3.5" }], ["path", { d: "M6 14.5v2.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-2.5" }]];
var FILE_ICON = [["path", { d: "M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" }], ["path", { d: "M14 3.5V8h4.5" }]];
var IMAGE_ICON = [["rect", { x: 4, y: 5, width: 16, height: 14, rx: 2 }], ["circle", { cx: 9, cy: 10, r: 1.25 }], ["path", { d: "M20 15l-4.5-4.5L7 19" }]];
var PDF_ICON = [...FILE_ICON, ["path", { d: "M9 13h6" }], ["path", { d: "M9 16.5h4" }]];
var DOC_ICON = [...FILE_ICON, ["path", { d: "M9 12h6" }], ["path", { d: "M9 15h6" }], ["path", { d: "M9 18h3.5" }]];
function isSvg(file) {
  return file.content_type === "application/octet-stream" && file.path.toLowerCase().endsWith(".svg");
}
function fileIcon(file) {
  if (IMAGE_TYPES.includes(file.content_type) || isSvg(file)) {
    return IMAGE_ICON;
  }
  return file.content_type === "application/pdf" ? PDF_ICON : FILE_ICON;
}
function icon(shapes) {
  const svg = document.createElementNS(SVG3, "svg");
  const attributes = { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "aria-hidden": "true" };
  for (const [name, value] of Object.entries(attributes)) {
    svg.setAttribute(name, String(value));
  }
  for (const [tag, shapeAttributes] of shapes) {
    const shape = document.createElementNS(SVG3, tag);
    for (const [name, value] of Object.entries(shapeAttributes)) {
      shape.setAttribute(name, String(value));
    }
    svg.append(shape);
  }
  return svg;
}
function rowButton(action, label, shapes) {
  return el3("button", { class: "row-action", type: "button", "data-action": action, "aria-label": label, title: label }, [icon(shapes)]);
}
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
async function loadPages(url) {
  const items = [];
  let cursor = null;
  for (let page = 0;page < MAX_LIST_PAGES; page++) {
    const params = new URLSearchParams({ limit: "200" });
    if (cursor) {
      params.set("cursor", cursor);
    }
    const body = await api(`${url}?${params}`);
    items.push(...body.items);
    cursor = body.next_cursor;
    if (!cursor) {
      break;
    }
  }
  return items;
}
async function loadList() {
  const [documents, files] = await Promise.all([loadPages("/api/documents"), loadPages("/api/files")]);
  return [...documents.map((item) => ({ ...item, kind: "doc" })), ...files.map((item) => ({ ...item, kind: "file" }))];
}
function byPath(a, b) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}
function buildTree(items) {
  const root = { path: "", items: [], folders: new Map };
  const folderNode = (path) => {
    if (path === "") {
      return root;
    }
    const parent = folderNode(folderOf(path));
    let folder = parent.folders.get(path);
    if (!folder) {
      folder = { path, items: [], folders: new Map };
      parent.folders.set(path, folder);
    }
    return folder;
  };
  for (const item of items) {
    folderNode(folderOf(item.path)).items.push(item);
  }
  return root;
}
var openFolders = new Set;
var CHEVRON = [["path", { d: "M10 7.5l4.5 4.5-4.5 4.5" }]];
function itemRow(item) {
  if (item.kind === "file") {
    const name = baseName2(item.path);
    return el3("div", { class: "row doc-row" }, [
      el3("a", { class: "doc-link file-link", href: docHref(item.path), "data-path": item.path, "data-kind": "file", title: item.path, draggable: "true" }, [
        icon(fileIcon(item)),
        el3("span", { class: "file-name" }, [name])
      ]),
      rowButton("file-menu", `Actions for ${name}`, MORE)
    ]);
  }
  return el3("div", { class: "row doc-row" }, [
    el3("a", { class: "doc-link", href: docHref(item.path), "data-path": item.path, "data-kind": "doc", title: item.path, draggable: "true" }, [item.title]),
    rowButton("doc-menu", `Actions for ${item.title}`, MORE)
  ]);
}
function folderSection(node, index) {
  const folder = node.path;
  const open = openFolders.has(folder);
  const id = `folder-${index.next++}`;
  const children = el3("div", { class: "folder-children", id }, [
    ...node.items.sort(byPath).map(itemRow),
    ...[...node.folders.values()].sort(byPath).map((child) => folderSection(child, index))
  ]);
  children.hidden = !open;
  return el3("section", { class: "group", "data-drop": folder, "aria-label": folder }, [
    el3("div", { class: "row folder-row", draggable: "true", "data-folder": folder }, [
      el3("button", { class: "folder-toggle", type: "button", "data-action": "toggle", "aria-expanded": String(open), "aria-controls": id, title: folder }, [
        icon(CHEVRON),
        el3("span", { class: "folder" }, [baseName2(folder)])
      ]),
      rowButton("upload", `Upload files to ${folder}`, UPLOAD),
      rowButton("new", `New document in ${folder}`, PLUS),
      rowButton("folder-menu", `Actions for folder ${folder}`, MORE)
    ]),
    children
  ]);
}
function listSignature(items) {
  return items.map((item) => [item.kind, item.path, item.kind === "doc" ? item.title : item.content_type].join("\t")).sort().join(`
`);
}
var shownList = null;
var listItems = [];
function renderList(items) {
  shownList = listSignature(items);
  listItems = items;
  closeMenu();
  docList.replaceChildren();
  if (items.length === 0) {
    docList.append(el3("p", { class: "drawer-note" }, ["Nothing here yet."]));
    return;
  }
  const tree = buildTree(items);
  if (tree.items.length > 0) {
    docList.append(el3("section", { class: "group", "data-drop": "" }, tree.items.sort(byPath).map(itemRow)));
  }
  const index = { next: 0 };
  for (const node of [...tree.folders.values()].sort(byPath)) {
    docList.append(folderSection(node, index));
  }
}
function setFolderOpen(folder, open) {
  if (open) {
    openFolders.add(folder);
  } else {
    openFolders.delete(folder);
  }
  const row = [...docList.querySelectorAll(".folder-row")].find((candidate) => candidate.dataset.folder === folder);
  if (row) {
    find(row, ".folder-toggle").setAttribute("aria-expanded", String(open));
    row.nextElementSibling.hidden = !open;
  }
}
function revealFolder(folder) {
  for (let path = folder;path !== ""; path = folderOf(path)) {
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
function markCurrent(path) {
  if (path) {
    revealFolder(folderOf(path));
  }
  for (const link of docList.querySelectorAll(".doc-link")) {
    if (link.dataset.path === path) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }
}
var STATUS = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
  error: "Couldn't save",
  conflict: "Not saved",
  signedOut: "Not saved · signed out"
};
function setStatus(state) {
  statusText.textContent = STATUS[state];
  statusRetry.hidden = state !== "error";
}
function showConflict(visible) {
  conflict.hidden = !visible;
}
function currentMarkdown() {
  return rawMode ? raw.value : serializeMarkdown(article);
}
function hasUnsavedChanges() {
  return current !== null && (saveTimer !== null || saving > 0 || currentMarkdown() !== current.saved);
}
function setDetails(path, updatedAt) {
  setPath(path);
  details.textContent = `Updated ${formatDate2(updatedAt)}`;
}
function updateTitle(meta) {
  document.title = `${meta.title} · Trama`;
  setDetails(meta.path, meta.updated_at);
  article.setAttribute("aria-label", meta.title);
  const item = listItems.find((candidate) => candidate.kind === "doc" && candidate.path === meta.path);
  if (item?.kind === "doc") {
    item.title = meta.title;
  }
  for (const link of docList.querySelectorAll(".doc-link")) {
    if (link.dataset.path === meta.path) {
      link.textContent = meta.title;
    }
  }
}
async function persist(overwrite) {
  const session = current;
  if (!session || session.conflict && !overwrite) {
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
async function putDocument(path, body) {
  try {
    return await api(`/api/documents/${encodePath(path)}`, { method: "PUT", body });
  } catch (error) {
    if (DESKTOP && error instanceof ApiError && error.status === 404) {
      return api("/api/documents", { method: "POST", body: { path, content: body.content } });
    }
    throw error;
  }
}
function save2(overwrite = false) {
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
  saveTimer = setTimeout(save2, SAVE_DELAY);
}
async function leaveCurrent() {
  if (!current) {
    return true;
  }
  if (saveTimer !== null || saving > 0 || currentMarkdown() !== current.saved) {
    await save2();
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
var toolbar = null;
var editor = createEditor(article, {
  onChange: scheduleSave,
  onSave: () => save2(),
  onOpenLink: openLink,
  onState: () => toolbar?.update(),
  onPickImages: (range) => pickFiles(IMAGE_TYPES.join(","), (files) => addImages(files, range)),
  onDropFiles: (files, range) => addImages(files, range)
});
toolbar = createToolbar(byId("toolbar"), editor);
settingsButton.addEventListener("click", openSettings);
var search = createSearch({
  items: () => listItems,
  search: async (query) => (await api(`/api/search?${new URLSearchParams({ q: query, limit: "20" })}`)).items,
  open: (path) => navigate(docHref(path)),
  icon: (item) => icon(item.kind === "doc" ? DOC_ICON : fileIcon(item))
});
searchButton.title = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "Search (⌘⇧F)" : "Search (Ctrl+Shift+F)";
searchButton.addEventListener("click", () => {
  closeMenu();
  search.open();
});
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
    event.preventDefault();
    if (search.isOpen() || !isDialogOpen()) {
      closeMenu();
      search.open();
    }
  }
}, true);
signOut.addEventListener("click", async () => {
  if (await leaveCurrent()) {
    window.location.assign("/cdn-cgi/access/logout");
  }
});
statusRetry.addEventListener("click", () => save2());
conflictOverwrite.addEventListener("click", () => save2(true));
conflictReload.addEventListener("click", () => {
  if (current) {
    current.conflict = false;
    loadDocument(current.path);
  }
});
window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedChanges()) {
    save2();
    event.preventDefault();
    event.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && saveTimer !== null) {
    save2();
  }
});
function fitRaw() {
  const { scrollY } = window;
  raw.style.height = "auto";
  raw.style.height = `${raw.scrollHeight}px`;
  window.scrollTo(0, scrollY);
}
function showMode() {
  article.hidden = rawMode;
  raw.hidden = !rawMode;
  for (const button of modeSwitch.querySelectorAll("[data-mode]")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === "raw" === rawMode));
  }
}
async function setMode(mode) {
  const session = current;
  if (!session || mode === "raw" === rawMode) {
    return;
  }
  if (mode === "raw") {
    const markdown = serializeMarkdown(article);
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
    await save2();
  }
  if (session !== current || !rawMode) {
    return;
  }
  const markdown = raw.value;
  rawMode = false;
  editor.load(renderMarkdown(markdown));
  showMode();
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
    save2();
  }
});
window.addEventListener("resize", () => {
  if (rawMode) {
    fitRaw();
  }
});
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
function showNotice(title, message) {
  closeDocument();
  article.setAttribute("aria-live", "polite");
  article.replaceChildren(el3("div", { class: "notice" }, [el3("strong", {}, [title]), message]));
}
async function loadDocument(path) {
  const loading = ++navigation;
  closeDocument();
  article.setAttribute("aria-busy", "true");
  setPath(path);
  details.textContent = "";
  try {
    const doc = await api(`/api/documents/${encodePath(path)}`);
    if (loading !== navigation) {
      return;
    }
    article.removeAttribute("aria-live");
    editor.load(renderMarkdown(doc.content));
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
function fileKind(file) {
  if (IMAGE_TYPES.includes(file.content_type)) {
    return `${file.content_type.slice("image/".length).toUpperCase()} image`;
  }
  if (isSvg(file)) {
    return "SVG image";
  }
  return file.content_type === "application/pdf" ? "PDF" : "File";
}
function imageMarkdown(path) {
  const name = baseName2(path);
  const dot = name.lastIndexOf(".");
  const alt = (dot > 0 ? name.slice(0, dot) : name).replace(/[\\[\]]/g, (char) => "\\" + char);
  return `![${alt}](${fileUrl(path).replace(/[()]/g, (char) => "\\" + char)})`;
}
function textButton(label, attributes = {}) {
  return el3("button", { class: "text-button", type: "button", ...attributes }, [label]);
}
function showFile(file, fresh = false) {
  const name = baseName2(file.path);
  const url = fileUrl(file.path);
  const image = IMAGE_TYPES.includes(file.content_type);
  viewing = file.path;
  viewedFile = file;
  document.title = `${name} · Trama`;
  setPath(file.path);
  details.textContent = `Uploaded ${formatDate2(file.created_at)}`;
  article.removeAttribute("aria-live");
  article.setAttribute("aria-label", name);
  const actions = el3("div", { class: "file-actions" });
  const download = el3("a", { class: "text-button strong", href: url, download: name }, ["Download"]);
  if (!image) {
    actions.append(download);
  }
  if (file.content_type === "application/pdf") {
    actions.append(el3("a", { class: "text-button", href: url, target: "_blank", rel: "noopener" }, ["Open"]));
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
      setTimeout(() => copy.textContent = "Copy markdown", 1500);
    });
    actions.append(copy);
  }
  const src = fresh ? `${url}?v=${Date.now()}` : url;
  closeViewer();
  let preview = [];
  if (image) {
    viewer = createImageViewer({ src, alt: name, download: { href: url, name } });
    preview = [viewer.element];
  } else if (isSvg(file)) {
    const slot = el3("div", { class: "viewer" }, [el3("p", { class: "viewer-note" }, ["Loading…"])]);
    preview = [slot];
    showSvg(slot, src, name, download);
  }
  article.replaceChildren(el3("div", { class: "file-view" }, [
    el3("h1", { class: "file-title" }, [name]),
    el3("p", { class: "file-meta" }, [`${fileKind(file)} · ${formatSize(file.size)} · Uploaded by ${file.created_by}`]),
    ...preview,
    actions
  ]));
}
var SVG_START = /^\s*(?:<\?[\s\S]*?\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?\s*>\s*)*<svg[\s>/]/i;
async function showSvg(slot, src, name, download) {
  const shown = previews;
  let bytes;
  try {
    const response = await fetch(src, { credentials: "same-origin" });
    if (!response.ok) {
      throw new ApiError(response.status);
    }
    bytes = await response.arrayBuffer();
  } catch (error) {
    console.error(error);
    if (shown === previews) {
      slot.replaceChildren(el3("p", { class: "viewer-note" }, ["The image could not be loaded."]));
    }
    return;
  }
  if (shown !== previews) {
    return;
  }
  if (!SVG_START.test(new TextDecoder().decode(bytes.slice(0, 64 * 1024)))) {
    slot.replaceChildren(el3("p", { class: "viewer-note" }, ["This file is not an SVG image."]));
    return;
  }
  viewerUrl = URL.createObjectURL(new Blob([bytes], { type: "image/svg+xml" }));
  viewer = createImageViewer({ src: viewerUrl, alt: name, vector: true, download: { href: download.getAttribute("href") ?? "", name } });
  download.remove();
  slot.replaceWith(viewer.element);
}
async function loadFile(path) {
  const loading = ++navigation;
  closeDocument();
  article.setAttribute("aria-busy", "true");
  setPath(path);
  details.textContent = "";
  try {
    const file = await api(`/api/files/${encodePath(path)}`);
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
async function navigate(href) {
  if (!WIDE.matches) {
    setDrawer(false);
  }
  if (href === window.location.pathname || !await leaveCurrent()) {
    return;
  }
  window.history.pushState(null, "", href);
  await route();
}
document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  const link = closest(event.target, "a[href]");
  if (!link || link.target || link.isContentEditable || link.origin !== window.location.origin) {
    return;
  }
  if (link.pathname === "/" || link.pathname.startsWith(DOC_PREFIX)) {
    event.preventDefault();
    navigate(link.pathname);
  }
});
window.addEventListener("popstate", async () => {
  if (current && currentPath() !== current.path && !await leaveCurrent()) {
    window.history.pushState(null, "", docHref(current.path));
    markCurrent(current.path);
    return;
  }
  route();
});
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
async function settle(affected) {
  if (current && affected(current.path)) {
    await save2();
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
async function createDocument(folder) {
  let created = null;
  const confirmed = await openDialog({
    heading: "New document",
    text: "Use / to put it in a folder.",
    value: folder === "" ? "" : `${folder}/`,
    confirmLabel: "Create",
    onSubmit: async (value) => {
      const path = toDocPath(value);
      if (path === "" || baseName2(path) === ".md") {
        return "Enter a file name.";
      }
      try {
        await api("/api/documents", { method: "POST", body: { path, content: `# ${baseName2(path).slice(0, -".md".length)}
` } });
      } catch (error) {
        return problemFor(error);
      }
      created = path;
    }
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
  } else if (viewing && inside(viewing)) {
    window.history.replaceState(null, "", docHref(joinPath(to, viewing.slice(from.length + 1))));
    route();
  }
  await refreshList();
}
function promptMoveDocument(path) {
  const nameStart = path.length - baseName2(path).length;
  openDialog({
    heading: "Move or rename",
    text: "Use / to put it in a folder.",
    value: path,
    selection: [nameStart, path.length - ".md".length],
    confirmLabel: "Move",
    onSubmit: (value) => {
      const to = toDocPath(value);
      if (to === "" || baseName2(to) === ".md") {
        return "Enter a file name.";
      }
      return to === path ? undefined : moveDocumentTo(path, to);
    }
  });
}
function promptMoveFolder(folder) {
  openDialog({
    heading: "Move or rename folder",
    text: "Everything in it moves too. Use / to put it in another folder.",
    value: folder,
    selection: [folder.length - baseName2(folder).length, folder.length],
    confirmLabel: "Move",
    onSubmit: (value) => {
      const to = toFolder(value);
      if (to === "") {
        return "Enter a folder name.";
      }
      return to === folder ? undefined : moveFolderTo(folder, to);
    }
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
    }
  });
}
newDoc.addEventListener("click", () => createDocument(""));
uploadButton.addEventListener("click", () => pickFiles("", (files) => uploadFiles(files, "")));

class UploadError extends Error {
}
var onPick = null;
function pickFiles(accept, handler) {
  onPick = handler;
  fileInput.accept = accept;
  fileInput.value = "";
  fileInput.click();
}
fileInput.addEventListener("change", () => {
  const files = [...fileInput.files ?? []];
  const handler = onPick;
  onPick = null;
  fileInput.value = "";
  if (files.length > 0 && handler) {
    handler(files);
  }
});
function numbered(name, n) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}
async function uploadFile(file, folder) {
  const markdown = /\.md$/i.test(file.name);
  if (markdown && file.size > MAX_DOCUMENT_BYTES) {
    throw new UploadError("Documents must be at most 1 MB.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new UploadError("Files must be at most 10 MB.");
  }
  const content = markdown ? await file.text() : null;
  const name = markdown ? file.name.replace(/\.md$/i, ".md") : file.name;
  for (let n = 1;n <= 50; n++) {
    const path = joinPath(folder, n === 1 ? name : numbered(name, n));
    try {
      if (markdown) {
        const meta = await api("/api/documents", { method: "POST", body: { path, content } });
        return { kind: "doc", path: meta.path, meta };
      }
      const meta = await api(`/api/files?${new URLSearchParams({ path })}`, { method: "POST", raw: file });
      return { kind: "file", path: meta.path, meta };
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) {
        throw error;
      }
    }
  }
  throw new UploadError("There are too many files with this name.");
}
function uploadProblem(error) {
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
async function uploadFiles(files, folder) {
  revealFolder(folder);
  const uploaded = [];
  const problems = [];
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
    openDialog({ heading, text: problems.join(`
`), confirmLabel: "OK", cancel: false, onSubmit: () => {} });
  }
  return uploaded;
}
async function addImages(files, range) {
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
      onSubmit: () => {}
    });
  }
  if (images.length === 0) {
    return;
  }
  const uploaded = await uploadFiles(images, folderOf(session.path));
  const shown = uploaded.filter((item) => item.kind === "file" && IMAGE_TYPES.includes(item.meta.content_type));
  if (session !== current || shown.length === 0) {
    return;
  }
  editor.insertImages(shown.map((item) => {
    const name = baseName2(item.path);
    const dot = name.lastIndexOf(".");
    return { src: fileUrl(item.path), alt: dot > 0 ? name.slice(0, dot) : name };
  }), range);
}
async function moveFileTo(from, to) {
  let meta;
  try {
    meta = await api("/api/files/move", { method: "POST", body: { from, to } });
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
function promptMoveFile(path) {
  const name = baseName2(path);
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
    }
  });
}
function promptDeleteFile(path) {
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
    }
  });
}
function download(path) {
  const link = el3("a", { href: fileUrl(path), download: baseName2(path), hidden: "" });
  document.body.append(link);
  link.click();
  link.remove();
}
function copyPath(path) {
  navigator.clipboard.writeText(isDocPath(path) ? docHref(path) : fileUrl(path)).catch((error) => console.error(error));
}
docList.addEventListener("click", (event) => {
  const button = closest(event.target, "button[data-action]");
  const row = button?.closest(".row");
  if (!button || !row) {
    return;
  }
  const { action } = button.dataset;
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
      { label: "Delete…", danger: true, run: () => promptDelete(path, title) }
    ]);
  } else if (action === "file-menu") {
    const path = find(row, ".doc-link").dataset.path ?? "";
    toggleMenu(button, baseName2(path), [
      { label: "Copy path", run: () => copyPath(path) },
      { label: "Download", run: () => download(path) },
      { label: "Move or rename…", run: () => promptMoveFile(path) },
      { label: "Delete…", danger: true, run: () => promptDeleteFile(path) }
    ]);
  }
});
var DRAG_TYPE = "application/x-trama-path";
var drag = null;
var dropTarget = null;
function isFileDrag(event) {
  return drag === null && Boolean(event.dataTransfer?.types.includes("Files"));
}
function destination(folder) {
  if (!drag) {
    return null;
  }
  if (drag.kind === "folder" && (folder === drag.path || folder.startsWith(`${drag.path}/`))) {
    return null;
  }
  const to = joinPath(folder, baseName2(drag.path));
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
  transfer.setData(DRAG_TYPE, drag.path);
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
      await uploadFiles([...event.dataTransfer?.files ?? []], zone.dataset.drop ?? "");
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
function watchSyncStatus() {
  let pushed = false;
  let syncing = false;
  const syncNow = byId("sync-now", HTMLButtonElement);
  const show = (text) => {
    syncStatus.textContent = text;
    syncStatus.hidden = !text;
  };
  const setSyncing = (value) => {
    syncing = value;
    syncNow.disabled = value;
    syncNow.setAttribute("aria-busy", String(value));
    syncStatus.setAttribute("aria-live", value ? "off" : "polite");
  };
  const setManual = (manual) => {
    syncNow.hidden = !manual;
  };
  window.addEventListener("trama:sync-status", (event) => {
    pushed = true;
    setSyncing(event.detail?.syncing === true);
    show(String(event.detail?.text ?? ""));
  });
  window.addEventListener("trama:sync-settings", (event) => setManual(event.detail?.manual === true));
  syncNow.addEventListener("click", () => {
    if (syncing)
      return;
    setSyncing(true);
    fetch("/_desktop/sync-now", { method: "POST" }).then((response) => {
      if (!response.ok)
        setSyncing(false);
    }).catch(() => setSyncing(false));
  });
  fetch("/_desktop/state").then((response) => response.ok ? response.json() : null).then((state) => {
    if (pushed)
      return;
    if (typeof state?.status === "string")
      show(state.status);
    setSyncing(state?.syncing === true);
  }).catch(() => {});
  fetch("/_desktop/sync-settings").then((response) => response.ok ? response.json() : null).then((settings) => setManual(settings?.manual === true)).catch(() => {});
}
var listOutdated = false;
var refreshing = null;
var refreshAgain = false;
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
    listOutdated = drag !== null || drawer.dataset.dragging !== undefined;
    if (!listOutdated && listSignature(items) !== shownList) {
      renderList(items);
      markCurrent(currentPath());
    }
  } catch (error) {
    console.error(error);
  }
}
function markDeleted(session) {
  session.deleted = true;
  details.textContent = "Deleted";
}
function reloadInPlace(session, doc) {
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
  await saveQueue;
  if (session !== current) {
    return;
  }
  let doc;
  try {
    doc = await api(`/api/documents/${encodePath(session.path)}`);
  } catch (error) {
    if (session === current && saving === 0 && error instanceof ApiError && error.status === 404) {
      markDeleted(session);
    } else if (!(error instanceof ApiError && error.status === 404)) {
      console.error(error);
    }
    return;
  }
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
    const file = await api(`/api/files/${encodePath(path)}`);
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
app.prepend(drawerToggle);
if (DESKTOP) {
  watchSyncStatus();
  window.addEventListener("trama:folder-changed", refreshLocal);
}
setDrawer(WIDE.matches);
route();
loadList().then((items) => {
  renderList(items);
  markCurrent(currentPath());
}).catch((error) => {
  console.error(error);
  docList.replaceChildren(el3("p", { class: "drawer-note" }, [errorMessage(error)]));
}).finally(() => docList.removeAttribute("aria-busy"));
