// Fast local readiness check before turn 1 of an AgentRun so missing permissions or an unready
// Windows/macOS helper never spend hosted model credits.
export function preflightFor(rt, hasFakePlanner, platform = process.platform) {
  if (rt?.preflight) return () => rt.preflight();
  const client = rt?.engine?.x?.client;
  if (!client || hasFakePlanner) return null;
  return async () => {
    let h;
    try { h = await client.call("health", {}, { timeoutMs: 2500 }); }
    catch (e) { return { ok: false, code: "not_ready", message: `OpenSkydive helper is not ready (${e.message}). Open Setup to check your environment.` }; }
    if (platform === "win32") {
      if (h?.interactive === false) return { ok: false, code: "permission", message: "OpenSkydive is running in a non-interactive session. Launch it from your signed-in Windows desktop." };
      if (h?.integrity && h.integrity !== "medium" && h.integrity !== "high") return { ok: false, code: "permission", message: `OpenSkydive is running at ${h.integrity} integrity. Launch it from your signed-in Windows desktop.` };
    }
    return { ok: true };
  };
}
