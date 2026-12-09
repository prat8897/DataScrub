// Usage:
//   node tools/keygen.mjs init              create tools/private.jwk (once) and print the public key
//   node tools/keygen.mjs issue a@b.com     print a Pro license key for a buyer
// tools/private.jwk is the secret that signs licenses. Never commit or share it.
import { webcrypto as c } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("./private.jwk", import.meta.url));
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const [cmd, arg] = process.argv.slice(2);
const algo = { name: "ECDSA", namedCurve: "P-256" };

if (cmd === "init") {
  if (existsSync(file)) { console.error("private.jwk already exists; refusing to overwrite."); process.exit(1); }
  const kp = await c.subtle.generateKey(algo, true, ["sign", "verify"]);
  writeFileSync(file, JSON.stringify(await c.subtle.exportKey("jwk", kp.privateKey)));
  chmodSync(file, 0o600);
  const { kty, crv, x, y } = await c.subtle.exportKey("jwk", kp.publicKey);
  console.log(JSON.stringify({ kty, crv, x, y }));
} else if (cmd === "issue" && arg) {
  const key = await c.subtle.importKey("jwk", JSON.parse(readFileSync(file, "utf8")), algo, false, ["sign"]);
  const payload = b64u(JSON.stringify({ e: arg, t: new Date().toISOString().slice(0, 10) }));
  const sig = await c.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(payload));
  console.log(`DS1.${payload}.${b64u(sig)}`);
} else {
  console.error("usage: keygen.mjs init | issue <email>");
  process.exit(1);
}
