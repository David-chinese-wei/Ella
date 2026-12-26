// Agent-readable per-capability markdown guides served at GET /guides and
// GET /guides/:id/agent.md. Parameters, step sets, chart types, Jianying ops and
// named Excel patterns are pulled directly from the live tool/step modules so
// the guides cannot drift from what the service executes.
import { TOOLS, VERSION } from "./tools.js";
import { TOGETHER_TOOL, MAX_TOGETHER } from "./agent/together.js";
import { listPatterns } from "./sheet.js";
import { SHEET_STEPS, CHARTS } from "./sheetwrite.js";
import { OPS as JIANYING_OPS } from "./jianying/step.js";

export const guidePath = (id) => `/guides/${id}/agent.md`;

const toolByName = (name) => (name === TOGETHER_TOOL.name ? TOGETHER_TOOL : TOOLS.find((t) => t.name === name));
const urlFor = (path, baseUrl) => (baseUrl ? `${baseUrl.replace(/\/$/, "")}${path}` : path);

function schemaParams(schema) {
  const props = schema?.properties ?? {};
  const req = new Set(schema?.required ?? []);
  const lines = Object.entries(props).map(([k, v]) => `- \`${k}\` (${v.type ?? "any"}, ${req.has(k) ? "required" : "optional"})${v.description ? ` — ${v.description}` : ""}`);
  return lines.length ? lines.join("\n") : "- (no parameters)";
}

const SPECS = [
  {
    id: "observe",
    title: "Observe an app",
    summary: "Read an app's full accessibility tree, OCR text fallback, and optional screenshot in the background.",
    tool: "observe",
    aliases: [],
    render(baseUrl) {
      const tool = toolByName("observe");
      return [
        `# observe — ${this.title}`,
        "Read an app's accessibility tree (element indices for `act`) and optional screenshot without moving focus or the real mouse.",
        `## Parameters\n${schemaParams(tool?.inputSchema)}`,
        "## Best practices\n" +
          "- Call `observe` first to get current element indices (`34 button One, ID: num1Button`). Indices belong to your MCP session and reset if another agent reads or mutates the app.\n" +
          "- Pass `screenshot: true` with `max_width: 1280` when inspecting layout or planning `[x, y]` clicks; `max_width` sticks per app so follow-up screenshots keep one coordinate space.\n" +
          "- On empty AX trees (WeChat, canvases, games), on-device OCR adds recognized lines with `[x, y]` centers automatically; pass `ocr: true|false` to override.\n" +
          "- Hidden apps or closed main windows reopen in the background.",
        '## Example\n```json\n{ "app": "com.apple.calculator", "screenshot": true, "max_width": 1280 }\n```',
        `Related: [act](${urlFor(guidePath("act"), baseUrl)})`,
      ].join("\n\n");
    },
  },
  {
    id: "act",
    title: "Run a multi-step UI plan",
    summary: "Execute clicks, typing, keys, scrolls, drags, vision clicks, waits, and app-specific steps in one call.",
    tool: "act",
    aliases: ["wechat", "plan"],
    render(baseUrl) {
      const tool = toolByName("act");
      const untilProps = Object.keys(tool?.inputSchema?.properties?.until?.properties ?? {});
      return [
        `# act — ${this.title}`,
        "Batch a whole user intent into one `act` call so waits poll locally and focus/pointer stay untouched (except `draw` and WeChat).",
        `## Parameters\n${schemaParams(tool?.inputSchema)}`,
        "## Core steps\n" +
          "- `{click: index | [x, y], hold_ms?, modifiers?, option?}` — click an AX index, ID/name, or screenshot pixel. On pop-up/menu buttons, omit `option` to list items or pass `option: \"Title\"`. In Device Hub, coordinate clicks/drags carry `cmd` unless `modifiers` is set (`[]` for plain).\n" +
          "- `{type: text}` and `{key: xdotool_key}` — text entry and key combos (macOS `cmd+q` runs as `quit`).\n" +
          "- `{scroll: {target, direction, pages}}` and `{drag: {from: [x, y], to: [x, y]}, modifiers?}`.\n" +
          "- `{locate_click: description}` — vision model finds and clicks the target; set `static_layout: true` to ground consecutive `locate_click` steps on one frame.\n" +
          `- \`{wait: condition, timeout_ms?}\` / \`until\` — local polling on ${untilProps.map((k) => `\`${k}\``).join(", ")}.\n` +
          "- `{quit: true}` — macOS Quit menu command; closes a browser with all its tabs.",
        "## Concurrency & WeChat\n" +
          "- Different apps run in parallel; pointer-only plans on one app also overlap. Typing, keys, and indexed clicks serialize per app.\n" +
          "- WeChat runs in the foreground (restoring front app, pointer, and clipboard after). Only `{click: [x, y]}`, `{locate_click}`, `{type}`, `{key}`, and `{wait}` are allowed; pass `window` with the chat window title from `observe`.",
        "## Specialized capability guides\n" +
          `- [jianying](${urlFor(guidePath("jianying"), baseUrl)}) — Jianying Pro (剪映) timeline editing\n` +
          `- [sheet](${urlFor(guidePath("sheet"), baseUrl)}) — Microsoft Excel background scripting (${["fill", ...SHEET_STEPS].join(", ")})\n` +
          `- [draw](${urlFor(guidePath("draw"), baseUrl)}) — Canvas polylines (\`strokes\` vs \`draw\`)\n` +
          `- [shift](${urlFor(guidePath("shift"), baseUrl)}) — Closed-loop timeline/slider moves\n` +
          `- [act_together](${urlFor(guidePath("act_together"), baseUrl)}) — Multi-cursor concurrent plans`,
      ].join("\n\n");
    },
  },
  {
    id: "act_together",
    title: "Run concurrent plans with named cursors",
    summary: `Run 2–${MAX_TOGETHER} act plans in parallel with labeled virtual cursors.`,
    tool: "act_together",
    aliases: ["together", "multi-cursor"],
    render(baseUrl) {
      const tool = toolByName("act_together");
      return [
        `# act_together — ${this.title}`,
        `Run 2 to ${MAX_TOGETHER} \`act\` plans concurrently in one MCP call, each with its own named virtual cursor.`,
        `## Parameters\n${schemaParams(tool?.inputSchema)}`,
        `## Each plan item\n${schemaParams(tool?.inputSchema?.properties?.plans?.items)}`,
        "## Scheduling rules\n" +
          "- Plans targeting different apps always run in parallel.\n" +
          "- On one app, pointer-only plans (`[x, y]` click, `drag`, `shift`, `locate_click`, `wait`, `jianying`) and Excel content plans (`write`, `chart`, `note`, `icon`) interleave whole gestures.\n" +
          "- Plans that type, press keys, or click AX element indices serialize on their app; `draw` runs foreground-exclusive.\n" +
          "- Partition work cleanly (e.g. disjoint cell ranges in Excel or separate clips in Jianying) so cursors do not overwrite each other.",
        `Related: [act](${urlFor(guidePath("act"), baseUrl)}), [sheet](${urlFor(guidePath("sheet"), baseUrl)}), [jianying](${urlFor(guidePath("jianying"), baseUrl)})`,
      ].join("\n\n");
    },
  },
  {
    id: "jianying",
    title: "Jianying Pro (剪映) timeline automation",
    summary: `Edit Jianying Pro drafts on macOS by AX name (${JIANYING_OPS.join(", ")}), no pixel coordinates.`,
    tool: "act",
    aliases: ["capcut", "timeline"],
    render(baseUrl) {
      return [
        `# jianying — ${this.title}`,
        "Use `{jianying: { <op>: ..., fps? }}` inside `act` (or `act_together`) to edit an open Jianying Pro draft on macOS by AX element names instead of coordinates.",
        `## Operations (${JIANYING_OPS.join(", ")})\n` +
          "- `open`: `\"<draft name>\"` — open a draft from the home page by name.\n" +
          "- `place`: `[{name, at}, ...]` — move playhead to `at` and add each media card onto the timeline.\n" +
          "- `cut`: `{clip, at: [times]}` — split a clip at one or more timestamps.\n" +
          "- `add`: `[\"voice.wav\", ...]` — add media cards at the current playhead on their own tracks.\n" +
          "- `snapping`: `\"read\" | \"on\" | \"off\" | \"restore\"` — inspect or toggle timeline snapping.\n" +
          "- `calibrate`: `true` — measure timeline points-per-second from ruler clicks and playhead readout.\n" +
          "- `align`: `[{clip, at, from?}, ...]` — closed-loop move of clips to target times (seconds or `HH:MM:SS:FF`).\n" +
          "- `verify`: `[{clip, at, dur?} | {clip, pieces}, ...]` — verify each clip's start frame.\n" +
          "- `plan`: `{draft | file | clips, cursors?}` — generate ordered rebuild calls without touching UI.",
        "## Recommended workflow\n" +
          "1. Start with `{jianying: {plan: {draft: \"...\"}}}` when rebuilding from a schedule.\n" +
          "2. Add or place clips in parallel across up to 4 cursors via `act_together`.\n" +
          "3. Turn `snapping: \"off\"`, run `calibrate: true`, then `align` clips across cursors.\n" +
          "4. Run `snapping: \"restore\"` and finish with `verify`. Default `fps` is `30`. macOS only.",
        `Related: [act](${urlFor(guidePath("act"), baseUrl)}), [act_together](${urlFor(guidePath("act_together"), baseUrl)}), [shift](${urlFor(guidePath("shift"), baseUrl)})`,
      ].join("\n\n");
    },
  },
  {
    id: "sheet",
    title: "Microsoft Excel background steps",
    summary: `Write values, formulas, charts, notes, icons, and pixel art in Excel (${["fill", ...SHEET_STEPS].join(", ")}) without focus.`,
    tool: "act",
    aliases: ["excel", "fill", ...SHEET_STEPS],
    render(baseUrl) {
      const patterns = listPatterns();
      const patternList = patterns.length ? patterns.map((p) => `\`${p.name}\`${p.description ? ` (${p.description})` : ""}`).join(", ") : "none installed";
      const chartTypes = Object.keys(CHARTS).map((c) => `\`${c}\``).join(", ");
      return [
        `# sheet — ${this.title}`,
        "Drive Microsoft Excel on macOS through its scripting interface in the background (no focus, real pointer, or keystrokes). Each step glides the virtual cursor onto the target cell or box.",
        "## Steps\n" +
          `- \`fill\`: \`{pattern: name} | {grid: [strings], palette: {char: "#RRGGBB"}}, cell?, row_ms?\` — paint a pixel picture into square cells (non-empty sheets are kept and a new sheet is created). Named patterns: ${patternList}.\n` +
          "- `write`: `{at: \"B2\", rows: [[...], ...], header?, format?, cell_ms?}` — write real values and formulas (strings starting with `=`). `header: true` styles row 1; `format` sets number format (e.g. `\"#,##0\"`).\n" +
          `- \`chart\`: \`{data: "A1:B8", type, at: "E2", to: "K16", title?}\` — insert a native chart (${chartTypes}) that updates live as data cells are written.\n` +
          "- `note`: `{text, at, to, fill?, size?}` — draw a text box over `at..to` with optional `#RRGGBB` fill.\n" +
          "- `icon`: `{at: \"A2\", files: [\"/abs/logo.png\", ...], size?, down?}` — place rounded image tiles down a column (`down: false` for a row).",
        `## Multi-cursor tips\n- Plans containing only ${SHEET_STEPS.map((s) => `\`${s}\``).join(", ")} share Excel in \`act_together\`. Give each cursor disjoint cell ranges.`,
        `Related: [act](${urlFor(guidePath("act"), baseUrl)}), [act_together](${urlFor(guidePath("act_together"), baseUrl)})`,
      ].join("\n\n");
    },
  },
  {
    id: "draw",
    title: "Canvas polylines and PencilKit drawing",
    summary: "Choose between background strokes and foreground real-mouse draw for canvases such as Notes Markup.",
    tool: "act",
    aliases: ["strokes"],
    render(baseUrl) {
      return [
        `# draw — ${this.title}`,
        "OpenSkydive provides two polyline steps inside `act`: `{strokes: [[[x, y], ...], ...]}` and `{draw: [[[x, y], ...], ...]}`.",
        "## Choosing between strokes and draw\n" +
          "- `strokes`: background pointer drags. Works on standard canvases without stealing focus, but does **not** ink PencilKit canvases (e.g. Apple Notes Markup).\n" +
          "- `draw`: real mouse polylines. Temporarily brings the target app to the front, draws, then restores the pointer and previous front app. Use only when the user explicitly asked to draw.",
        "## Best practices\n" +
          "- Observe with `screenshot: true` and a fixed `max_width` first; polyline coordinates use that screenshot's pixel space.\n" +
          "- Confirm a drawing tool (pen/marker) is active on the screenshot before calling `draw`; check the toolbar overflow pop-up or menu bar if hidden.",
        `Related: [observe](${urlFor(guidePath("observe"), baseUrl)}), [act](${urlFor(guidePath("act"), baseUrl)})`,
      ].join("\n\n");
    },
  },
  {
    id: "shift",
    title: "Closed-loop drag by units",
    summary: "Move a timeline clip, slider, or element by exact units with readout verification and scale memory.",
    tool: "act",
    aliases: [],
    render(baseUrl) {
      return [
        `# shift — ${this.title}`,
        "Use `{shift: {target, by, px_per_unit | pt_per_unit, readout?, toggle?, axis?, tolerance?}}` inside `act` to move an AX element accurately in a drag-measure-correct loop.",
        "## Fields\n" +
          "- `target` (string, required) — AX text identifying the element to drag.\n" +
          "- `by` (number, required) — signed delta in units (e.g. seconds on a timeline).\n" +
          "- `px_per_unit` or `pt_per_unit` (number) — initial scale estimate (`px_per_unit` uses the last screenshot's pixels); measured scale is remembered for subsequent shifts.\n" +
          "- `readout` (string, optional) — AX text of a live readout (such as a timecode) used as ground truth.\n" +
          "- `toggle` (string, optional) — AX text of a switch clicked before and after the move (e.g. snapping).\n" +
          "- `axis` (`\"x\" | \"y\"`, optional) and `tolerance` (number, optional).",
        `Related: [act](${urlFor(guidePath("act"), baseUrl)}), [jianying](${urlFor(guidePath("jianying"), baseUrl)})`,
      ].join("\n\n");
    },
  },
];

const BY_ID = new Map(SPECS.map((s) => [s.id, s]));
const ALIAS_MAP = new Map();
for (const s of SPECS) { ALIAS_MAP.set(s.id, s.id); for (const a of s.aliases) ALIAS_MAP.set(a, s.id); }

export const GUIDE_IDS = SPECS.map((s) => s.id);
export const resolveGuideId = (raw) => ALIAS_MAP.get(String(raw ?? "").trim().toLowerCase()) ?? null;
export const listGuides = () => SPECS.map(({ id, title, summary, tool, aliases }) => ({ id, title, summary, tool, path: guidePath(id), aliases: [...aliases] }));

export function getGuide(id, { baseUrl = "" } = {}) {
  const canonical = resolveGuideId(id);
  if (!canonical) return null;
  const spec = BY_ID.get(canonical);
  return { id: spec.id, title: spec.title, summary: spec.summary, tool: spec.tool, path: guidePath(spec.id), aliases: [...spec.aliases], markdown: `${spec.render(baseUrl)}\n` };
}

export function renderGuidesIndex({ baseUrl = "" } = {}) {
  const rows = SPECS.map((s) => `- [\`${s.id}\`](${urlFor(guidePath(s.id), baseUrl)}) — ${s.summary}`);
  return `# OpenSkydive capability guides (v${VERSION})\n\nFetch any guide as markdown via \`GET /guides/<id>/agent.md\` (or \`GET /guides\` with \`Accept: application/json\` for structured metadata).\n\n${rows.join("\n")}\n`;
}

function send(req, res, status, contentType, body, extraHeaders = {}) {
  res.writeHead(status, { "content-type": contentType, "cache-control": "no-cache", ...extraHeaders });
  res.end(req.method === "HEAD" ? undefined : body);
}

// HTTP handler for GET /guides, GET /guides/:id and GET /guides/:id/agent.md.
export function guidesRoute(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return send(req, res, 405, "text/plain; charset=utf-8", "Method Not Allowed\n", { allow: "GET, HEAD" });
  }
  const baseUrl = req.headers.host ? `http://${req.headers.host}` : "";
  const p = url.pathname.replace(/\/+$/, "") || "/";
  if (p === "/guides" || p === "/guides/agent.md") {
    const wantsJson = url.searchParams.get("format") === "json" || String(req.headers.accept ?? "").includes("application/json");
    if (wantsJson) return send(req, res, 200, "application/json; charset=utf-8", JSON.stringify({ version: VERSION, guides: listGuides() }, null, 2));
    return send(req, res, 200, "text/markdown; charset=utf-8", renderGuidesIndex({ baseUrl }));
  }
  const m = /^\/guides\/([^/]+?)(?:\/agent\.md)?$/.exec(p);
  if (!m) return send(req, res, 404, "text/markdown; charset=utf-8", `Unknown guide path. Available guides: ${GUIDE_IDS.join(", ")}\n`);
  let rawId;
  try { rawId = decodeURIComponent(m[1]); } catch { rawId = m[1]; }
  const guide = getGuide(rawId, { baseUrl });
  if (!guide) return send(req, res, 404, "text/markdown; charset=utf-8", `Unknown guide "${rawId}". Available guides: ${GUIDE_IDS.join(", ")}\n`);
  return send(req, res, 200, "text/markdown; charset=utf-8", guide.markdown);
}
