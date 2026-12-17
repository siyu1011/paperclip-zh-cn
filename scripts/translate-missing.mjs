/**
 * Translate missing UI strings into Simplified Chinese.
 *
 * Reads dictionary/extracted-strings-ast.json (or another list), filters out
 * non-UI / code-like fragments, translates the remainder in batches through
 * Google's public dict-chrome endpoint (via local proxy) and writes the result
 * to dictionary/batch-machine.json (only new keys, never overriding manual
 * translations already present in batch-*.json).
 *
 * Usage:
 *   node scripts/translate-missing.mjs [--dry]
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(import.meta.dirname, "..");
const LIST = resolve(ROOT, "dictionary/extracted-strings-ast.json");
const OUT = resolve(ROOT, "dictionary/batch-machine.json");
const CACHE = resolve(tmpdir(), "pc-translate-cache.json");
// 可选：通过环境变量 PC_TRANSLATE_PROXY 指定 HTTP 代理（例如 http://127.0.0.1:7890）
const PROXY = process.env.PC_TRANSLATE_PROXY || "";
const DRY = process.argv.includes("--dry");

const dictDir = resolve(ROOT, "dictionary");
const existingKeys = new Set();
for (const name of readdirSync(dictDir)) {
  if (!/^batch-.*\.json$/.test(name)) continue;
  const data = JSON.parse(readFileSync(resolve(dictDir, name), "utf8"));
  for (const k of Object.keys(data)) existingKeys.add(k);
}

const all = JSON.parse(readFileSync(LIST, "utf8"));

const SKIP_PREFIX = /^[\s,.;:=\)\]}(\[{#/\\*_@`~^|<>+%]/;
const KEEP_BRAND = new Set(["Paperclip", "GitHub", "Slack", "Discord", "Cursor", "Claude", "Codex", "Gemini", "OpenAI", "Anthropic", "Google", "Microsoft", "Windows", "Linux", "macOS", "API", "URL", "JSON", "CSV", "HTML", "PDF", "Markdown", "Tailscale", "Stripe", "Notion", "Linear", "Railway", "Vercel", "Docker", "MCP", "CLI", "SDK", "JWT", "OAuth", "SSO", "RBAC", "AWS", "GCP", "ID", "PR", "QA"]);
const SKIP_TERMS = new Set(["OK", "HTTP", "HTTPS", "TODO", "README", "MIT", "LICENSE", "CLI", "API", "IDs", "URLs"]);

function shouldTranslate(s) {
  if (s.length < 2 || s.length > 260) return false;
  if (!/[A-Za-z]/.test(s)) return false;
  if (/[{};`\\]/.test(s)) return false;
  if (/=>|&&|\|\||::|<\/|\/>/.test(s)) return false;
  if (SKIP_PREFIX.test(s)) return false;
  if (/^(https?:|mailto:|tel:|www\.)/i.test(s)) return false;
  if (/^--/.test(s)) return false;
  if (/^[A-Za-z0-9_-]+@[A-Za-z0-9.-]+$/.test(s)) return false;
  if (/^[a-f0-9]{8,}$/i.test(s)) return false;
  if (/^xox[a-z]-/.test(s)) return false;
  if (/\.(tsx?|jsx?|json|css|scss|svg|png|jpe?g|gif|webp|md|ya?ml|toml|lock|sh|py|go|rs)$/i.test(s)) return false;
  if (/^(bg|text|border|from|to|via|ring|stroke|fill|shadow|grid|flex|gap|p|m|w|h|px|py|mx|my|mt|mb|ml|mr|pt|pb|pl|pr|z|rounded|opacity|translate|scale|rotate|duration|ease|animate|space|divide|inset|top|left|right|bottom)-[a-z0-9-]+\/?\d*$/i.test(s)) return false;
  if (/^[A-Z][A-Z0-9_]+$/.test(s) && s.length <= 8 && !KEEP_BRAND.has(s)) return false;
  if (SKIP_TERMS.has(s)) return false;
  if (["true", "false", "null", "undefined", "NaN", "console", "async", "await", "const", "return"].includes(s)) return false;
  if (/[⌘⌥⇧⌃]/.test(s)) return false;
  if (/·$/.test(s)) return false;
  if (/^[A-Za-z] [A-Za-z]$/.test(s)) return false;
  if (/^-+$/.test(s)) return false;
  if (/[*\[\](){}]/.test(s)) return false;
  if (/^[a-z]+\(/.test(s)) return false;
  if (s.includes("=")) return false;
  if (/^[a-z]{1,3}$/.test(s)) return false;
  if (/^[a-z]+([A-Z][a-z]+)+$/.test(s)) return false; // camelCase
  if (/^[A-Z][a-z]+([A-Z][a-z0-9]+)+$/.test(s)) return false; // PascalCase
  if (/^[a-z0-9]+([._-][a-z0-9]+)+$/i.test(s) && !/ /.test(s)) return false; // dotted/snake/kebab ids
  if (/^[A-Za-z]+:$/.test(s)) return true; // "Reason:" labels
  if (/^\/[a-z]/.test(s)) return false;
  if (/^\./.test(s)) return false;
  if (/^\d+(\.\d+)?$/.test(s)) return false;
  if (/^[a-z]+$/.test(s) && s.length <= 2) return false;
  return true;
}

const candidates = all.filter((s) => !existingKeys.has(s) && shouldTranslate(s));
console.log("total extracted:", all.length, "| existing keys:", existingKeys.size);
console.log("candidates to translate:", candidates.length);

if (DRY) {
  console.log(candidates.slice(0, 200).join("\n"));
  process.exit(0);
}

const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
const todo = candidates.filter((s) => cache[s] === undefined);
console.log("cached:", Object.keys(cache).length, "| remaining:", todo.length);

const PLACEHOLDER = /\{\{x\}\}/g;
const BATCH = 24;

function translateBatch(texts) {
  const args = ["-s", "-A", "Mozilla/5.0", "--get", "https://clients5.google.com/translate_a/t",
    "--data-urlencode", "client=dict-chrome-ex", "--data-urlencode", "sl=en", "--data-urlencode", "tl=zh-CN"];
  if (PROXY) args.unshift("-x", PROXY);
  for (const t of texts) args.push("--data-urlencode", "q=" + t);
  const raw = execFileSync("curl", args, { timeout: 30000, encoding: "utf8" }).trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("bad response: " + raw.slice(0, 200));
  }
  if (!Array.isArray(parsed) || parsed.length !== texts.length) {
    throw new Error("unexpected response shape: " + raw.slice(0, 200));
  }
  return parsed.map((x) => (typeof x === "string" ? x : Array.isArray(x) ? x[0] : String(x)));
}

let done = 0;
for (let i = 0; i < todo.length; i += BATCH) {
  const batch = todo.slice(i, i + BATCH);
  let results;
  try {
    results = translateBatch(batch);
  } catch (e) {
    console.error("batch failed, retrying one-by-one:", e.message);
    results = [];
    for (const s of batch) {
      try {
        results.push(translateBatch([s])[0]);
      } catch (e2) {
        results.push(null);
      }
    }
  }
  for (let j = 0; j < batch.length; j++) {
    const src = batch[j];
    let zh = results[j];
    if (typeof zh !== "string") continue;
    zh = zh.replace(/\s+/g, " ").trim();
    if (!zh) continue;
    // placeholder count must match
    const srcPh = (src.match(PLACEHOLDER) || []).length;
    const zhPh = (zh.match(PLACEHOLDER) || []).length;
    if (srcPh !== zhPh) continue;
    cache[src] = zh;
  }
  done += batch.length;
  if (i % (BATCH * 5) === 0) {
    writeFileSync(CACHE, JSON.stringify(cache, null, 2));
    console.log(`progress ${done}/${todo.length}`);
  }
  // small delay to be polite
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
}

writeFileSync(CACHE, JSON.stringify(cache, null, 2));
const out = {};
for (const s of candidates) {
  if (cache[s] !== undefined && cache[s] !== s) out[s] = cache[s];
}
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log("translated entries written:", Object.keys(out).length, "->", OUT);
