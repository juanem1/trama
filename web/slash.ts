// The menu that opens when typing "/" in the editor, listing the blocks it can
// insert. Focus stays in the editor: it moves the active item and chooses it.

import { closest } from "./dom";

export interface SlashCommand {
  id: string;
  label: string;
  hint?: string;
  aliases: string[];
}

export const SLASH_COMMANDS: SlashCommand[] = [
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
  { id: "image", label: "Image", aliases: ["img", "picture", "photo", "upload"] },
];

/** Commands whose label or an alias matches the text typed after "/". */
export function matchCommands(query: string): SlashCommand[] {
  const q = query.trim().toLowerCase();
  if (q === "") return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter(
    (command) =>
      command.label.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)) ||
      command.label.toLowerCase().startsWith(q) ||
      command.aliases.some((alias) => alias.startsWith(q)),
  );
}

export function createSlashMenu(root: HTMLElement, onChoose: (id: string) => void) {
  let node: HTMLElement | null = null;
  let commands: SlashCommand[] = [];
  let index = 0;

  function render(node: HTMLElement) {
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

  function highlight(next: number) {
    index = next;
    for (const [i, item] of [...(node?.querySelectorAll(".slash-menu-item") ?? [])].entries()) {
      item.setAttribute("aria-selected", String(i === index));
      if (i === index) item.scrollIntoView({ block: "nearest" });
    }
    root.setAttribute("aria-activedescendant", `slash-command-${commands[index]?.id}`);
  }

  function place(node: HTMLElement, rect: DOMRect) {
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, document.documentElement.clientWidth - width - 8));
    const below = rect.bottom + 6;
    const top = below + height > window.innerHeight - 8 && rect.top - height - 6 > 8 ? rect.top - height - 6 : below;
    node.style.left = `${left + window.scrollX}px`;
    node.style.top = `${top + window.scrollY}px`;
  }

  /** Opens the menu, or updates it, for `query` under `rect`, the "/" that opened it. */
  function show(query: string, rect: DOMRect) {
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
      // Keep the editor's focus and caret when clicking an item.
      node.addEventListener("mousedown", (event) => event.preventDefault());
      node.addEventListener("click", (event) => {
        const item = closest(event.target, ".slash-menu-item");
        if (item?.dataset.command) onChoose(item.dataset.command);
      });
      node.addEventListener("mousemove", (event) => {
        const item = closest(event.target, ".slash-menu-item");
        const i = item ? commands.findIndex((command) => command.id === item.dataset.command) : -1;
        if (i !== -1 && i !== index) highlight(i);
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

  function move(delta: number) {
    if (commands.length > 0) highlight((index + delta + commands.length) % commands.length);
  }

  /** The id of the highlighted command, or null when nothing matches. */
  function active() {
    return commands[index]?.id ?? null;
  }

  return { show, close, move, active };
}
