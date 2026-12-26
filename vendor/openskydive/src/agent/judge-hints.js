// Facts the verdict request states outright, found by code, for a judge model too weak to apply its
// rules unaided. A date or time typed into a name or title is the common false "done": Mars-1.8 Ember
// quoted the title "Call the dentist tomorrow at 9 AM" as proof of a due date (run a28cbc64,
// 2026-12-18) although rule 1 says otherwise. So when a text field in a NOW state holds a date or time
// phrase of the request together with other words, the request says so in one line.

const DAY = "today|tonight|tomorrow|yesterday|next week|(?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.? \\d{1,2}(?:st|nd|rd|th)?";
const TIME = "\\d{1,2}[:.]\\d{2}(?:\\s*[ap]\\.?m)?|\\d{1,2}\\s*[ap]\\.?m|noon|midnight";
const PHRASE = new RegExp(`\\b(?:${DAY}|${MONTH}|${TIME})(?![\\w])`, "gi");
const FIELD = /\b(?:text field|text area|combo box|search text field)\b.*?\bValue: (.+?)(?:, (?:Secondary Actions|Help|ID): |$)/;
const FILLER = /\b(?:at|on|by|for|in|the|a|an)\b/gi;

// The date and time phrases of the request, lowercased and with spaces collapsed.
export function datePhrases(said) {
  const out = new Set();
  for (const s of said) for (const m of String(s).matchAll(PHRASE)) out.add(m[0].toLowerCase().replace(/\s+/g, " "));
  return [...out];
}

// One line per text field of a NOW state that holds a request's date or time phrase among other words.
// A field that holds only the phrase (a date field showing "Tomorrow") is a value in its own place.
export function fieldHints(said, apps) {
  const phrases = datePhrases(said);
  if (!phrases.length) return [];
  const hints = [];
  for (const { app, now } of apps) {
    for (const line of String(now?.state ?? "").split("\n")) {
      const value = FIELD.exec(line)?.[1]?.trim();
      if (!value) continue;
      const low = value.toLowerCase().replace(/\s+/g, " ");
      const hit = phrases.find((p) => low.includes(p));
      if (!hit) continue;
      const rest = phrases.reduce((s, p) => s.split(p).join(" "), low).replace(FILLER, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (!/\p{L}{3,}/u.test(rest)) continue;
      hints.push(`${app}: a text field holds "${value}". "${hit}" is typed inside that text, so it is not a date or time set (rule 1); look for the date or time in a field of its own.`);
    }
  }
  return [...new Set(hints)].slice(0, 5);
}
