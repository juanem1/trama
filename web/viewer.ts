// The image viewer on a file's page: zoom (buttons, wheel, pinch), fit and actual size,
// drag to pan, rotate, reset, and full screen. The image moves with a CSS transform.

const SVG = "http://www.w3.org/2000/svg";
const STEP = 1.25;

type Shape = [tag: string, attributes: Record<string, string | number>];
type Point = { x: number; y: number };

const ICONS = {
  zoomOut: [["circle", { cx: 11, cy: 11, r: 6.5 }], ["path", { d: "M20 20l-4.4-4.4" }], ["path", { d: "M8 11h6" }]],
  zoomIn: [["circle", { cx: 11, cy: 11, r: 6.5 }], ["path", { d: "M20 20l-4.4-4.4" }], ["path", { d: "M8 11h6" }], ["path", { d: "M11 8v6" }]],
  fit: [["path", { d: "M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8" }], ["path", { d: "M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8" }], ["path", { d: "M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16" }], ["path", { d: "M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" }], ["rect", { x: 8, y: 8.5, width: 8, height: 7, rx: 1 }]],
  actual: [["rect", { x: 3.5, y: 5.5, width: 17, height: 13, rx: 2 }], ["path", { d: "M8 10l1.5-1v6" }], ["path", { d: "M14.5 10l1.5-1v6" }], ["path", { d: "M12 11v.01" }], ["path", { d: "M12 14v.01" }]],
  rotateLeft: [["path", { d: "M4.5 4.5v5h5" }], ["path", { d: "M5 13.5a7.5 7.5 0 1 0 1.8-6.9L4.5 9.5" }]],
  rotateRight: [["path", { d: "M19.5 4.5v5h-5" }], ["path", { d: "M19 13.5a7.5 7.5 0 1 1-1.8-6.9l2.3 2.9" }]],
  reset: [["path", { d: "M19.5 9A8 8 0 0 0 5 7.5" }], ["path", { d: "M4.5 4v4h4" }], ["path", { d: "M4.5 15A8 8 0 0 0 19 16.5" }], ["path", { d: "M19.5 20v-4h-4" }]],
  fullscreen: [["path", { d: "M14 4h6v6" }], ["path", { d: "M20 4l-6.5 6.5" }], ["path", { d: "M10 20H4v-6" }], ["path", { d: "M4 20l6.5-6.5" }]],
  exitFullscreen: [["path", { d: "M14 4v6h6" }], ["path", { d: "M20 4l-6 6" }], ["path", { d: "M10 20v-6H4" }], ["path", { d: "M4 20l6-6" }]],
  download: [["path", { d: "M12 4v11" }], ["path", { d: "M7.5 10.5L12 15l4.5-4.5" }], ["path", { d: "M5 19.5h14" }]],
} satisfies Record<string, Shape[]>;

function setIcon(button: HTMLElement, shapes: Shape[]) {
  const svg = document.createElementNS(SVG, "svg");
  const attributes = { viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
  for (const [name, value] of Object.entries(attributes)) {
    svg.setAttribute(name, String(value));
  }
  for (const [tag, shapeAttributes] of shapes) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(shapeAttributes)) {
      shape.setAttribute(name, String(value));
    }
    svg.append(shape);
  }
  button.replaceChildren(svg);
}

function control(label: string, shapes: Shape[]) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tool";
  button.title = label;
  button.setAttribute("aria-label", label);
  setIcon(button, shapes);
  return button;
}

/**
 * Shows the image at `src`. `vector` images (SVG) may be scaled past 100% to fit the stage.
 * `download` (`{ href, name }`) adds a download link to the toolbar.
 * Call `destroy()` when the viewer leaves the page.
 */
export function createImageViewer({
  src,
  alt,
  vector = false,
  download,
}: {
  src: string;
  alt: string;
  vector?: boolean;
  download?: { href: string; name: string };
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
  // The macOS app's web view has no element full screen.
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
  // Nothing to control until the image has its size.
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
  // While true, the image follows the stage's size: after loading, Fit, Reset, and rotating a fitted image.
  let fitted = true;

  function fitScale() {
    const turned = rotation % 180 !== 0;
    const w = turned ? height : width;
    const h = turned ? width : height;
    const scaled = Math.min(stage.clientWidth / w, stage.clientHeight / h);
    return vector ? scaled : Math.min(scaled, 1);
  }

  function limits(): [min: number, max: number] {
    const base = Math.min(fitScale(), 1);
    return [base / 4, Math.max(base, 1) * 16];
  }

  function render() {
    image.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${rotation}deg) scale(${scale})`;
    level.textContent = `${Math.round(scale * 100)}%`;
    const [min, max] = limits();
    zoomOut.disabled = scale <= min + 1e-6;
    zoomIn.disabled = scale >= max - 1e-6;
  }

  function applyFit() {
    scale = fitScale();
    x = 0;
    y = 0;
    fitted = true;
    render();
  }

  /** Scales to `next`, keeping the point at (`px`, `py`) from the stage's center in place. */
  function zoomTo(next: number, px = 0, py = 0) {
    const [min, max] = limits();
    const clamped = Math.min(max, Math.max(min, next));
    const ratio = clamped / scale;
    x = px - (px - x) * ratio;
    y = py - (py - y) * ratio;
    scale = clamped;
    fitted = false;
    render();
  }

  function fromCenter(clientX: number, clientY: number): [x: number, y: number] {
    const box = stage.getBoundingClientRect();
    return [clientX - box.left - box.width / 2, clientY - box.top - box.height / 2];
  }

  function rotate(by: number) {
    rotation = (rotation + by + 360) % 360;
    if (fitted) {
      applyFit();
    } else {
      render();
    }
  }

  image.addEventListener("load", () => {
    // An SVG without its own size has none: give it the stage's, and fit keeps its shape.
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
    // Only the download link is still of use.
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

  stage.addEventListener(
    "wheel",
    (event) => {
      if (root.dataset.state !== "ready") {
        return;
      }
      event.preventDefault();
      // Lines and pages count as about 40 pixels; a trackpad pinch arrives as a wheel with ctrlKey.
      const delta = event.deltaMode === 0 ? event.deltaY : event.deltaY * 40;
      const speed = event.ctrlKey ? 0.01 : 0.002;
      zoomTo(scale * Math.exp(-delta * speed), ...fromCenter(event.clientX, event.clientY));
    },
    { passive: false },
  );

  // One pointer pans; two pinch, around the point between them.
  const pointers = new Map<number, Point>();
  let gesture:
    | { kind: "pan"; from: Point; x: number; y: number }
    | { kind: "pinch"; distance: number; scale: number; mid: [x: number, y: number]; x: number; y: number }
    | null = null;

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
    if (root.dataset.state !== "ready" || (event.pointerType === "mouse" && event.button !== 0)) {
      return;
    }
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that is no longer active cannot be captured; the gesture still works inside the stage.
    }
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
      const [a, b] = [...pointers.values()] as [Point, Point];
      const [min, max] = limits();
      const next = Math.min(max, Math.max(min, (gesture.scale * Math.hypot(a.x - b.x, a.y - b.y)) / gesture.distance));
      // The point that was under the fingers' midpoint stays under it as they move apart and around.
      const [fromX, fromY] = fromCenter(...gesture.mid);
      const [toX, toY] = fromCenter((a.x + b.x) / 2, (a.y + b.y) / 2);
      x = toX - (fromX - gesture.x) * (next / gesture.scale);
      y = toY - (fromY - gesture.y) * (next / gesture.scale);
      scale = next;
      fitted = false;
      render();
    }
  });

  function endPointer(event: PointerEvent) {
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
    },
  };
}
