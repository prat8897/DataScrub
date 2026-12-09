# datascrub

Static site that scrubs personal data from text in the browser and gives the user a key to restore it. No server, no build step.

## Run locally
    python3 -m http.server 8000     # then open http://localhost:8000
(ES modules and WebCrypto need http://localhost or https, not file://.)

## Deploy
Push to GitHub, then Settings > Pages > deploy from the main branch root.

## Sell Pro
1. Create a Stripe Payment Link and paste it into `BUY_URL` in `app.js`. Until then the buy button reads "Pro: coming soon".
2. After each purchase, issue a key and email it to the buyer:
       node tools/keygen.mjs issue buyer@example.com
3. `tools/private.jwk` signs licenses. It is gitignored. Back it up somewhere safe; if you lose it you cannot issue keys that match the public key in `license.js`.

Price and free limit live in `index.html` (pricing section) and `FREE_LIMIT` in `app.js`.

## Test
    node tools/test.mjs

## Smart detection (in-browser model)
`ner.js` loads `Xenova/bert-base-NER` with transformers.js the first time a user pastes text (about 110 MB, cached by the browser after that). The runtime is self-hosted in `vendor/` so the only third-party script on the page is Cloudflare Web Analytics (cookie-free visit counts, in `index.html`; remove it to run with no analytics); only the model weights come from Hugging Face. To change the model, edit `MODEL` in `ner.js`. If loading fails, basic detection (patterns plus a capitalisation heuristic) keeps working.
