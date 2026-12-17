/**
 * AST-based UI string extraction (TypeScript compiler API).
 *
 * Usage:
 *   node scripts/extract-strings-ast.mjs <upstream-ui-src> <output.json>
 *
 * Extracts user-visible English strings from .tsx/.ts sources:
 *  - JSXText children
 *  - JSX string attributes (placeholder/title/aria-label/alt/label/...)
 *  - String literals / template literals inside JSX expressions
 *  - String values of common copy-bearing object properties (label/title/description/...)
 *  - toast/notify/alert style call arguments
 * Template literals with `${...}` become `{{expr}}` placeholders so the runtime
 * matcher can translate interpolated text (e.g. "{{count}} issues").
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
const UPSTREAM_DEFAULT = resolve(__dirname, "..", "..", "paperclip_repo", "ui", "src");
const OUT_DEFAULT = resolve(__dirname, "..", "dictionary", "extracted-strings-ast.json");

const upstreamDir = process.argv[2] ? resolve(process.argv[2]) : UPSTREAM_DEFAULT;
const outFile = process.argv[3] ? resolve(process.argv[3]) : OUT_DEFAULT;

const SKIP_DIR = /^(node_modules|dist|__tests__|fixtures|storybook|__mocks__)$/;
const SKIP_FILE = /(\.(test|spec|stories|fixtures)\.[jt]sx?$)|(\.test-d\.[jt]s$)/;

const ATTRS = new Set(["placeholder", "title", "aria-label", "aria-description", "alt", "label"]);
const PROP_KEYS = new Set([
  "label", "title", "description", "subtitle", "text", "placeholder", "hint", "helpText",
  "tooltip", "message", "heading", "emptyText", "emptyMessage", "confirmLabel",
  "cancelLabel", "actionLabel", "ariaLabel", "errorMessage", "successMessage",
  "displayName", "caption", "summary", "descriptionText", "helperText", "ctaLabel",
]);
const CALL_NAMES = /^(toast|showToast|notify|addToast|pushToast|alert|setError|setStatus|setMessage|setNotice)$/;

function isAsciiText(s) {
  return /[A-Za-z]/.test(s);
}

function isLikelyCode(s) {
  if (/^[\s,.;:=)}\](\[{]/.test(s)) return true;
  if (/[{};]/.test(s)) return true;
  if (/=>|&&|\|\|/.test(s)) return true;
  if (/^[a-z]+-[a-z0-9-]+$/.test(s)) return true;
  if (/^[a-z0-9_]+([._/-][a-z0-9_]+)+$/i.test(s)) return true;
  if (/^[A-Z_]+$/.test(s) && s.length <= 6) return true;
  if (/^(https?:|mailto:|tel:|\/|#|\.)/.test(s)) return true;
  if (/^\$?\{?[A-Z_]+\}?$/.test(s)) return true;
  if (/\b(font|color|background|border|margin|padding|display|width|height|position|flex|grid|gap|z-|opacity|overflow|transform|transition|animation|shadow|rounded|text-|bg-|px-|py-|m-|p-|w-|h-|max-w|min-w|items-|justify-|self-|place-|content-|leading-|tracking|whitespace-|break-|truncate|line-clamp|aspect-|object-|select-none|pointer-events|cursor-|border-|ring-|divide-|space-x|space-y)-/.test(s)) return true;
  if (/^\d/.test(s) && !/[A-Za-z]{3,}/.test(s)) return true;
  if (/^[a-z]{1,3}$/.test(s)) return true;
  if (/^[A-Z][a-z]+[A-Z]/.test(s)) return true; // PascalCase identifier-ish
  if (/^[a-z]+[A-Z][a-zA-Z]*$/.test(s)) return true; // camelCase
  if (/\.(tsx?|jsx?|json|css|svg|png|jpe?g|md)$/i.test(s)) return true;
  return false;
}

function normalize(s) {
  return s.replace(/\s+/g, " ").trim();
}

function addString(set, raw) {
  if (raw == null) return;
  const v = normalize(raw);
  if (v.length < 2 || v.length > 300) return;
  if (!isAsciiText(v)) return;
  if (/\{\{/.test(v) && !/^\{\{[^}]+\}\}/.test(v)) return;
  if (isLikelyCode(v)) return;
  set.add(v);
}

function extractTemplate(node, set) {
  // node: NoSubstitutionTemplateLiteral | TemplateExpression
  if (ts.isNoSubstitutionTemplateLiteral(node)) {
    addString(set, node.text);
    return;
  }
  if (ts.isTemplateExpression(node)) {
    let out = node.head.text;
    for (const span of node.templateSpans) {
      out += "{{x}}" + span.literal.text;
    }
    addString(set, out);
  }
}

function visit(node, set) {
  if (ts.isJsxText(node)) {
    addString(set, node.text);
  } else if (ts.isJsxAttribute(node) && node.initializer) {
    const name = node.name.getText();
    if (ATTRS.has(name)) {
      const init = node.initializer;
      if (ts.isStringLiteral(init)) addString(set, init.text);
      else if (ts.isJsxExpression(init) && init.expression) {
        const e = init.expression;
        if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e)) {
          extractTemplate(e, set);
        }
      }
    }
  } else if (ts.isJsxExpression(node) && node.expression) {
    const e = node.expression;
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e)) {
      extractTemplate(e, set);
    } else {
      // ternary branches inside JSX expressions
      const stack = [e];
      let guard = 0;
      while (stack.length && guard++ < 200) {
        const cur = stack.pop();
        if (!cur) continue;
        if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur) || ts.isTemplateExpression(cur)) {
          extractTemplate(cur, set);
        } else if (ts.isConditionalExpression(cur)) {
          stack.push(cur.whenTrue, cur.whenFalse);
        } else if (ts.isParenthesizedExpression(cur)) {
          stack.push(cur.expression);
        } else if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
          stack.push(cur.right);
        }
      }
    }
  } else if (ts.isPropertyAssignment(node)) {
    const key = node.name.getText().replace(/^["']|["']$/g, "");
    if (PROP_KEYS.has(key)) {
      const init = node.initializer;
      if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init) || ts.isTemplateExpression(init)) {
        extractTemplate(init, set);
      }
    }
  } else if (ts.isCallExpression(node)) {
    const callee = node.expression;
    const name = ts.isIdentifier(callee)
      ? callee.text
      : ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : "";
    if (CALL_NAMES.test(name) && node.arguments.length > 0) {
      const first = node.arguments[0];
      if (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first) || ts.isTemplateExpression(first)) {
        extractTemplate(first, set);
      }
    }
  } else if (ts.isBinaryExpression(node)) {
    // e.g. label: cond ? ... handled; also string concatenation "a" + "b" -> skip fragments
  }
  ts.forEachChild(node, (child) => visit(child, set));
}

function collectFiles(dir, acc) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIR.test(entry.name)) continue;
      collectFiles(full, acc);
    } else if (entry.isFile()) {
      const ext = extname(entry.name);
      if (ext !== ".tsx" && ext !== ".ts") continue;
      if (SKIP_FILE.test(entry.name)) continue;
      acc.push(full);
    }
  }
  return acc;
}

const files = collectFiles(upstreamDir, []);
const strings = new Set();
for (const file of files) {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  visit(sf, strings);
}

// Also harvest runtime-rendered strings from the built UI bundle? Done separately.
const sorted = [...strings].sort((a, b) => a.length - b.length);
writeFileSync(outFile, JSON.stringify(sorted, null, 0) + "\n");
console.log("files scanned:", files.length);
console.log("unique strings:", sorted.length);
console.log("output:", outFile);
