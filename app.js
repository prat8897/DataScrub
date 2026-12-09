import { detect, apply, formatKey, parseKey, restore } from "./scrub.js";
import { loadNer, findEntities } from "./ner.js";
import { verifyLicense } from "./license.js";

const BUY_URL = ""; // paste your Stripe Payment Link here
const FREE_LIMIT = 5000; // characters per scrub on the free plan
const LABEL = {
  EMAIL: "Email", URL: "Web address", PHONE: "Phone", IP: "IP address", CARD: "Card number", IBAN: "IBAN",
  SSN: "SSN", PAN: "PAN", AADHAAR: "Aadhaar", GSTIN: "GSTIN", UPI: "UPI id", DOB: "Date of birth", IFSC: "IFSC", ID: "ID number", POSTCODE: "Postcode", ADDRESS: "Address", NAME: "Name", ORG: "Organisation", PLACE: "Place", CLIENT: "Client name",
};

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const saved = () => store.get("ds-clients").split("\n").filter(Boolean);

let pro = false;
let found = { spans: [], items: [] };
const off = new Set(); // item ids the user chose to keep
const retype = new Map(); // item id -> type the user picked instead of the detected one
const EDITABLE = ["NAME", "ORG", "PLACE", "CLIENT"]; // types the user can switch between
const typeOf = (x) => retype.get(x.id) || x.type;
const shown = () => found.spans.map((s) => ({ ...s, type: typeOf(s) }));
const extra = new Set(); // names added by hand this session
const seen = new Set(); // item ids already shown, so places can start unticked once
let ner = { text: null, spans: [] }; // model results, valid only for the text they were computed from
const nerCache = new Map();
let nerRun = 0;

// ---- detect + review ----
function analyze() {
  const text = $("input").value;
  $("review").hidden = !text.trim();
  found = detect(text, terms(), ner.text === text ? ner.spans : []);
  render(text);
  smart(text);
}
const terms = () => [...new Set([...extra, ...(pro ? saved() : [])])];

// Smart detection: load the on-device model (first use only), then add its names, organisations and places.
async function smart(text) {
  const run = ++nerRun, note = (t) => run === nerRun && ($("smartNote").textContent = t);
  if (!$("smart").checked || !text.trim() || (!pro && text.length > FREE_LIMIT)) return note("");
  if (ner.text === text) return note("Smart detection on.");
  try {
    note("Loading the name detector…");
    const classify = await loadNer((pct) => note(`Loading the name detector… ${Math.round(pct)}% (one-time download)`));
    const spans = await findEntities(text, classify, {
      cache: nerCache,
      stale: () => run !== nerRun,
      onProgress: (i, n) => note(`Analysing… ${i}/${n}`),
    });
    if (!spans) return;
    ner = { text, spans };
    found = detect(text, terms(), spans);
    render(text);
    note("Smart detection on.");
  } catch (err) {
    console.warn("smart detection failed", err);
    note("Smart detection isn't available here, so basic detection is being used.");
  }
}

function render(text) {
  for (const it of found.items) if (!seen.has(it.id)) { seen.add(it.id); if (it.type === "PLACE") off.add(it.id); }
  const kept = found.items.filter((i) => !off.has(i.id));
  const n = kept.reduce((a, i) => a + i.count, 0);
  const tooLong = !pro && text.length > FREE_LIMIT;

  $("found").textContent = found.items.length
    ? `${found.items.length} found. Highlighted = will be scrubbed. Click one to keep it as is.`
    : "Nothing detected. Add names below if needed.";

  const pv = $("preview");
  pv.replaceChildren();
  let at = 0;
  for (const sp of found.spans) {
    pv.append(text.slice(at, sp.s));
    const m = document.createElement("mark");
    m.textContent = text.slice(sp.s, sp.e);
    m.dataset.id = sp.id;
    m.title = LABEL[typeOf(sp)];
    m.className = off.has(sp.id) ? "off" : "";
    pv.append(m);
    at = sp.e;
  }
  pv.append(text.slice(at));

  const ul = $("items");
  ul.replaceChildren();
  for (const it of found.items) {
    const li = document.createElement("label");
    li.className = "chip";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !off.has(it.id);
    cb.onchange = () => toggle(it.id);
    li.append(cb, ` ${it.value} `);
    if (EDITABLE.includes(it.type)) {
      const sel = document.createElement("select");
      sel.title = "Change what this is";
      for (const t of EDITABLE) sel.add(new Option(LABEL[t], t, false, t === typeOf(it)));
      sel.onchange = () => setType(it, sel.value);
      li.append(sel);
    } else {
      const lab = document.createElement("small");
      lab.textContent = LABEL[it.type];
      li.append(lab);
    }
    if (it.count > 1) { const c = document.createElement("small"); c.textContent = ` ×${it.count}`; li.append(c); }
    ul.append(li);
  }

  $("scrubBtn").textContent = `Scrub ${n} item${n === 1 ? "" : "s"}`;
  $("scrubBtn").disabled = !n || tooLong;
  $("limit").textContent = tooLong
    ? `Free plan scrubs up to ${FREE_LIMIT.toLocaleString()} characters; this text has ${text.length.toLocaleString()}. Unlock Pro for unlimited length.`
    : "";
}

// Switch an item between Name / Organisation / Place / Client. Single words that are part of it ("Acme" in "Acme Corp") follow.
function setType(it, type) {
  const words = new Set(it.value.toLowerCase().split(/\s+/));
  for (const o of found.items) {
    if (o === it || (EDITABLE.includes(o.type) && !o.value.includes(" ") && words.has(o.value.toLowerCase()) && words.size > 1)) retype.set(o.id, type);
  }
  retype.set(it.id, type);
  if (type !== "PLACE") off.delete(it.id); // a place starts unticked; anything else the user just set is meant to be scrubbed
  render($("input").value);
}

function toggle(id) {
  off.has(id) ? off.delete(id) : off.add(id);
  render($("input").value);
}

let timer;
$("input").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(analyze, 250); });
$("preview").onclick = (e) => { if (e.target.dataset?.id) toggle(e.target.dataset.id); };

$("addBtn").onclick = () => {
  const v = $("add").value.trim();
  if (!v) return;
  if (!$("input").value.toLowerCase().includes(v.toLowerCase())) {
    $("addNote").textContent = "That isn't in the pasted text.";
    return;
  }
  extra.add(v);
  if (pro) store.set("ds-clients", [...new Set([...saved(), v])].join("\n"));
  $("add").value = $("addNote").textContent = "";
  analyze();
};
$("smart").onchange = () => { ner = { text: null, spans: [] }; analyze(); };
$("add").onkeydown = (e) => { if (e.key === "Enter") $("addBtn").click(); }; // never return false here: that cancels every keystroke

// ---- scrub (only what the user confirmed) / restore ----
$("scrubBtn").onclick = () => {
  const r = apply($("input").value, shown(), off);
  $("out").value = r.text;
  $("key").value = formatKey(r.key);
  $("restoreKey").value = $("key").value;
  $("note").textContent = `${r.count} replaced. Copy the result below.`;
  $("result").scrollIntoView({ behavior: "smooth", block: "start" });
};

$("restoreBtn").onclick = () => {
  const r = restore($("reply").value, parseKey($("restoreKey").value));
  $("restored").value = r.text;
  $("note2").textContent = `${r.count} placeholder${r.count === 1 ? "" : "s"} restored.`;
};

document.querySelectorAll("[data-copy]").forEach((b) => {
  b.onclick = async () => {
    await navigator.clipboard.writeText($(b.dataset.copy).value);
    const t = b.textContent;
    b.textContent = "Copied";
    setTimeout(() => (b.textContent = t), 1200);
  };
});

$("dlKey").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([$("key").value], { type: "text/plain" }));
  a.download = "datascrub-key.txt";
  a.click();
  URL.revokeObjectURL(a.href);
};

// ---- Pro ----
async function activate(key, quiet) {
  const d = await verifyLicense(key);
  pro = !!d;
  document.body.classList.toggle("pro", pro);
  $("forget").hidden = !pro;
  if (pro) {
    store.set("ds-license", key.trim());
    $("licNote").textContent = `Pro active for ${d.e}. Names you add are remembered in this browser.`;
    analyze();
  } else if (!quiet) {
    $("licNote").textContent = "That key isn't valid. Check you copied all of it.";
  }
}
$("licBtn").onclick = () => activate($("lic").value, false);
$("forget").onclick = () => { store.set("ds-clients", ""); extra.clear(); analyze(); $("licNote").textContent = "Saved names cleared."; };
if (store.get("ds-license")) activate(store.get("ds-license"), true);

// ---- buy links ----
document.querySelectorAll("[data-buy]").forEach((a) => {
  if (BUY_URL) a.href = BUY_URL;
  else { a.textContent = "Pro: coming soon"; a.removeAttribute("href"); }
});
