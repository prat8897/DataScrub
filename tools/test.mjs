// Run: node tools/test.mjs
import assert from "node:assert/strict";
import { webcrypto as c } from "node:crypto";
import { scrub, restore, parseKey, formatKey } from "../scrub.js";
import { verifyLicense } from "../license.js";

const text = `Dear Jane Doe,
Please email jane.doe@acme.com or call +91 98765 43210 / (555) 123-4567.
Acme Pvt Ltd owes 1,250.00 by 2024-01-15. PAN ABCDE1234F, Aadhaar 1234 5678 9012.
Card 4111 1111 1111 1111, SSN 123-45-6789, IBAN GB29 NWBK 6016 1331 9268 19.
Ms Doe confirmed. Meeting with Rahul Sharma and Dr. Patel at http://acme.com/x from 10.0.0.1.
Contact jane.doe@ACME.com again. Order 1234567 and ref 2024-0001 stay.`;

const r = scrub(text, "Jane Doe, Jane, Ms Doe\nAcme Pvt Ltd, Acme");
console.log(r.text, "\n---\n" + formatKey(r.key));

for (const bad of ["jane.doe@acme.com", "98765", "123-4567", "Acme Pvt", "Jane", "Doe", "ABCDE1234F", "5678 9012",
  "4111", "123-45-6789", "GB29", "Rahul", "Sharma", "Patel", "10.0.0.1", "http://acme.com"]) {
  assert(!r.text.includes(bad), `leaked: ${bad}`);
}
for (const keep of ["1,250.00", "2024-01-15", "1234567", "2024-0001"]) assert(r.text.includes(keep), `over-scrubbed: ${keep}`);
assert.equal(r.text.match(/\[EMAIL_\d\]/g).length, 2); // same address (any case) => same placeholder
assert.equal(new Set(r.text.match(/\[EMAIL_\d\]/g)).size, 1);
assert.equal(r.text.match(/\[CLIENT_1\]/g).length, 2); // "Jane Doe" and "Ms Doe" share one placeholder

// round trip: restore returns the canonical spelling, everything else exact
const back = restore(r.text, parseKey(formatKey(r.key)));
assert(back.text.includes("jane.doe@acme.com") && back.text.includes("Rahul Sharma") && back.text.includes("4111 1111 1111 1111"));
// AI reply that drops brackets
assert.equal(restore("Hello CLIENT_1, see [NAME_1].", parseKey(formatKey(r.key))).count, 2);
// unknown placeholders are left alone
assert.equal(restore("[FOO_9] x", {}).text, "[FOO_9] x");
// nothing to find
assert.equal(scrub("just some plain words here", "").count, 0);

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
