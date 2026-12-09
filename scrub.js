// datascrub core: pure functions, no DOM, no network.

const luhn = (s) => {
  let sum = 0, alt = false;
  for (let i = s.length - 1; i >= 0; i--) {
    let d = +s[i];
    if (alt && (d *= 2) > 9) d -= 9;
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0;
};
const digits = (s) => s.replace(/\D/g, "");

// [type, regex, optional validator]. Order = tie-break priority.
const PATTERNS = [
  ["EMAIL", /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi],
  ["URL", /https?:\/\/[^\s)>\]]+/gi],
  ["SSN", /\b\d{3}-\d{2}-\d{4}\b/g],
  ["PAN", /\b[A-Z]{5}\d{4}[A-Z]\b/g],
  ["AADHAAR", /\b\d{4} \d{4} \d{4}\b/g],
  ["IBAN", /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g],
  ["CARD", /\b\d(?:[ -]?\d){12,18}\b/g, (m) => luhn(digits(m))],
  ["IP", /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  ["PHONE", /(?<![\w.])\+?\(?\d[\d ().-]{7,17}\d(?!\w)/g, (m) => {
    const n = digits(m).length;
    return n >= 9 && n <= 15;
  }],
];

// Best-effort guess for personal names: 2-4 capitalised words, or a title + name.
const TITLE = /^(?:Mr|Mrs|Ms|Miss|Dr|Prof|Shri|Smt)\.?$/;
const NAME_RE = /\b(?:(?:Mr|Mrs|Ms|Miss|Dr|Prof|Shri|Smt)\.?[ \t]+[A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){0,2}|[A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){1,3})\b/g;
const STOP = new Set(
  ("a an the this that these those dear hi hello hey thanks thank regards best kind sincerely please re subject " +
    "our your my his her their we i it is are was were in on at for from to with by of and but or if as so then " +
    "there here when where what who how why not no yes monday tuesday wednesday thursday friday saturday sunday " +
    "january february march april may june july august september october november december").split(" ")
);
const stopWord = (w) => STOP.has(w.toLowerCase().replace(/\.$/, ""));

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// One client per line; comma-separated spellings. The first spelling is the one restored.
function parseClients(src) {
  return src
    .split("\n")
    .map((l) => l.split(",").map((s) => s.trim()).filter(Boolean))
    .filter((v) => v.length)
    .map((variants, i) => ({ id: i + 1, variants }));
}

export function scrub(text, clientsSrc = "", guessNames = true) {
  const cands = [];

  for (const c of parseClients(clientsSrc)) {
    for (const v of c.variants) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(v).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu");
      for (const m of text.matchAll(re)) {
        cands.push({ s: m.index, e: m.index + m[0].length, type: "CLIENT", id: c.id, label: c.variants[0], pri: 0 });
      }
    }
  }

  PATTERNS.forEach(([type, re, ok], i) => {
    for (const m of text.matchAll(re)) {
      if (!ok || ok(m[0])) cands.push({ s: m.index, e: m.index + m[0].length, type, pri: i + 1 });
    }
  });

  if (guessNames) {
    for (const m of text.matchAll(NAME_RE)) {
      const parts = [...m[0].matchAll(/\S+/g)];
      let lo = 0, hi = parts.length;
      while (lo < hi && stopWord(parts[lo][0])) lo++;
      while (hi > lo && stopWord(parts[hi - 1][0])) hi--;
      const kept = parts.slice(lo, hi);
      if (!kept.length || (kept.length < 2 && !TITLE.test(kept[0][0]) && !TITLE.test(parts[0][0]))) continue;
      const last = kept[kept.length - 1];
      cands.push({ s: m.index + kept[0].index, e: m.index + last.index + last[0].length, type: "NAME", pri: 99 });
    }
  }

  // Longest match wins; ties go to the higher-priority type. Drop overlaps.
  cands.sort((a, b) => b.e - b.s - (a.e - a.s) || a.pri - b.pri || a.s - b.s);
  const chosen = [];
  for (const c of cands) if (!chosen.some((k) => c.s < k.e && c.e > k.s)) chosen.push(c);
  chosen.sort((a, b) => a.s - b.s);

  const seen = new Map(), counts = {}, clientKey = new Map(), otherKey = [];
  let out = "", at = 0;
  for (const c of chosen) {
    const raw = text.slice(c.s, c.e);
    let ph;
    if (c.type === "CLIENT") {
      ph = `[CLIENT_${c.id}]`;
      clientKey.set(c.id, { ph, value: c.label });
    } else {
      const norm = c.type + ":" + raw.toLowerCase().replace(/\s+/g, " ");
      if (!seen.has(norm)) {
        counts[c.type] = (counts[c.type] || 0) + 1;
        ph = `[${c.type}_${counts[c.type]}]`;
        seen.set(norm, ph);
        otherKey.push({ ph, value: raw });
      }
      ph = seen.get(norm);
    }
    out += text.slice(at, c.s) + ph;
    at = c.e;
  }
  out += text.slice(at);

  const key = [...[...clientKey.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]), ...otherKey];
  return { text: out, key, count: chosen.length };
}

export const formatKey = (key) => key.map((k) => `${k.ph} = ${k.value}`).join("\n");

export function parseKey(src) {
  const map = {};
  for (const line of src.split("\n")) {
    const m = line.match(/^\s*\[?([A-Za-z]+_\d+)\]?\s*=\s*(.+?)\s*$/);
    if (m) map[m[1].toUpperCase()] = m[2];
  }
  return map;
}

// Also catches placeholders an AI wrote without brackets (CLIENT_1).
export function restore(text, map) {
  let count = 0;
  const out = text.replace(/\[?\b([A-Za-z]+_\d+)\b\]?/g, (m, id) => {
    const v = map[id.toUpperCase()];
    if (v === undefined) return m;
    count++;
    return v;
  });
  return { text: out, count };
}
