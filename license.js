// Pro licenses are signed offline with tools/keygen.mjs and verified here with the public key.
// No server, no account. A key looks like: DS1.<payload>.<signature>
export const PUBLIC_KEY = {
  kty: "EC",
  crv: "P-256",
  x: "KFv6Ha-fsEFcJASkV0MwWGF9cuAfaELudNVxyJ_RJcg",
  y: "BDHhzpXMjVJuSui0kRur8HYKZsdhpDoar7hCb0kZvp8",
};

const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// Returns the license payload ({ e: email, t: issued date }) or null if invalid.
export async function verifyLicense(key, pub = PUBLIC_KEY) {
  try {
    const [v, payload, sig] = key.trim().split(".");
    if (v !== "DS1" || !payload || !sig) return null;
    const k = await crypto.subtle.importKey("jwk", pub, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, k, fromB64u(sig), new TextEncoder().encode(payload));
    return ok ? JSON.parse(new TextDecoder().decode(fromB64u(payload))) : null;
  } catch {
    return null;
  }
}
