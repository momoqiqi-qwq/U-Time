import { dirname, resolve } from "node:path";
import { isReleaseNote, packReleaseHistory, parseReleaseHistory, readReleaseNotes } from "./release-history-data.js";

const ID = "virtual:utime-release-history";
const RESOLVED_ID = "\0" + ID;

export function releaseHistoryBuild() {
  let docsDir;
  const isNotePath = file => dirname(resolve(file)) === docsDir && isReleaseNote(file.split(/[\\/]/).at(-1));
  return {
    name: "utime-release-history",
    configResolved(config) {
      docsDir = resolve(config.root, "../docs");
    },
    resolveId(id) {
      if (id === ID) return RESOLVED_ID;
    },
    load(id) {
      if (id !== RESOLVED_ID) return;
      const { files, changelogs } = readReleaseNotes(docsDir);
      this.addWatchFile(docsDir);
      for (const file of files) this.addWatchFile(resolve(docsDir, file));
      const data = packReleaseHistory(parseReleaseHistory(changelogs));
      return "export default " + JSON.stringify(data) + ";";
    },
    configureServer(server) {
      // Adding or deleting a changelog must invalidate the virtual dataset as well.
      server.watcher.add(docsDir);
      const reload = file => {
        if (!isNotePath(file)) return;
        const module = server.moduleGraph.getModuleById(RESOLVED_ID);
        if (module) server.moduleGraph.invalidateModule(module);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", reload);
      server.watcher.on("unlink", reload);
      server.watcher.on("change", reload);
    },
  };
}
