// Settings kept in this browser. For now, only how wide documents are.

const READING_SIZES = ["sm", "md", "lg", "xl", "2xl", "full"];
const DEFAULT_READING_SIZE = "md";
const STORAGE_KEY = "trama.readingSize";

const dialog = document.getElementById("settings-dialog");
const readingSize = document.getElementById("reading-size");

function storedReadingSize() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return READING_SIZES.includes(value) ? value : DEFAULT_READING_SIZE;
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
  if (!READING_SIZES.includes(size)) return;
  applyReadingSize(size);
  try {
    localStorage.setItem(STORAGE_KEY, size);
  } catch {
    // Storage can be unavailable; the size still applies until the page is reloaded.
  }
});

export function openSettings() {
  const size = document.documentElement.dataset.reading;
  for (const input of readingSize.querySelectorAll("input")) {
    input.checked = input.value === size;
  }
  dialog.showModal();
  readingSize.querySelector("input:checked")?.focus();
}
