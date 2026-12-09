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

// "Invoice 20240115001", "order #1234567890", "tracking: 940011..." look like phone numbers but aren't.
const refCue = (t, i) => {
  const before = t.slice(Math.max(0, i - 20), i);
  return /(?:\b(?:order|invoice|inv|ref|reference|ticket|tracking|txn|transaction|booking|case|id|no|number|awb)\.?|#)[ \t]*[:#-]?[ \t]*$/i.test(before) &&
    !/(?:\b(?:ph|phone|mobile|tel|call|whatsapp|cell|contact|fax)\b)[^\n]{0,14}$/i.test(before);
};

// [type, regex, optional validator(match, text, index)]. Order = tie-break priority.
const PATTERNS = [
  ["EMAIL", /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi],
  ["URL", /https?:\/\/[^\s)>\]]+/gi],
  ["SSN", /\b\d{3}-\d{2}-\d{4}\b/g],
  ["UPI", /(?<![\w.@-])[\w.-]{2,}@(?:ok\w+|ybl|paytm|upi|ibl|axl|apl|sbi|axisbank|hdfcbank|icici|oksbi|okhdfcbank)(?![\w.])/gi],
  ["GSTIN", /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g],
  ["PAN", /\b[A-Z]{5}\d{4}[A-Z]\b/g],
  ["AADHAAR", /\b\d{4} \d{4} \d{4}\b/g],
  ["IBAN", /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g],
  ["CARD", /\b\d(?:[ -]?\d){12,18}\b/g, (m, t, i) => luhn(digits(m)) && !refCue(t, i)],
  ["IP", /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\d)/g, (m, t, i) => m.split(".").every((o) => +o <= 255) && !/\bv(?:ersion)?\.?[ \t]*$|python[ \t]*$|node[ \t]*$/i.test(t.slice(Math.max(0, i - 12), i))],
  ["IFSC", /\b[A-Z]{4}0[A-Z0-9]{6}\b/g],
  ["PHONE", /(?<![\w.])\+?\(?\d[\d ().-]{7,17}\d(?!\w)/g, (m, t, i) => {
    const n = digits(m).length;
    return n >= 9 && n <= 15 && !refCue(t, i);
  }],
];

// Best-effort name guess: 2-4 capitalised words, or a title + name.
const TITLE = /^(?:Mr|Mrs|Ms|Miss|Dr|Prof|Shri|Smt)\.?$/;
const W = "\\p{Lu}[\\p{L}'’-]*\\p{Ll}"; // Anne-Marie, O'Brien, McDonald (not NASA, not FastAPI)
const NAME_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:Mr|Mrs|Ms|Miss|Dr|Prof|Shri|Smt)\\.?[ \\t]+${W}(?:[ \\t]+${W}){0,2}|(?:\\p{Lu}\\.[ \\t]*){1,3}${W}|${W}(?:[ \\t]+(?:${W}|\\p{Lu}\\.)){1,3})(?![\\p{L}\\p{N}])`, "gu");
// Capitalised pairs that are headings or jargon, not people.
const GENERIC = new Set(("steps items plan plans notes summary update updates report reports review agenda status action actions project projects " +
  "release releases weekly daily monthly quarterly annual overview introduction conclusion background requirements timeline budget schedule " +
  "policy policies terms conditions privacy security service services product products feature features issue issues bug bugs task tasks goals goal " +
  "results data analysis design development engineering marketing finance operations manager director engineer department division company business " +
  "account billing payment invoice order orders ticket documentation guide guidelines instructions description details information").split(" "));
// "New York", "West Bengal": first words that make a pair a place.
const PLACE_FIRST = new Set("new san los las santa saint mount lake fort port north south east west united hong sri costa abu buenos rio kuala tel cape navi".split(" "));
const STOP = new Set(
  ("a an the this that these those dear hi hello hey thanks thank regards best kind sincerely please re subject " +
    "our your my his her their we i it is are was were in on at for from to with by of and but or if as so then " +
    "there here when where what who how why not no yes monday tuesday wednesday thursday friday saturday sunday " +
    "january february march april may june july august september october november december " +
    "later also next first second finally however today yesterday tomorrow after before during since until while " +
    "because although see call email contact meeting regarding attached enclosed per cc bcc fwd fw " +
    "met meet spoke saw told sent asked called emailed cc'd ask tell ping team all everyone folks guys sir madam support sales admin info hr dear patient client customer name born dob").split(" ")
);
const stopWord = (w) => STOP.has(w.toLowerCase().replace(/\.$/, ""));


// Single first names have no shape to match, so look at the words around them.
// Case-insensitive cue words without the /i flag (which would make \p{Lu} match lowercase too).
const ci = (src) => src.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`).replace(/\[\[(\w)(\w)\]\]/g, "[$1$2]");
const CAP = "(\\p{Lu}\\p{Ll}{2,}(?:[-'’]\\p{L}+)?)";
const CUES = [
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${["hi","hello","hey","dear","thanks","thank you","thx","cheers","attn","cc","ask","tell","ping","call","email","contact","meet","remind","loop in","forward to","(?:call|meeting|chat|spoke|talk|lunch|sync|catch up|catch-up) with"].map((w) => w.startsWith("(") ? w.replace(/[a-z]+/g, ci) : ci(w)).join("|")})[,:]?[ \\t]+${CAP}(?![\\p{L}\\p{N}])`, "gu"),
  new RegExp(`(?:^|[.!?\\n][ \\t]*)${CAP}(?=[ \\t]+(?:said|says|asked|wants|wanted|called|emailed|mentioned|replied|confirmed|will|would|needs|needed|prefers|joined|works|lives|thinks|agreed|sent)\\b)`, "gmu"),
  new RegExp(`(?:${["regards","thanks","cheers","sincerely","best","thank you","warmly"].map(ci).join("|")})[,!.]?[ \\t]*\\n[ \\t]*${CAP}[ \\t]*$`, "gmu"),
  new RegExp(`(?<![\\p{L}\\p{N}])${CAP}['’]s(?![\\p{L}])`, "gu"),
];
const LABELLED = /(?<![\p{L}\p{N}])(?:full name|name|client|customer|patient|contact|attendee|applicant|employee|candidate|account holder|prepared for|signed by|attn)[ \t]*[:\-–][ \t]*([\p{L}][\p{L}'’.-]*(?:[ \t]+[\p{L}][\p{L}'’.-]*){0,3})/giu;
const DOB = /(?<![\p{L}\p{N}])(?:dob|d\.o\.b\.?|date of birth|born(?: on)?)[ \t]*[:\-]?[ \t]*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?[ \t]+\p{L}{3,9}[ \t,]+\d{4}|\p{L}{3,9}[ \t]+\d{1,2}(?:st|nd|rd|th)?,?[ \t]+\d{4})/giu;
const ROLE = new Set("info support sales admin contact hello hi office team noreply no-reply billing accounts hr help mail email service enquiries".split(" "));

const ORG_SUFFIX = "Pvt\\.?[ \\t]+Ltd\\.?|Private[ \\t]+Limited|Ltd\\.?|Limited|Inc\\.?|LLC|LLP|Corp\\.?|Corporation|GmbH|Technologies|Technology|Solutions|Systems|Labs|Bank|University|Institute|Consulting|Industries|Group|Services|Partners|Associates|Enterprises|Hospital|Foundation|Pharma|Logistics|Studios|Ventures";
const ORG_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${W}[ \\t]+){1,4}(?:${ORG_SUFFIX})(?![\\p{L}\\p{N}])`, "gu");
const ORG_OF = new RegExp(`(?<![\\p{L}\\p{N}])(?:University|Institute|Bank|Ministry|Department|Government)[ \\t]+of[ \\t]+${W}(?:[ \\t]+${W})?`, "gu");
// Labels that give away what follows: [regex with the value in group 1, type, priority]
const CUED = [
  [/(?<![\p{L}\p{N}])(?:account|acct|a\/c|passport|driving licen[sc]e|licen[sc]e|policy|member(?:ship)?|employee|emp|student|customer|patient|national id|aadhaar|aadhar|uan)[ \t]*(?:no\.?|number|num|id|#)?[ \t]*[:#-]?[ \t]*([A-Z0-9][A-Z0-9-]{5,19})(?![\p{L}\p{N}])/giu, "ID", 3],
  [/(?<![\p{L}\p{N}])(?:pin(?:[ \t]?code)?|zip(?:[ \t]?code)?|postcode|postal code)[ \t]*[:#-]?[ \t]*(\d{5,6}(?:-\d{4})?|[A-Z]{1,2}\d[A-Z\d]?[ \t]?\d[A-Z]{2})(?![\p{L}\p{N}])/giu, "POSTCODE", 4],
  [/(?<![\p{L}\p{N}])address[ \t]*[:\-][ \t]*([^\n]{6,100})/giu, "ADDRESS", 4],
  [/(?<![\p{L}\p{N}])\d{1,5}[A-Za-z]?(?:[-\/]\d{1,4})?,?[ \t]+(?:\p{Lu}[\p{L}.'’-]*[ \t]+){1,4}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Nagar|Marg|Colony|Society|Apartments?|Layout|Highway|Hwy|Way|Court|Sector)(?![\p{L}\p{N}])\.?/gu, "ADDRESS", 6],
];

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
      if (!ok || ok(m[0], text, m.index)) cands.push({ s: m.index, e: m.index + m[0].length, type, pri: i + 1 });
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
    const lower = kept.map((p) => p[0].toLowerCase().replace(/\.$/, ""));
    if (lower.some((w) => GENERIC.has(w))) continue;
    const type = kept.length > 1 && PLACE_FIRST.has(lower[0]) ? "PLACE" : "NAME";
    cands.push({ s: m.index + kept[0].index, e: m.index + last.index + last[0].length, type, pri: 99 });
  }

  for (const re of CUES) {
    for (const m of text.matchAll(re)) {
      const w = m[1];
      if (stopWord(w)) continue;
      cands.push({ s: m.index + m[0].lastIndexOf(w), e: m.index + m[0].lastIndexOf(w) + w.length, type: "NAME", pri: 97 });
    }
  }
  for (const m of text.matchAll(LABELLED)) {
    const v = m[1].replace(/[.\s]+$/, "");
    if (!v || stopWord(v)) continue;
    const s0 = m.index + m[0].indexOf(m[1]);
    cands.push({ s: s0, e: s0 + v.length, type: "NAME", pri: 96 });
  }
  for (const m of text.matchAll(DOB)) {
    const s0 = m.index + m[0].indexOf(m[1]);
    cands.push({ s: s0, e: s0 + m[1].length, type: "DOB", pri: 5 });
  }
  for (const m of text.matchAll(ORG_RE)) {
    const parts = [...m[0].matchAll(/\S+/g)];
    let lo = 0;
    while (lo < parts.length - 1 && stopWord(parts[lo][0])) lo++;
    if (parts.length - lo < 2) continue;
    cands.push({ s: m.index + parts[lo].index, e: m.index + m[0].replace(/\.$/, "").length, type: "ORG", pri: 90 });
  }
  for (const m of text.matchAll(ORG_OF)) cands.push({ s: m.index, e: m.index + m[0].length, type: "ORG", pri: 90 });
  for (const [re, type, pri] of CUED) {
    for (const m of text.matchAll(re)) {
      const g = m[1] ?? m[0];
      const v = g.replace(/[\s.,;]+$/, "");
      if (type === "ID" && digits(v).length < 4) continue;
      const s0 = m.index + m[0].indexOf(g);
      cands.push({ s: s0, e: s0 + v.length, type, pri });
    }
  }
  // Names hidden in addresses: priyanka.sharma@x.com -> Priyanka, Sharma elsewhere in the text.
  for (const c of cands.filter((k) => k.type === "EMAIL")) {
    const local = text.slice(c.s, c.e).split("@")[0];
    if (!/[._-]/.test(local) && ROLE.has(local.toLowerCase())) continue;
    for (const w of local.split(/[._-]/)) {
      if (/^\p{L}{3,}$/u.test(w) && !ROLE.has(w.toLowerCase()) && !stopWord(w)) {
        for (const m of text.matchAll(wholeWord(w, "giu"))) {
          if (!(m.index >= c.s && m.index < c.e)) cands.push({ s: m.index, e: m.index + w.length, type: "NAME", pri: 95 });
        }
      }
    }
  }

  // The model decides what something IS. Where a rule-based guess overlaps a model entity, keep the rule's
  // boundaries (they often catch more words) but take the model's category, and drop leading words the model left out.
  const ents = cands.filter((c) => c.pri === 50);
  if (ents.length) {
    for (const c of cands) {
      if (c.pri < 90 || !["NAME", "ORG", "PLACE"].includes(c.type)) continue;
      let best = null, bestLen = 0;
      for (const en of ents) {
        const o = Math.min(c.e, en.e) - Math.max(c.s, en.s);
        if (o > bestLen) { best = en; bestLen = o; }
      }
      if (!best) continue;
      c.type = best.type;
      c.pri = 51;
      for (let m; c.s < best.s && (m = /^\S+\s+/.exec(text.slice(c.s, c.e))) && c.s + m[0].length <= best.s; ) c.s += m[0].length;
    }
  }

  // "Jane Doe" found once: also catch "Jane" and "Doe" on their own elsewhere.
  const words = new Set();
  for (const c of resolve([...cands])) {
    if (c.type !== "NAME") continue;
    for (const w of text.slice(c.s, c.e).split(/\s+/)) {
      if (/^\p{Lu}[\p{L}'’-]{2,}$/u.test(w) && !TITLE.test(w) && !stopWord(w)) words.add(w);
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
