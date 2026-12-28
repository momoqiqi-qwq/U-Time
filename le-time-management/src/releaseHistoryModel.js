// Runtime representation of the compact, build-time parsed history. Keep the
// established shape so existing update history behavior and consumers stay intact.
export function unpackReleaseHistory(packed) {
  return packed.map(([version, lines]) => ({
    version,
    preview: version.includes("-"),
    lines: lines.map(line => Array.isArray(line)
      ? { heading: true, text: line[0] }
      : { heading: false, text: line }),
  }));
}

// Scrolling needs only the next batch. Do not allocate another array containing
// every historical line before showing the first 40.
export function* iterateReleaseRows(releases) {
  for (const release of releases) {
    yield `v${release.version}`;
    for (const line of release.lines) yield line.text;
  }
}
