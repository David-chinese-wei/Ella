// Settings > Skills (docs/account.md#skills-in-settings): every skill the agent can use on this Mac, told in
// levels of detail so the app lists them first and reads a skill's full text only when one is opened:
//   GET /account/skills       level 1 and 2: id, name, description, source, triggers, overridden, size;
//                             playbook_dir, the folder the user's own playbooks live in
//   GET /account/skills/<id>  level 3: the same row with its body
// Sources, in the order the agent prefers them: the user's own playbooks (<playbooks dir>/*.md), skills
// synced from the account (<playbooks dir>/synced/), then the built-in skills (skills/<name>/SKILL.md).
import { join } from "node:path";
import { BUILTIN_DIR, loadBuiltin, readPlaybooksIn } from "../agent/playbooks.js";

const DESCRIPTION_CHARS = 160;
const SOURCES = ["local", "synced", "builtin"];

// The header's description, else the body's first line of prose (headings and list marks dropped).
export function describe(book) {
  if (book.description) return book.description.slice(0, DESCRIPTION_CHARS);
  const line = String(book.body ?? "").split("\n").map((l) => l.trim())
    .find((l) => l && !l.startsWith("#") && !l.startsWith("```") && !/^[-*_]{3,}$/.test(l));
  return (line ?? "").replace(/^[-*>]\s+/, "").slice(0, DESCRIPTION_CHARS);
}

function sourceOf(book) {
  return book.builtin ? "builtin" : book.synced ? "synced" : "local";
}

// Every skill, own playbooks first. A synced skill a local playbook of the same name replaces is still
// listed (overridden: true), so the user sees why it never runs; loadPlaybooks drops it for the agent.
export function allSkills(playbookDir, builtinDir = BUILTIN_DIR) {
  const local = readPlaybooksIn(playbookDir);
  const names = new Set(local.map((b) => b.name.toLowerCase()));
  const syncedAll = readPlaybooksIn(join(playbookDir, "synced")).map((b) => ({ ...b, synced: true }));
  const rows = [...local, ...syncedAll, ...loadBuiltin(builtinDir)].map((b) => {
    const source = sourceOf(b);
    return {
      id: `${source}:${b.name}`,
      name: b.name,
      description: describe(b),
      source,
      triggers: b.triggers,
      overridden: source === "synced" && names.has(b.name.toLowerCase()),
      chars: b.body.length,
      body: b.body,
    };
  });
  return rows.sort((a, b) => SOURCES.indexOf(a.source) - SOURCES.indexOf(b.source));
}

export function listSkills(playbookDir, builtinDir) {
  return { skills: allSkills(playbookDir, builtinDir).map(({ body, ...row }) => row), playbook_dir: playbookDir };
}

// One skill with its body; null when no skill has that id.
export function readSkill(id, playbookDir, builtinDir) {
  return allSkills(playbookDir, builtinDir).find((s) => s.id === id) ?? null;
}
