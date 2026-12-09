// Smart name detection: a small named-entity model that runs in the browser (transformers.js + ONNX/wasm).
// The model is downloaded once from Hugging Face and cached by the browser. Your text is never sent anywhere.

export const MODEL = "Xenova/bert-base-NER"; // ~110 MB quantized, English; finds people, organisations, places
const TYPES = { PER: "NAME", ORG: "ORG", LOC: "PLACE" }; // MISC is ignored
const MIN_SCORE = 0.5;

// Keep chunks well under the model's 512-token limit; the library silently truncates beyond that.
export function chunkText(text, max = 800) {
  const out = [];
  let at = 0;
  while (at < text.length) {
    let end = Math.min(at + max, text.length);
    if (end < text.length) {
      // Prefer a paragraph break, then a sentence end, then any space, so names are rarely split across chunks.
      for (const sep of ["\n", ". ", " "]) {
        const cut = text.lastIndexOf(sep, end);
        if (cut > at + max / 2) { end = cut + 1; break; }
      }
    }
    out.push({ at, str: text.slice(at, end) });
    at = end;
  }
  return out;
}

const isWordChar = (ch) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

// The library returns each entity's text but not its position, so find it in the chunk,
// ignoring case and whitespace differences, as a whole word, searching forward from `from`.
export function align(chunk, word, from = 0) {
  const w = word.replace(/\s+/g, "").toLowerCase();
  if (!w) return null;
  for (let i = from; i < chunk.length; i++) {
    if (isWordChar(chunk[i - 1])) continue;
    let j = 0, k = i;
    while (k < chunk.length && j < w.length) {
      if (/\s/.test(chunk[k])) {
        if (j === 0) break;
        k++;
        continue;
      }
      const lc = chunk[k].toLowerCase();
      if (!w.startsWith(lc, j)) break;
      j += lc.length;
      k++;
    }
    if (j === w.length && !isWordChar(chunk[k])) return [i, k];
  }
  return null;
}

export function toSpans(chunk, groups, base = 0) {
  const spans = [];
  let from = 0;
  for (const g of groups) {
    const type = TYPES[g.entity_group];
    if (!type || g.score < MIN_SCORE) continue;
    const hit = align(chunk, g.word, from);
    if (hit) {
      spans.push({ s: base + hit[0], e: base + hit[1], type });
      from = hit[1];
    }
  }
  return spans;
}

// classify(chunk) -> [{ entity_group, word, score }]. Returns null if `stale()` says a newer run replaced this one.
export async function findEntities(text, classify, { cache = new Map(), stale = () => false, onProgress } = {}) {
  const chunks = chunkText(text);
  const spans = [];
  for (let i = 0; i < chunks.length; i++) {
    const { at, str } = chunks[i];
    let groups = cache.get(str);
    if (!groups) {
      groups = await classify(str);
      if (cache.size > 500) cache.clear();
      cache.set(str, groups);
      await new Promise((r) => setTimeout(r)); // let the page repaint between chunks
    }
    if (stale()) return null;
    spans.push(...toSpans(str, groups, at));
    onProgress?.(i + 1, chunks.length);
  }
  return spans;
}

let loading;
// Loads the model once. Everything except the model weights is served from ./vendor/.
export function loadNer(onProgress, { model = MODEL, localPath } = {}) {
  loading ||= (async () => {
    const { pipeline, env } = await import("./vendor/transformers.min.js");
    const base = new URL("./vendor/", import.meta.url).href;
    env.backends.onnx.wasm.wasmPaths = { mjs: base + "ort-wasm-simd-threaded.mjs", wasm: base + "ort-wasm-simd-threaded.wasm" };
    if (localPath) Object.assign(env, { allowLocalModels: true, allowRemoteModels: false, localModelPath: localPath });
    const pipe = await pipeline("token-classification", model, {
      device: "wasm",
      dtype: "q8",
      progress_callback: (p) => p.status === "progress" && /\.onnx$/.test(p.file || "") && onProgress?.(p.progress),
    });
    return (str) => pipe(str, { aggregation_strategy: "simple" });
  })();
  loading.catch(() => (loading = null)); // allow a retry after a failure
  return loading;
}
