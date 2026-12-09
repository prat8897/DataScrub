// datascrub core: pure functions, no DOM, no network.
//   detect(text, terms, entities) -> { spans, items }   find candidates, change nothing
//   apply(text, spans, off) -> { text, key }  scrub only what the user confirmed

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

// Best-effort name guess: 2-4 capitalised words, or a title + name.
const TITLE = /^(?:Mr|Mrs|Ms|Miss|Dr|Prof|Shri|Smt)\.?$/;
const NAME_RE = /(?<![\p{L}\p{N}])(?:(?:Mr|Mrs|Ms|Miss|Dr|Prof|Shri|Smt)\.?[ \t]+\p{Lu}\p{Ll}+(?:[ \t]+\p{Lu}\p{Ll}+){0,2}|\p{Lu}\p{Ll}+(?:[ \t]+\p{Lu}\p{Ll}+){1,3})(?![\p{L}\p{N}])/gu;
const STOP = new Set(
  ("a an the this that these those dear hi hello hey thanks thank regards best kind sincerely please re subject " +
    "our your my his her their we i it is are was were in on at for from to with by of and but or if as so then " +
    "there here when where what who how why not no yes monday tuesday wednesday thursday friday saturday sunday " +
    "january february march april may june july august september october november december " +
    "later also next first second finally however today yesterday tomorrow after before during since until while " +
    "because although see call email contact meeting regarding attached enclosed per cc bcc fwd fw").split(" ")
);
const stopWord = (w) => STOP.has(w.toLowerCase().replace(/\.$/, ""));

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wholeWord = (s, flags) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(s).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, flags);

// Longest match wins; ties go to the higher-priority type. Drops overlaps.
function resolve(cands) {
  cands.sort((a, b) => b.e - b.s - (a.e - a.s) || a.pri - b.pri || a.s - b.s);
  const out = [];
  for (const c of cands) if (!out.some((k) => c.s < k.e && c.e > k.s)) out.push(c);
  return out.sort((a, b) => a.s - b.s);
}

// `entities` are optional spans from the on-device name model: [{ s, e, type: NAME | ORG | PLACE }].
export function detect(text, terms = [], entities = []) {
  const cands = [];
  for (const en of entities) if (en.s >= 0 && en.e <= text.length && en.s < en.e) cands.push({ ...en, pri: 50 });

  for (const t of terms) {
    for (const m of text.matchAll(wholeWord(t, "giu"))) {
      cands.push({ s: m.index, e: m.index + m[0].length, type: "CLIENT", pri: 0 });
    }
  }
  PATTERNS.forEach(([type, re, ok], i) => {
    for (const m of text.matchAll(re)) {
      if (!ok || ok(m[0])) cands.push({ s: m.index, e: m.index + m[0].length, type, pri: i + 1 });
    }
  });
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

  // "Jane Doe" found once: also catch "Jane" and "Doe" on their own elsewhere.
  const words = new Set();
  for (const c of resolve([...cands])) {
    if (c.type !== "NAME") continue;
    for (const w of text.slice(c.s, c.e).split(/\s+/)) {
      if (/^\p{Lu}[\p{L}'-]{2,}$/u.test(w) && !TITLE.test(w) && !stopWord(w)) words.add(w);
    }
  }
  for (const w of words) {
    for (const m of text.matchAll(wholeWord(w, "gu"))) cands.push({ s: m.index, e: m.index + w.length, type: "NAME", pri: 98 });
  }

  // One item per unique value; one span per occurrence.
  const items = new Map(), spans = [];
  for (const c of resolve(cands)) {
    const raw = text.slice(c.s, c.e);
    const id = c.type + ":" + raw.toLowerCase().replace(/\s+/g, " ");
    let it = items.get(id);
    if (!it) items.set(id, (it = { id, type: c.type, value: raw, count: 0 }));
    it.count++;
    spans.push({ s: c.s, e: c.e, id, type: c.type, value: it.value });
  }
  return { spans, items: [...items.values()] };
}

// `off` is a Set of item ids the user chose to keep. Numbering follows first appearance.
export function apply(text, spans, off = new Set()) {
  const nums = {}, ph = new Map(), key = [];
  let out = "", at = 0, count = 0;
  for (const sp of spans) {
    if (off.has(sp.id)) continue;
    if (!ph.has(sp.id)) {
      nums[sp.type] = (nums[sp.type] || 0) + 1;
      ph.set(sp.id, `[${sp.type}_${nums[sp.type]}]`);
      key.push({ ph: ph.get(sp.id), value: sp.value });
    }
    out += text.slice(at, sp.s) + ph.get(sp.id);
    at = sp.e;
    count++;
  }
  return { text: out + text.slice(at), key, count };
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
