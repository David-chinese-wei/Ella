// MCP tool output schemas and result formatting for `observe` and `act`.
// Deployment-wide output modes (config `mcpOutputMode` or env `OPENSKYDIVE_MCP_OUTPUT_MODE`):
//   compatible (default): full payload in both `content[0].text` and `structuredContent`, so
//     text-only MCP clients keep working unchanged.
//   compact: full payload only in `structuredContent`, with a short text notice in
//     `content[0].text` (and the error summary on failure). `isError` and any image blocks stay.

export const OBSERVE_OUTPUT_SCHEMA = {
  type: "object",
  required: ["ok"],
  properties: {
    ok: { type: "boolean" },
    app: { type: "string" },
    capture_id: { type: "string" },
    text: { type: "string" },
    screenshot: {
      type: "object",
      properties: {
        width: { type: "number" },
        height: { type: "number" },
        mime_type: { type: "string" },
      },
    },
    error: { type: "string" },
  },
};

export const ACT_OUTPUT_SCHEMA = {
  type: "object",
  required: ["ok"],
  properties: {
    ok: { type: "boolean" },
    effect: { type: "string" },
    capture_id: { type: "string" },
    app: { type: "string" },
    failed: {
      type: ["object", "null"],
      properties: {
        i: { type: "number" },
        error: { type: "string" },
        step: { type: "object" },
        aborted: { type: "boolean" },
      },
    },
    total_ms: { type: "number" },
    timing: {
      type: "object",
      properties: {
        steps_ms: { type: "number" },
        state_ms: { type: "number" },
        image_ms: { type: "number" },
      },
    },
    events: {
      type: "array",
      items: {
        type: "object",
        properties: {
          i: { type: "number" },
          step: { type: "string" },
          ms: { type: "number" },
          note: { type: "string" },
          effect: { type: "string" },
          route: { type: "string" },
          evidence: { type: "string" },
          hint: { type: "string" },
        },
      },
    },
    state: { type: "string" },
    foreground: { type: "string" },
    error: { type: "string" },
  },
};

function observeCompactText(app, text, hasShot) {
  const lines = text ? text.split("\n").length : 0;
  const shot = hasShot ? ", screenshot attached" : "";
  return `Observed ${app} (${lines} line${lines === 1 ? "" : "s"}${shot}); full result is in structuredContent.`;
}

function actCompactText(app, rest) {
  if (rest.ok) {
    const n = rest.events?.length ?? 0;
    return `act on ${app} succeeded (${n} step${n === 1 ? "" : "s"}, ${rest.total_ms ?? 0} ms); full result is in structuredContent.`;
  }
  const at = rest.failed?.i != null ? ` at step ${rest.failed.i}` : "";
  const reason = rest.failed?.error ?? "plan failed";
  return `act on ${app} failed${at}: ${reason} (details in structuredContent).`;
}

export function formatObserveResult({ app, text, png, shot, capture_id, mode = "compatible", extras = [] }) {
  const structuredContent = {
    ok: true,
    ...(typeof app === "string" && { app }),
    ...(capture_id && { capture_id }),
    text,
    ...(png && { screenshot: shot ? { width: shot.width, height: shot.height, mime_type: shot.mime } : {} }),
  };
  const body = mode === "compact" ? observeCompactText(app ?? "app", text, Boolean(png)) : text;
  return { content: [{ type: "text", text: body }, ...extras], structuredContent };
}

export function formatActResult({ app, rest, mode = "compatible", extras = [] }) {
  const body = mode === "compact" ? actCompactText(app ?? "app", rest) : JSON.stringify(rest, null, 1);
  return {
    content: [{ type: "text", text: body }, ...extras],
    structuredContent: rest,
    isError: !rest.ok,
  };
}

export function formatErrorResult({ name, app, error }) {
  const message = typeof error === "string" ? error : error?.message ?? String(error);
  const structuredContent = {
    ok: false,
    ...(typeof app === "string" && app ? { app } : {}),
    error: message,
  };
  return {
    content: [{ type: "text", text: `openskydive ${name} failed: ${message}` }],
    structuredContent,
    isError: true,
  };
}
