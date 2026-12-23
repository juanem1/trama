// Typed lookups for elements the page always has. They fail loudly if the markup changes.

type ElementType<T extends Element> = abstract new () => T;

export function byId(id: string): HTMLElement;
export function byId<T extends HTMLElement>(id: string, type: ElementType<T>): T;
export function byId(id: string, type: ElementType<HTMLElement> = HTMLElement): HTMLElement {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`Missing element #${id}`);
  }
  return element;
}

export function find(parent: ParentNode, selector: string): HTMLElement;
export function find<T extends Element>(parent: ParentNode, selector: string, type: ElementType<T>): T;
export function find(parent: ParentNode, selector: string, type: ElementType<Element> = HTMLElement): Element {
  const element = parent.querySelector(selector);
  if (!(element instanceof type)) {
    throw new Error(`Missing element ${selector}`);
  }
  return element;
}

/** The closest ancestor of an event's target, or the target itself, that matches `selector`. */
export function closest<T extends Element = HTMLElement>(target: EventTarget | null, selector: string): T | null {
  return target instanceof Element ? target.closest<T>(selector) : null;
}
