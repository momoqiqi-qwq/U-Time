import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const isReleaseNote = name => /^CHANGELOG-v.+\.md$/.test(name);

// Keep the Markdown policy in build tooling. The runtime receives exactly the visible
// rows, not copies of the full development changelog source.
export function parseReleaseHistory(changelogs) {
  return Object.entries(changelogs).map(([path, body]) => {
    const version = path.match(/CHANGELOG-v(.+)\.md$/)[1];
    let inCode = false;
    const lines = [];
    for (const raw of body.split(/\r?\n/)) {
      if (/^\s*```/.test(raw)) { inCode = !inCode; continue; }
      if (inCode || !raw.trim() || /^#\s|^\s*\||^\s*---/.test(raw)) continue;
      const heading = /^#{2,6}\s/.test(raw);
      const text = raw.trim().replace(/^#{2,6}\s+|^[-*+]\s+|^\d+\.\s+|^>\s*/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*|`/g, "");
      if (text) lines.push({ heading, text });
    }
    return { version, preview: version.includes("-"), lines };
  }).sort((a, b) => {
    const av = a.version.split(/[.-]/), bv = b.version.split(/[.-]/);
    for (let i = 0; i < 3; i++) {
      const diff = Number(bv[i]) - Number(av[i]);
      if (diff) return diff;
    }
    return Number(a.preview) - Number(b.preview);
  });
}

// A plain string is an ordinary row; a one-element array denotes a heading.
// Version determines preview status, so there is no repeated key or Boolean per row.
export function packReleaseHistory(history) {
  return history.map(({ version, lines }) =>
    [version, lines.map(({ heading, text }) => heading ? [text] : text)]);
}

export function readReleaseNotes(docsDir) {
  const files = readdirSync(docsDir).filter(isReleaseNote).sort();
  return {
    files,
    changelogs: Object.fromEntries(files.map(file => [file, readFileSync(join(docsDir, file), "utf8")])),
  };
}
