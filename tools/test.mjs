// Run: node tools/test.mjs
import assert from "node:assert/strict";
import { webcrypto as c } from "node:crypto";
import { detect, apply, restore, parseKey, formatKey } from "../scrub.js";
import { verifyLicense } from "../license.js";
import { chunkText, align, toSpans, findEntities } from "../ner.js";

const text = `Dear Jane Doe,
Please email jane.doe@acme.com or call +91 98765 43210 / (555) 123-4567.
Acme Pvt Ltd owes 1,250.00 by 2024-01-15. PAN ABCDE1234F, Aadhaar 1234 5678 9012.
Card 4111 1111 1111 1111, SSN 123-45-6789, IBAN GB29 NWBK 6016 1331 9268 19.
Jane confirmed. Meeting with Rahul Sharma and Dr. Patel at http://acme.com/x from 10.0.0.1.
Contact jane.doe@ACME.com again. Order 1234567 and ref 2024-0001 stay. Later Patel replied.`;

const found = detect(text, ["Acme Pvt Ltd"]);
console.log(found.items.map((i) => `${i.type.padEnd(8)} x${i.count}  ${i.value}`).join("\n"));

// detection finds everything but changes nothing until applied
assert.equal(apply(text, found.spans, new Set(found.items.map((i) => i.id))).text, text);

const r = apply(text, found.spans);
console.log("\n" + r.text + "\n---\n" + formatKey(r.key));
for (const leak of ["jane.doe@acme.com", "98765", "123-4567", "Acme Pvt", "Jane", "Doe", "ABCDE1234F", "5678 9012",
  "4111", "123-45-6789", "GB29", "Rahul", "Sharma", "Patel", "10.0.0.1", "http://acme.com"]) {
  assert(!r.text.includes(leak), `leaked: ${leak}`);
}
for (const keep of ["1,250.00", "2024-01-15", "1234567", "2024-0001"]) assert(r.text.includes(keep), `over-scrubbed: ${keep}`);
assert.equal(new Set(r.text.match(/\[EMAIL_\d\]/g)).size, 1); // same address in any case => one placeholder
assert(found.items.some((i) => i.id === "NAME:jane" && i.count === 1), "standalone first name found");
assert(found.items.some((i) => i.id === "NAME:patel" && i.count === 1), "standalone surname found next to \"Dr. Patel\"");
assert(r.text.includes("Later [NAME_"), "sentence-opening word is not swallowed into the name");

// user unticks wrong items: they stay exactly as written, others are scrubbed
const off = new Set(["EMAIL:jane.doe@acme.com", "NAME:rahul sharma"]);
const kept = apply(text, found.spans, off);
assert(kept.text.includes("jane.doe@acme.com") && kept.text.includes("jane.doe@ACME.com") && kept.text.includes("Rahul Sharma"));
assert(!kept.text.includes("4111") && !kept.text.includes("Patel"));
assert(!/\[EMAIL_/.test(kept.text), "no email placeholder left over");
assert(/\[PHONE_1\]/.test(kept.text) && /\[PHONE_2\]/.test(kept.text), "numbering has no gaps");

// round trip
const back = restore(r.text, parseKey(formatKey(r.key)));
assert(back.text.includes("jane.doe@acme.com") && back.text.includes("Rahul Sharma") && back.text.includes("4111 1111 1111 1111"));
assert.equal(restore("Hello NAME_1, see [CLIENT_1].", parseKey(formatKey(r.key))).count, 2); // AI dropped a bracket
assert.equal(restore("[FOO_9] x", {}).text, "[FOO_9] x");
assert.equal(detect("just some plain words here").items.length, 0);

// ---- model plumbing (a fake classifier stands in for the model) ----
assert.deepEqual(align("Hi Jane  Doe!", "jane doe"), [3, 12]); // case + whitespace insensitive
assert.equal(align("Johnson met John", "John", 0)[0], 12, "whole words only");
assert.equal(align("abc", "xyz"), null);
const long = ("Jane Doe called Acme Corp. ").repeat(80); // ~2,100 chars => several chunks
const chunks = chunkText(long);
assert(chunks.length >= 3 && chunks.every((c) => c.str.length <= 800) && chunks.map((c) => c.str).join("") === long);
let calls = 0;
const fake = async (str) => { calls++; return [...str.matchAll(/Jane Doe|Acme Corp/g)].map((m) => ({ entity_group: m[0] === "Jane Doe" ? "PER" : "ORG", word: m[0], score: 0.99 })); };
const cache = new Map();
const spans = await findEntities(long, fake, { cache });
assert.equal(spans.length, 160);
assert(spans.every((sp) => /^(Jane Doe|Acme Corp)$/.test(long.slice(sp.s, sp.e))), "offsets point at the right text in every chunk");
const before = calls; await findEntities(long, fake, { cache });
assert.equal(calls, before, "unchanged chunks come from the cache");
assert.equal(await findEntities(long, fake, { stale: () => true }), null, "stale runs are dropped");
assert.deepEqual(toSpans("Paris and Indian", [{ entity_group: "LOC", word: "Paris", score: 0.9 }, { entity_group: "MISC", word: "Indian", score: 0.9 }, { entity_group: "PER", word: "Paris", score: 0.2 }]),
  [{ s: 0, e: 5, type: "PLACE" }]);
// model spans merge into detection; a single name the heuristic can't see gets scrubbed
const t2 = "Dear Priyanka, call Acme Corp.";
const d2 = detect(t2, [], [{ s: 5, e: 13, type: "NAME" }, { s: 20, e: 29, type: "ORG" }]);
assert.deepEqual(d2.items.map((i) => i.id), ["NAME:priyanka", "ORG:acme corp"]);
assert.equal(apply(t2, d2.spans).text, "Dear [NAME_1], call [ORG_1].");

// license round trip with a throwaway keypair
const algo = { name: "ECDSA", namedCurve: "P-256" };
const kp = await c.subtle.generateKey(algo, true, ["sign", "verify"]);
const pub = await c.subtle.exportKey("jwk", kp.publicKey);
const b64u = (b) => Buffer.from(b).toString("base64url");
const payload = b64u(JSON.stringify({ e: "a@b.com" }));
const sig = b64u(await c.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, Buffer.from(payload)));
const good = `DS1.${payload}.${sig}`;
assert.equal((await verifyLicense(good, pub)).e, "a@b.com");
assert.equal(await verifyLicense(good.slice(0, -3) + "AAA", pub), null);
assert.equal(await verifyLicense(`DS1.${b64u(JSON.stringify({ e: "x@y.com" }))}.${sig}`, pub), null);
assert.equal(await verifyLicense("garbage"), null);
console.log("\nall tests passed");

// detection quality on labelled samples (tools/eval.mjs)
import { score } from "./eval.mjs";
const q = score();
assert.equal(q.hit, q.total, "eval recall:\n" + q.bad.join("\n"));
assert.equal(q.over, 0, "eval over-scrubbed:\n" + q.bad.join("\n"));
console.log(`eval: recall ${q.hit}/${q.total}, over-scrubbed ${q.over}`);

// the model's category wins over the rules' guess, boundaries come from the rules
{
  const t = "Open Visual Studio Code, then email Zenith Mark about Priyanka.";
  const at = (w) => ({ s: t.indexOf(w), e: t.indexOf(w) + w.length });
  const d = detect(t, [], [{ ...at("Visual Studio"), type: "ORG" }, { ...at("Zenith Mark"), type: "ORG" }]);
  const get = (v) => d.items.find((i) => i.value === v);
  assert.equal(get("Visual Studio Code")?.type, "ORG", "model category beats rule category");
  assert.equal(get("Zenith Mark")?.type, "ORG");
  assert(!d.items.some((i) => i.value.startsWith("Open")), "leading verb the model skipped is not scrubbed");
  console.log("model-category checks ok");
}
