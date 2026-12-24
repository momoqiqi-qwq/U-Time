import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compactPluginEntry } from "./compact-plugin-entry.js";

// Only these four explicitly known build inputs duplicate data embedded in the
// generated plugin main.js. The full source stays in public for dev and generators;
// all other assets, unknown plugins, licenses, notices and runtime data are shipped.
export const SOURCE_ONLY_ASSETS = Object.freeze([
  "plugins/shiguang-schedule/model.js",
  "plugins/shiguang-schedule/ui.js",
  "plugins/exam-calendar/src/exam-data.json",
  "plugins/exam-calendar/src/main.template.js",
]);
const sourceOnly = new Set(SOURCE_ONLY_ASSETS);

export function* runtimePublicFiles(publicDir, relative = "") {
  for (const entry of readdirSync(join(publicDir, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const fileName = relative ? `${relative}/${entry.name}` : entry.name;
    if (sourceOnly.has(fileName)) continue;
    if (entry.isDirectory()) yield* runtimePublicFiles(publicDir, fileName);
    else if (entry.isFile()) yield fileName;
    else throw new Error(`Unsupported public asset: ${fileName}`);
  }
}

export function runtimeAssets() {
  let publicDir;
  return {
    name: "utime-runtime-assets",
    apply: "build",
    configResolved(config) {
      publicDir = config.publicDir;
      if (!publicDir) throw new Error("U-Time requires a public assets directory");
    },
    async generateBundle() {
      // Preserve paths and all non-entry bytes. The known first-party entry
      // scripts are compacted only in the output, never in development sources.
      // No post-build deletion and no changes to the user's external plugins.
      for (const fileName of runtimePublicFiles(publicDir)) {
        const source = join(publicDir, fileName);
        this.addWatchFile(source);
        const bytes = await compactPluginEntry(fileName, readFileSync(source));
        this.emitFile({ type: "asset", fileName, source: bytes });
      }
    },
  };
}
