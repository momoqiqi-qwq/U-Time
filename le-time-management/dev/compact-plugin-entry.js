import { transformWithEsbuild } from "vite";

// An explicit allowlist: only built-in entries covered by the strict syntax
// and isolated registration tests are transformed. A new/custom plugin is
// still shipped verbatim until its runtime contract has been reviewed.
export const COMPACT_PLUGIN_ENTRIES = Object.freeze([
  "ai-chat", "chaoxing-notify", "cn-holiday", "cppu-notify", "dorm-duty",
  "exam-calendar", "github-readme", "gx-news", "html-gallery", "inbox-drop",
  "plugin-guide", "pomodoro", "rss-reader", "school-notice",
  "shiguang-schedule", "web-collector", "wechat-push", "weekly-report",
].map(id => `plugins/${id}/main.js`));
const entries = new Set(COMPACT_PLUGIN_ENTRIES);

/** Compact emitted classic-script bytes only. Source files stay editable. */
export async function compactPluginEntry(fileName, source) {
  if (!entries.has(fileName)) return source;
  const original = source.toString("utf8");
  // The plugin host evaluates with an explicit "use strict" directive, not as
  // an ESM import. Maintain the same parse context; don't rename identifiers,
  // rewrite syntax, change JS target, or wrap the script as an IIFE/ESM.
  const { code } = await transformWithEsbuild('"use strict";\n' + original, fileName, {
    target: "esnext",
    minifyWhitespace: true,
    minifySyntax: false,
    minifyIdentifiers: false,
    legalComments: "inline",
    charset: "utf8",
    sourcemap: false,
  });

  // The adapted schedule plugin also has an untagged copyright line, which
  // esbuild cannot identify as a legal comment. Retain it verbatim in addition
  // to the already-shipped LICENSE/NOTICE files and tagged legal comments.
  const copyright = fileName === "plugins/shiguang-schedule/main.js"
    ? original.match(/^\/\/ Copyright[^\r\n]*$/m)?.[0]
    : "";
  if (fileName === "plugins/shiguang-schedule/main.js" && !copyright)
    throw new Error("Missing schedule-plugin copyright notice");
  const compact = (copyright ? copyright + "\n" : "") + code;
  // Syntax-check exactly the host's classic-function wrapper, without
  // executing plugin code, making network requests, or touching user state.
  try { new Function("tide", '"use strict";\n' + compact); }
  catch (error) { throw new Error(`Invalid packed plugin entry: ${fileName}`, { cause: error }); }
  const bytes = Buffer.from(compact, "utf8");
  return bytes.length < source.length ? bytes : source;
}
