/**
 * 全局翻译引擎 —— 汉化插件的核心。
 *
 * 机制：
 *  1. 挂载点：sidebarPanel 槽位在每个已登录页面渲染，组件挂载时调用 startEngine。
 *  2. MutationObserver 监听 document.body（childList + characterData + 目标属性），
 *     经 requestAnimationFrame 批量处理新增/变化节点。
 *  3. 文本节点：整节点归一化后查词典，命中则整体替换为中文；记录原文与译文，
 *     支持 React 重渲染把节点改回英文时自动重新翻译，关闭开关时可准确还原。
 *  4. 属性节点：placeholder / title / aria-label / alt 的取值查词典替换，
 *     支持 React 更新属性后重新翻译。
 *  5. document.title：定时（800ms）同步一次，覆盖页面标题。
 *  6. 关闭开关时：逐节点还原英文并停止观察（stopEngine(true)）。
 *  7. 跳过用户输入区域（contenteditable/textarea）与 data-zh-skip 标记的元素，
 *     词典仅做整节点精确匹配，避免误伤 Issue 正文、代码块等用户内容。
 *
 * 上游兼容：词典以"英文原文"为 key，未收录的文案自动保持英文（优雅降级）。
 */
import {
  compileDictionary,
  lookupText,
  type CompiledDict,
  type Dictionary,
} from "./matcher";
import { getEnabled, onChange as onStorageChange } from "./storage";

export interface EngineOptions {
  dictionary: Dictionary;
}

const ATTR_NAMES = ["placeholder", "title", "aria-label", "alt"] as const;
// 注意：INPUT 不在跳过列表中 —— placeholder 文案需要翻译；
// 它没有需要翻译的文本节点（value 属性不参与翻译）。
const SKIP_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "CODE", "PRE", "SVG", "MATH", "IFRAME", "CANVAS",
]);
// 文本节点额外跳过 TEXTAREA（其内容属于用户输入）；属性仍允许翻译 placeholder。
const TEXT_SKIP_TAGS = new Set([...SKIP_TAGS, "TEXTAREA"]);
const SKIP_ATTR = "data-zh-skip";
const SKIP_SELECTOR = `[${SKIP_ATTR}], [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]`;

interface TextRecord {
  orig: string;
  zh: string;
}
interface AttrRecord {
  orig: string;
  zh: string;
}

let compiled: CompiledDict | null = null;
let enabled = false;
let observer: MutationObserver | null = null;
let rafId: number | null = null;
let pendingMutations: MutationRecord[] = [];
let untranslated = new Map<string, number>(); // 未命中统计（调试）

/** 已翻译文本节点 → { 原文, 译文 }（强引用，用于还原/重译） */
let textRegistry = new Map<Text, TextRecord>();
/** 已翻译属性的元素 → { attr: { 原文, 译文 } } */
let attrRegistry = new Map<Element, Record<string, AttrRecord>>();

let titleOriginal: string | null = null;
let titleTimer: ReturnType<typeof setInterval> | null = null;
let unlistenStorage: (() => void) | null = null;
let originalHtmlLang: string | null = null;

// ---------------------------------------------------------------------------
// 判定与改写
// ---------------------------------------------------------------------------

function isSkippedElement(el: Element | null): boolean {
  if (!el) return false;
  if (el.hasAttribute(SKIP_ATTR)) return true;
  const tag = el.tagName;
  if (SKIP_TAGS.has(tag)) return true;
  if (tag === "IMG" && !el.getAttribute("alt")) return true;
  return false;
}

function isInSkippedSubtree(el: Element | null): boolean {
  if (!el) return false;
  if (isSkippedElement(el)) return true;
  return Boolean(el.closest(SKIP_SELECTOR));
}

function translateTextNode(node: Text): boolean {
  const parent = node.parentElement;
  if (parent && (TEXT_SKIP_TAGS.has(parent.tagName) || parent.closest(SKIP_SELECTOR))) {
    return false;
  }
  const raw = node.nodeValue ?? "";
  const rec = textRegistry.get(node);
  // 当前内容仍是我们的译文：无需处理
  if (rec && raw === rec.zh) return false;
  const zh = compiled ? lookupText(compiled, raw) : null;
  if (zh === null || zh === raw) {
    if (rec) textRegistry.delete(node);
    const trimmed = raw.trim();
    if (
      untranslated.size < 5000 &&
      trimmed.length > 1 &&
      !/^[\d\s.,%()\-\/]+$/.test(trimmed)
    ) {
      untranslated.set(raw, (untranslated.get(raw) ?? 0) + 1);
    }
    return false;
  }
  textRegistry.set(node, { orig: raw, zh });
  node.nodeValue = zh;
  return true;
}

function translateElementAttrs(el: Element): void {
  if (isInSkippedSubtree(el)) return;
  const existing = attrRegistry.get(el);
  const originals: Record<string, AttrRecord> = existing ? { ...existing } : {};
  let touched = false;
  for (const name of ATTR_NAMES) {
    if (!el.hasAttribute(name)) continue;
    const value = el.getAttribute(name) ?? "";
    const rec = originals[name];
    // 仍是我们的译文，跳过（避免自触发循环）
    if (rec && value === rec.zh) continue;
    const zh = compiled ? lookupAttrValue(compiled, value) : null;
    if (zh !== null && zh !== value) {
      originals[name] = { orig: value, zh };
      el.setAttribute(name, zh);
      touched = true;
    } else if (rec) {
      // React 把属性改回了英文/其它值且无法翻译，移除旧记录
      delete originals[name];
      touched = true;
    }
  }
  if (touched) {
    if (Object.keys(originals).length > 0) attrRegistry.set(el, originals);
    else attrRegistry.delete(el);
  }
}

function lookupAttrValue(compiledDict: CompiledDict, value: string): string | null {
  return lookupText(compiledDict, value);
}

function walk(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root as Text);
    return;
  }
  if (root.nodeType === Node.ELEMENT_NODE) {
    const el = root as Element;
    if (isInSkippedSubtree(el)) return;
    const tag = el.tagName;
    if (TEXT_SKIP_TAGS.has(tag)) {
      // 文本内容跳过，但 placeholder 等属性仍可翻译
      translateElementAttrs(el);
      return;
    }
    translateElementAttrs(el);
  }
  // 同时遍历元素与文本：元素节点翻译属性，文本节点翻译内容
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as Element;
          if (isSkippedElement(el) || el.closest(SKIP_SELECTOR)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
        return isSkippedElement((node as Text).parentElement)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT;
      },
    },
  );
  let n: Node | null;
  while ((n = walker.nextNode())) {
    if (n.nodeType === Node.TEXT_NODE) {
      translateTextNode(n as Text);
    } else {
      translateElementAttrs(n as Element);
    }
  }
}

// ---------------------------------------------------------------------------
// 观察器
// ---------------------------------------------------------------------------

function scheduleFlush(): void {
  if (rafId !== null) return;
  rafId = requestAnimationFrame(() => {
    rafId = null;
    const batch = pendingMutations;
    pendingMutations = [];
    flush(batch);
  });
}

function flush(mutations: MutationRecord[]): void {
  if (!enabled || !compiled) return;
  for (const m of mutations) {
    if (m.type === "childList") {
      for (const added of m.addedNodes) {
        if (added.nodeType === Node.TEXT_NODE) {
          translateTextNode(added as Text);
        } else if (added.nodeType === Node.ELEMENT_NODE) {
          walk(added);
        }
      }
      // 子节点列表变化也可能改变了父级相邻文本（React 重渲染常见）
      if (m.target && m.target.nodeType === Node.ELEMENT_NODE) {
        for (const child of m.target.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) translateTextNode(child as Text);
        }
      }
    } else if (m.type === "characterData") {
      translateTextNode(m.target as Text);
    } else if (m.type === "attributes") {
      translateElementAttrs(m.target as Element);
    }
  }
}

function syncTitle(): void {
  const t = document.title;
  if (t === titleOriginal) return;
  titleOriginal = t;
  if (!enabled || !compiled) return;
  const zh = lookupText(compiled, t);
  if (zh !== null) document.title = zh;
}

function applyHtmlLang(): void {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  if (!html) return;
  if (originalHtmlLang === null) originalHtmlLang = html.getAttribute("lang") ?? "";
  if (enabled && compiled) html.setAttribute("lang", "zh-CN");
  else if (originalHtmlLang !== null) {
    if (originalHtmlLang) html.setAttribute("lang", originalHtmlLang);
    else html.removeAttribute("lang");
  }
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

function pruneDetached(): void {
  for (const node of textRegistry.keys()) {
    if (!node.isConnected) textRegistry.delete(node);
  }
  for (const el of attrRegistry.keys()) {
    if (!el.isConnected) attrRegistry.delete(el);
  }
}

export function startEngine(options: EngineOptions): void {
  compiled = compileDictionary(options.dictionary);
  enabled = getEnabled();
  const root = document.body ?? document.documentElement;
  if (!root) return;
  applyHtmlLang();
  pruneDetached();
  // 初始全量扫描（仅在开启中文时；英文偏好刷新后应保持英文）
  if (enabled) {
    walk(root);
    syncTitle();
  }
  if (observer) observer.disconnect();
  observer = new MutationObserver((records) => {
    if (!enabled) return;
    pendingMutations.push(...records);
    scheduleFlush();
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTR_NAMES as unknown as string[],
  });
  if (titleTimer) clearInterval(titleTimer);
  titleTimer = setInterval(syncTitle, 800);
  if (unlistenStorage) unlistenStorage();
  unlistenStorage = onStorageChange((next) => setEngineEnabled(next));
}

/** 停止引擎。restore=true 时把已翻译节点还原为英文。 */
export function stopEngine(restore: boolean): void {
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  pendingMutations = [];
  if (unlistenStorage) {
    unlistenStorage();
    unlistenStorage = null;
  }
  if (titleTimer) {
    clearInterval(titleTimer);
    titleTimer = null;
  }
  if (restore && enabled) {
    restoreAll();
  }
  if (restore) {
    textRegistry.clear();
    attrRegistry.clear();
  }
  enabled = false;
  compiled = null;
  applyHtmlLang();
}

function restoreAll(): void {
  for (const [node, rec] of textRegistry) {
    if (node.nodeValue === rec.zh) node.nodeValue = rec.orig;
  }
  for (const [el, attrs] of attrRegistry) {
    for (const [name, rec] of Object.entries(attrs)) {
      if (el.getAttribute(name) === rec.zh) el.setAttribute(name, rec.orig);
    }
  }
  textRegistry.clear();
  attrRegistry.clear();
  if (titleOriginal !== null && document.title !== titleOriginal) {
    document.title = titleOriginal;
  }
}

/** 切换开关（由 storage 事件或切换按钮调用）。 */
export function setEngineEnabled(next: boolean): void {
  if (next === enabled) return;
  if (next) {
    enabled = true;
    applyHtmlLang();
    if (compiled) {
      walk(document.body ?? document.documentElement);
      syncTitle();
    }
  } else {
    restoreAll();
    enabled = false;
    applyHtmlLang();
  }
}

/** 调试：返回未命中文案统计（按出现次数降序）。 */
export function getUntranslatedStats(): Array<{ text: string; count: number }> {
  return [...untranslated.entries()]
    .map(([text, count]) => ({ text, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 200);
}
