// `openskydive token`: create, list, update app grants and revoke per-client MCP tokens
// (docs/client-tokens.md). Secrets are shown once on creation and stored hashed in tokens.json.
import { createToken, listTokens, grantApps, revokeApps, revokeToken, defaultTokensPath } from "./tokens.js";
import { platform } from "./platform/index.js";

function parseFlags(args) {
  const pos = [];
  const apps = [];
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") { json = true; continue; }
    if (a === "--app") {
      if (i + 1 >= args.length) throw new Error("--app requires an app identifier");
      apps.push(args[++i]);
      continue;
    }
    if (a.startsWith("--app=")) { apps.push(a.slice(6)); continue; }
    if (a.startsWith("-")) throw new Error(`unknown option: ${a}`);
    pos.push(a);
  }
  return { pos, apps, json };
}

const USAGE = (os) => `usage: openskydive token create <name> [--app ${os.appIdUsage}]... [--json] | list [--json] | grant <id|name> --app ${os.appIdUsage}... | revoke-app <id|name> --app ${os.appIdUsage}... | revoke <id|name>`;

export function tokenCommand(argv, { path = defaultTokensPath(), log = console.log, err = console.error, os = platform } = {}) {
  try {
    const [action, ...rest] = argv;
    const { pos, apps, json } = parseFlags(rest);
    if (action === "create") {
      if (!pos[0] || pos.length > 1) throw new Error(USAGE(os));
      const created = createToken({ name: pos[0], apps, path, os });
      if (json) { log(JSON.stringify({ token: created.token, ...created.record }, null, 2)); return 0; }
      log(`created: ${created.record.id} (${created.record.name})`);
      log(`token:   ${created.token}`);
      log(`apps:    ${created.record.allowedApps.length ? created.record.allowedApps.join(", ") : "(none)"}`);
      return 0;
    }
    if (action === "list") {
      if (pos.length || apps.length) throw new Error(USAGE(os));
      const list = listTokens(path);
      if (json) { log(JSON.stringify(list, null, 2)); return 0; }
      if (!list.length) { log("(no tokens)"); return 0; }
      for (const t of list) {
        const g = t.allowedApps.length ? t.allowedApps.join(", ") : "(none)";
        log(`${t.id}  ${t.name}  ${t.prefix}...  apps=[${g}]`);
      }
      return 0;
    }
    if (action === "grant") {
      if (!pos[0] || pos.length > 1 || !apps.length) throw new Error(USAGE(os));
      const updated = grantApps(pos[0], apps, { path, os });
      log(json ? JSON.stringify(updated, null, 2) : `updated: ${updated.id} (${updated.name}) apps=[${updated.allowedApps.join(", ")}]`);
      return 0;
    }
    if (action === "revoke-app") {
      if (!pos[0] || pos.length > 1 || !apps.length) throw new Error(USAGE(os));
      const updated = revokeApps(pos[0], apps, { path, os });
      log(json ? JSON.stringify(updated, null, 2) : `updated: ${updated.id} (${updated.name}) apps=[${updated.allowedApps.join(", ") || "(none)"}]`);
      return 0;
    }
    if (action === "revoke") {
      if (!pos[0] || pos.length > 1 || apps.length) throw new Error(USAGE(os));
      const removed = revokeToken(pos[0], { path });
      log(json ? JSON.stringify({ revoked: true, ...removed }, null, 2) : `revoked: ${removed.id} (${removed.name})`);
      return 0;
    }
    throw new Error(USAGE(os));
  } catch (e) {
    err(`openskydive token: ${e.message}`);
    return 2;
  }
}
