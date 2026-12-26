// One-time notices the account server holds for this account (docs/account.md "Notices"): a short message
// from OpenSkydive (credits added, a question from support), shown once by the app, which then marks it seen.
// Pulled with every account refresh and on the skills poll; a server without the route answers 404, which
// reads as no notices. The list sits in account.json so a restart before the app shows it loses nothing.

const MAX = 5;
const ACTIONS = new Set(["support_chat"]);

// Keeps the fields the app uses and drops anything malformed: {id, kind, texts: {lang: {title, body}}, action, created_at}.
export function cleanNotices(list) {
  const out = [];
  for (const n of Array.isArray(list) ? list : []) {
    if (!n || typeof n.id !== "string" || !n.texts || typeof n.texts !== "object") continue;
    const texts = {};
    for (const [lang, t] of Object.entries(n.texts)) {
      if (t && typeof t.body === "string" && t.body.trim()) texts[lang] = { title: String(t.title ?? "").slice(0, 120), body: t.body.slice(0, 2000) };
    }
    if (!Object.keys(texts).length) continue;
    out.push({ id: n.id, kind: typeof n.kind === "string" ? n.kind : null, texts, action: ACTIONS.has(n.action) ? n.action : null, created_at: n.created_at ?? null });
    if (out.length === MAX) break;
  }
  return out;
}

export class Notices {
  // account: the Account (store, api, token, log).
  constructor(account) { this.account = account; }

  list() { return this.account.token ? cleanNotices(this.account.store.load().notices) : []; }

  async pull() {
    const token = this.account.token;
    if (!token) return [];
    try {
      const r = await this.account.api.call("GET", "/api/openskydive/notices", { token, timeoutMs: 8000 });
      this.account.store.update({ notices: cleanNotices(r.notices) });
    } catch (e) {
      if (e.status === 404) this.account.store.update({ notices: [] });
      else throw e;
    }
    return this.list();
  }

  // The app showed it: the server stops returning it and the local copy goes at once.
  async seen(id) {
    const token = this.account.token;
    if (!token || typeof id !== "string" || !id) return this.list();
    this.account.store.update({ notices: this.list().filter((n) => n.id !== id) });
    await this.account.api.call("POST", `/api/openskydive/notices/${encodeURIComponent(id)}/seen`, { token, body: {} })
      .catch((e) => { if (e.status !== 404) this.account.log(`account: notice ${id} not marked seen: ${e.message}`); });
    return this.list();
  }
}
