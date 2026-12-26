// open_app with a file the planner has just saved from another app: the file can be missing for a
// moment (the save still writing, or a sheet asking which extension to keep), and a bare "does not
// exist" sent planners into retrying the open blind. Wait briefly, then say what to look at.
import { existsSync } from "node:fs";

export async function awaitFile(path, { ms = 2000, step = 200, exists = existsSync } = {}) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path) && !/^file:/i.test(path)) return; // a web address, not a file
  const end = Date.now() + ms;
  for (;;) {
    if (exists(path)) return;
    if (Date.now() >= end) break;
    await new Promise((r) => setTimeout(r, step));
  }
  throw new Error(`${path} does not exist yet. If an app was just saving it, observe that app before opening it again: `
    + "the save may be waiting on a confirmation (such as which file extension to keep) or may have used another name.");
}
