// The state folder (logs, account token, traces, the helper socket) must work out of the box. The
// first candidate that exists or can be created, and is writable, wins; later candidates cover Macs
// where ~/.local was created by root (`sudo`) or ~/.local/state/openskydive is a file. The native
// helper (native/Sources/OSDNative/main.swift) and the app (StateDir.swift) apply the same order, so
// all three agree on one folder. The answer is cached for the process.
import { accessSync, constants, mkdirSync } from "node:fs";

export function firstUsableDir(candidates, { mkdir = mkdirSync, access = accessSync } = {}) {
  for (const dir of candidates) {
    try {
      mkdir(dir, { recursive: true });
      access(dir, constants.W_OK);
      return dir;
    } catch { /* next candidate */ }
  }
  return candidates[0]; // none usable: keep the usual path so the error names it
}

export function cachedDir(candidates, deps) {
  let dir = null;
  return () => (dir ??= firstUsableDir(candidates(), deps));
}
