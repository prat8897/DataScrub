import { scrub, restore, parseKey, formatKey } from "./scrub.js";
import { verifyLicense } from "./license.js";

const BUY_URL = ""; // paste your Stripe Payment Link here
const FREE_LIMIT = 5000; // characters per scrub on the free plan

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
let pro = false;

// ---- scrub / restore ----
$("scrubBtn").onclick = () => {
  const text = $("input").value;
  if (!pro && text.length > FREE_LIMIT) {
    $("out").value = $("key").value = "";
    $("note").textContent = `Free plan handles ${FREE_LIMIT.toLocaleString()} characters; this text has ${text.length.toLocaleString()}. Nothing was output. Unlock Pro for unlimited length.`;
    return;
  }
  const r = scrub(text, $("clients").value, $("guess").checked);
  $("out").value = r.text;
  $("key").value = formatKey(r.key);
  $("note").textContent = r.count
    ? `${r.count} replaced, ${r.key.length} unique. Skim the result before sharing.`
    : "Nothing found. Add client names above if they weren't detected.";
};

$("restoreBtn").onclick = () => {
  const r = restore($("reply").value, parseKey($("key").value));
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
  if (pro) {
    store.set("ds-license", key.trim());
    $("clients").value ||= store.get("ds-clients");
    $("licNote").textContent = `Pro active for ${d.e}. Your client list is now saved in this browser.`;
  } else if (!quiet) {
    $("licNote").textContent = "That key isn't valid. Check you copied all of it.";
  }
}
$("licBtn").onclick = () => activate($("lic").value, false);
$("clients").addEventListener("input", () => pro && store.set("ds-clients", $("clients").value));
if (store.get("ds-license")) activate(store.get("ds-license"), true);

// ---- buy links ----
document.querySelectorAll("[data-buy]").forEach((a) => {
  if (BUY_URL) a.href = BUY_URL;
  else { a.textContent = "Pro: coming soon"; a.removeAttribute("href"); }
});
