/**
 * Small UI pieces for managing documents: a modal dialog that asks for a path
 * or a confirmation, and a pop-up menu of actions.
 */

const dialog = document.getElementById("file-dialog");
const form = dialog.querySelector("form");
const title = document.getElementById("file-dialog-title");
const message = document.getElementById("file-dialog-message");
const input = document.getElementById("file-dialog-input");
const error = document.getElementById("file-dialog-error");
const confirmButton = document.getElementById("file-dialog-confirm");
const cancelButton = document.getElementById("file-dialog-cancel");

let pending = null;

/**
 * Opens the dialog. With `value`, it shows a text field. `onSubmit` receives
 * the field's value and resolves to an error message to keep the dialog open,
 * or to nothing to close it. Resolves true if the action was confirmed.
 */
export function openDialog({ heading, text = "", value, selection, confirmLabel, danger = false, cancel = true, onSubmit }) {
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

export function isDialogOpen() {
  return document.querySelector("dialog[open]") !== null;
}

// ------------------------------------------------------------------ menu

let menu = null;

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
export function toggleMenu(anchor, label, items) {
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
    let next = null;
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
    next.focus();
  });
  node.addEventListener("focusout", (event) => {
    // Focus moving to the anchor is a click on it, which toggles the menu itself.
    if (menu?.node === node && !node.contains(event.relatedTarget) && event.relatedTarget !== anchor) {
      closeMenu();
    }
  });
  buttons[0].focus();
}

window.addEventListener("resize", () => closeMenu());
