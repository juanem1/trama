// `/config.js` is generated at run time: by the Worker (src/config.ts) on the web, and by the
// desktop app (desktop/src-tauri/src/protocol.rs). It is left out of the bundle.
declare const config: {
  /** Which sections Settings shows, such as `reading`, `mcp`, or `sync`. */
  settings?: Partial<Record<string, boolean>>;
};
export default config;
