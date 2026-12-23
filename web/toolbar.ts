// The floating formatting toolbar. Buttons never take focus from the editor
// on click, so the selection stays where it was.

import { closest, find } from "./dom";
import type { Editor } from "./editor";

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);

function shortcutLabel(keys: string) {
  return MAC ? "⌘" + keys.replace("Shift+", "⇧") : "Ctrl+" + keys;
}

export function createToolbar(toolbar: HTMLElement, editor: Editor) {
  const select = find(toolbar, "select[data-action]", HTMLSelectElement);
  const buttons = [...toolbar.querySelectorAll<HTMLButtonElement>("button[data-action]")];

  for (const button of buttons) {
    const label = button.getAttribute("aria-label") ?? "";
    const keys = button.dataset.shortcut;
    button.title = keys ? `${label} (${shortcutLabel(keys)})` : label;
    if (keys) {
      button.setAttribute("aria-keyshortcuts", (MAC ? "Meta+" : "Control+") + keys);
    }
  }

  // Keep the editor's focus and selection when clicking a button.
  toolbar.addEventListener("mousedown", (event) => {
    if (closest(event.target, "button")) {
      event.preventDefault();
    }
  });

  toolbar.addEventListener("click", (event) => {
    const button = closest<HTMLButtonElement>(event.target, "button[data-action]");
    if (button && !button.disabled && button.dataset.action) {
      editor.run(button.dataset.action);
    }
  });

  select.addEventListener("change", () => editor.run("block", select.value));

  // Arrow keys move between controls, as in other toolbars.
  toolbar.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.target === select) return;
    const controls = [select, ...buttons].filter((control) => !control.disabled);
    const index = controls.indexOf(document.activeElement as HTMLButtonElement);
    if (index === -1) return;
    event.preventDefault();
    const next = controls[(index + (event.key === "ArrowRight" ? 1 : controls.length - 1)) % controls.length];
    next?.focus();
  });

  function press(action: string, pressed: boolean, disabled = false) {
    const button = find(toolbar, `button[data-action="${action}"]`, HTMLButtonElement);
    if (button.hasAttribute("aria-pressed")) {
      button.setAttribute("aria-pressed", String(pressed));
    }
    button.disabled = disabled;
  }

  /** Shows what is applied at the selection. */
  function update() {
    const state = editor.state();
    toolbar.hidden = state === null;
    if (state === null) return;
    const inCode = state.codeBlock;
    // Table cells take inline formatting only.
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
