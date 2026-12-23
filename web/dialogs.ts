/**
 * Small UI pieces for managing documents: a modal dialog that asks for a path
 * or a confirmation, and a pop-up menu of actions.
 */

import { byId, find } from "./dom";

const dialog = byId("file-dialog", HTMLDialogElement);
const form = find(dialog, "form", HTMLFormElement);
const title = byId("file-dialog-title");
const message = byId("file-dialog-message");
const input = byId("file-dialog-input", HTMLInputElement);
const error = byId("file-dialog-error");
const confirmButton = byId("file-dialog-confirm", HTMLButtonElement);
const cancelButton = byId("file-dialog-cancel", HTMLButtonElement);

/** Returns an error message to keep the dialog open, or nothing to close it. */
type SubmitHandler = (value: string) => Promise<string | null | undefined | void> | string | null | undefined | void;

export interface DialogOptions {
  heading: string;
  text?: string;
  value?: string;
  selection?: [number, number];
  confirmLabel: string;
  danger?: boolean;
  cancel?: boolean;
  onSubmit: SubmitHandler;
}

let pending: { onSubmit: SubmitHandler; resolve: (confirmed: boolean) => void } | null = null;

/**
 * Opens the dialog. With `value`, it shows a text field. `onSubmit` receives
 * the field's value and resolves to an error message to keep the dialog open,
 * or to nothing to close it. Resolves true if the action was confirmed.
 */
export function openDialog({ heading, text = "", value, selection, confirmLabel, danger = false, cancel = true, onSubmit }: DialogOptions): Promise<boolean> {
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
  return new Promise<boolean>((resolve) => {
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

export function isDialogOpen() {
  return document.querySelector("dialog[open]") !== null;
}

// ------------------------------------------------------------------ menu

export interface MenuItem {
  label: string;
  run: () => void;
  danger?: boolean;
}

let menu: { node: HTMLElement; anchor: HTMLElement } | null = null;

export function closeMenu(restoreFocus = false) {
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

/** Opens a menu under `anchor`, or closes it if it is already open. Each item is `{ label, run, danger? }`. */
export function toggleMenu(anchor: HTMLElement, label: string, items: MenuItem[]) {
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
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (event.key === "ArrowDown") next = buttons[(index + 1) % buttons.length];
    else if (event.key === "ArrowUp") next = buttons[(index - 1 + buttons.length) % buttons.length];
    else if (event.key === "Home") next = buttons[0];
    else if (event.key === "End") next = buttons[buttons.length - 1];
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
    // Focus moving to the anchor is a click on it, which toggles the menu itself.
    const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (menu?.node === node && !node.contains(to) && to !== anchor) {
      closeMenu();
    }
  });
  buttons[0]?.focus();
}

window.addEventListener("resize", () => closeMenu());
