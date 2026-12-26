// Snapshot-scoped element tokens ("<capture_id>:<index>", e.g. "c7:17") and capture_id validation.
// Keeps stale clicks/scrolls from hitting a renumbered element after a newer `ax` snapshot.

const TOKEN_RE = /^(c\d+):(\d+)$/;

export function parseCaptureToken(value) {
  if (typeof value !== "string") return null;
  const m = TOKEN_RE.exec(value.trim());
  if (!m) return null;
  return { captureId: m[1], index: Number(m[2]) };
}

export function isCaptureToken(value) {
  return parseCaptureToken(value) !== null;
}

export function formatCaptureToken(captureId, index) {
  return `${captureId}:${index}`;
}

export function assertCaptureFresh(expected, current, target) {
  if (!expected || !current) return;
  if (expected !== current) {
    throw new Error(`stale snapshot target ${JSON.stringify(target)}: capture_id "${expected}" does not match current "${current}"; observe again`);
  }
}
