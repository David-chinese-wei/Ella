// Release planning: which commits since the last release change what users run, the next version and the
// draft notes. Pure functions over git data, so they test without a repository (docs/releasing.md).

/** Paths whose changes reach users: the macOS and Windows apps, the service, the native helpers and the package. */
export const SHIPPED = ["app/", "app-win/", "src/", "bin/", "native/", "native-win/", "skills/", "package.json", "package-lock.json"];

export function shipped(files) {
  return files.some((f) => SHIPPED.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p)));
}

/** "v0.1.9" -> "0.1.10"; no release yet -> the package's own version. */
export function nextVersion(lastTag, packageVersion) {
  if (!lastTag) return packageVersion;
  const [major = 0, minor = 0, patch = 0] = lastTag.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  return `${major}.${minor}.${patch + 1}`;
}

const FIX = /\b(fix|fixes|fixed|closes|resolves)\s+#(\d+)/gi;
// A user-facing sentence for the "What's New" section, one per line in the commit body (CONTRIBUTING.md).
const NEW = /^what'?s new:\s*(.+)$/gim;

/**
 * Draft notes from the shipped commits, newest first: "What's New" from the commits' `What's new:` lines, then
 * issue-linked fixes, then the other changes.
 */
export function draftNotes(version, commits, repoUrl, { windows = false } = {}) {
  const news = [];
  const fixes = [];
  const changes = [];
  for (const c of commits) {
    const text = `${c.subject}\n${c.body ?? ""}`;
    const issues = [...new Set([...text.matchAll(FIX)].map((m) => `#${m[2]}`))];
    const refs = issues.length ? ` (${issues.join(", ")})` : "";
    const lines = [...(c.body ?? "").matchAll(NEW)].map((m) => m[1].trim()).filter(Boolean);
    if (lines.length) news.push(...lines.map((l) => `- ${l}${refs}`));
    else (issues.length ? fixes : changes).push(`- ${c.subject}${refs}`);
  }
  const parts = [`# OpenSkydive v${version}`, ""];
  if (news.length) parts.push("## What's New", "", ...news, "");
  if (fixes.length) parts.push("## Fixed", "", ...fixes, "");
  if (changes.length) parts.push("## Changes", "", ...changes, "");
  parts.push("## Install", "",
    `Download \`OpenSkydive-${version}.dmg\` below (or from https://openskydive.bot on a Mac), open it and drag OpenSkydive to Applications.`,
    `\`OpenSkydive-${version}.zip\` holds the same app. Both are signed and notarized; macOS 14 or later.`,
    ...(windows ? [`On Windows 10 or 11, run \`OpenSkydive-Setup-${version}.exe\` (also on https://openskydive.bot for PC visitors): it installs for your user without administrator rights and updates an existing install in place.`] : []),
    `Running OpenSkydive already? Quit it first; the app checks ${repoUrl}/releases for new versions.`, "");
  return parts.join("\n");
}

/** Sets the version in package.json and package-lock.json text (root and packages[""]) without reformatting. */
export function bumpVersion(pkgText, lockText, version) {
  const old = JSON.parse(pkgText).version;
  const field = (v) => `"version": "${v}"`;
  const pkg = pkgText.replace(field(old), field(version));
  let lock = lockText;
  if (lock) for (let i = 0; i < 2; i++) lock = lock.replace(field(old), field(version));
  return { pkg, lock };
}
