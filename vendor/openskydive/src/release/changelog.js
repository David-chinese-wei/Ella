// CHANGELOG.md: every release's notes in one file, newest first, in the Keep a Changelog layout GitHub readers
// expect. publish adds the published notes as a docs-only commit after the release (docs/releasing.md).

export const HEADER = [
  "# Changelog",
  "",
  "What's new in each OpenSkydive release, newest first. Downloads and checksums are on",
  "[GitHub Releases](https://github.com/Mars-CRM-Agent/OpenSkydive/releases) and https://openskydive.bot.",
  "",
].join("\n");

/** Release notes as a changelog entry: no title or install section, headings one level down. */
export function entry(version, date, notes, repoUrl) {
  const out = [];
  let skip = false;
  for (const line of notes.split("\n")) {
    if (/^# /.test(line)) continue;
    if (/^## /.test(line)) skip = /^## Install\b/i.test(line);
    if (skip) continue;
    out.push(/^#{2,5} /.test(line) ? `#${line}` : line);
  }
  const body = out.join("\n").trim();
  return `## [v${version}](${repoUrl}/releases/tag/v${version}) - ${date}\n\n${body}\n`;
}

/** Inserts the entry above the newest one; a version already listed is left as it is. */
export function addEntry(text, version, date, notes, repoUrl) {
  const current = text?.trim() ? text : HEADER;
  if (current.includes(`## [v${version}]`)) return current;
  const e = entry(version, date, notes, repoUrl);
  const at = current.search(/^## \[v/m);
  if (at < 0) return `${current.trimEnd()}\n\n${e}`;
  return `${current.slice(0, at)}${e}\n${current.slice(at)}`;
}
