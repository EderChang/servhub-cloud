import { useEffect } from 'react';
import { useI18n } from './index';

/**
 * 运行时界面翻译层：当切换为 English 时，按需加载全站词典，把页面上
 * 未逐文件接入 t() 的业务模块文案（文本节点、占位符、title、aria-label）
 * 自动翻译为英文；切回简体中文时完整还原。
 * 仅处理界面文案，跳过脚本、样式、可编辑区域与代码块。
 */
interface PatternRule {
  regex: RegExp;
  template: string;
  placeholderCount: number;
}

interface RuntimeDictionary {
  exact: Record<string, string>;
  byFirstChar: Map<string, PatternRule[]>;
  wildcard: PatternRule[];
}

const ZH_RE = /[\u4e00-\u9fff]/;
const TRANSLATE_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE', 'KBD', 'SAMP', 'CANVAS']);

let dictionaryPromise: Promise<RuntimeDictionary> | null = null;
let dictionary: RuntimeDictionary | null = null;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePattern(source: string, target: string): PatternRule | null {
  const parts: string[] = [];
  let lastIndex = 0;
  let placeholderCount = 0;
  const re = /\{(\d+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    parts.push(source.slice(lastIndex, match.index));
    lastIndex = match.index + match[0].length;
    placeholderCount = Math.max(placeholderCount, Number(match[1]) + 1);
  }
  parts.push(source.slice(lastIndex));
  if (!placeholderCount) return null;
  const body = parts.map(escapeRegex).join('(.+?)');
  try {
    return { regex: new RegExp(`^${body}$`), template: target, placeholderCount };
  } catch {
    return null;
  }
}

function loadDictionary(): Promise<RuntimeDictionary> {
  if (!dictionaryPromise) {
    const base = import.meta.env.BASE_URL || '/';
    const url = `${base.replace(/\/?$/, '/')}i18n/en-runtime.json`;
    dictionaryPromise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load i18n dictionary: ${res.status}`);
        return res.json();
      })
      .then((data: { exact?: Record<string, string>; patterns?: Array<{ s: string; t: string }> }) => {
        const byFirstChar = new Map<string, PatternRule[]>();
        const wildcard: PatternRule[] = [];
        for (const item of data.patterns || []) {
          const rule = compilePattern(item.s, item.t);
          if (!rule) continue;
          const first = item.s[0];
          if (!first || first === '{') {
            wildcard.push(rule);
          } else {
            const list = byFirstChar.get(first) || [];
            list.push(rule);
            byFirstChar.set(first, list);
          }
        }
        // 更长的匹配规则优先，避免短规则抢先匹配
        byFirstChar.forEach((list) => list.sort((a, b) => b.regex.source.length - a.regex.source.length));
        wildcard.sort((a, b) => b.regex.source.length - a.regex.source.length);
        const dict: RuntimeDictionary = {
          exact: data.exact || {},
          byFirstChar,
          wildcard,
        };
        dictionary = dict;
        return dict;
      })
      .catch((error) => {
        dictionaryPromise = null;
        throw error;
      });
  }
  return dictionaryPromise;
}

function lookupByText(norm: string): string | null {
  if (!dictionary) return null;
  const exact = dictionary.exact[norm];
  if (exact) return exact;
  const candidates = [
    ...(dictionary.byFirstChar.get(norm[0]) || []),
    ...dictionary.wildcard,
  ];
  for (const rule of candidates) {
    const m = rule.regex.exec(norm);
    if (!m) continue;
    let out = rule.template;
    for (let i = 1; i < m.length; i += 1) {
      out = out.replace(new RegExp(`\\{${i - 1}\\}`, 'g'), m[i].trim());
    }
    return out;
  }
  return null;
}

function lookupTranslation(raw: string): string | null {
  if (!dictionary) return null;
  const norm = raw.replace(/\s+/g, ' ').trim();
  if (!norm || !ZH_RE.test(norm)) return null;
  const direct = lookupByText(norm);
  if (direct) return direct;
  // Ant Design 会在两个汉字按钮文字之间自动插入空格（如「关 闭」），
  // 去掉汉字之间的空格后再查一次词典。
  if (/[\u4e00-\u9fff]\s+[\u4e00-\u9fff]/.test(norm)) {
    const compact = norm.replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '$1');
    const mapped = lookupByText(compact);
    if (mapped) return mapped;
  }
  return null;
}

function shouldSkipElement(element: Element | null): boolean {
  let el: Element | null = element;
  while (el) {
    if (SKIP_TAGS.has(el.tagName)) return true;
    if ((el as HTMLElement).isContentEditable) return true;
    el = el.parentElement;
  }
  return false;
}

interface TextState {
  source: string;
  translated: string;
}

interface AttrState {
  source: string;
  translated: string;
}

const textStates = new Map<Text, TextState>();
const attrStates = new Map<Element, Partial<Record<(typeof TRANSLATE_ATTRS)[number], AttrState>>>();
let observer: MutationObserver | null = null;

function translateTextNode(node: Text) {
  if (!node.isConnected) return;
  const parent = node.parentElement;
  if (parent && shouldSkipElement(parent)) return;
  const current = node.nodeValue ?? '';
  const previous = textStates.get(node);
  if (previous && current === previous.translated) return;
  if (!ZH_RE.test(current)) {
    if (previous) textStates.delete(node);
    return;
  }
  const leading = current.match(/^\s*/)?.[0] ?? '';
  const trailing = current.match(/\s*$/)?.[0] ?? '';
  const core = current.trim();
  const translated = lookupTranslation(core);
  if (!translated || translated === core) return;
  const next = `${leading}${translated}${trailing}`;
  if (next === current) return;
  textStates.set(node, { source: current, translated: next });
  node.nodeValue = next;
}

function translateElementAttrs(el: Element) {
  if (shouldSkipElement(el)) return;
  let store = attrStates.get(el);
  for (const attr of TRANSLATE_ATTRS) {
    if (!el.hasAttribute(attr)) continue;
    const current = el.getAttribute(attr) ?? '';
    const previous = store?.[attr];
    if (previous && current === previous.translated) continue;
    if (!ZH_RE.test(current)) {
      if (store?.[attr]) delete store[attr];
      continue;
    }
    const translated = lookupTranslation(current);
    if (!translated || translated === current) continue;
    if (!store) {
      store = {};
      attrStates.set(el, store);
    }
    store[attr] = { source: current, translated };
    el.setAttribute(attr, translated);
  }
}

function walkAndTranslate(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE) {
    translateElementAttrs(root as Element);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE && shouldSkipElement(node as Element)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) translateTextNode(node as Text);
    else if (node.nodeType === Node.ELEMENT_NODE) translateElementAttrs(node as Element);
    node = walker.nextNode();
  }
}

function startObserver() {
  if (observer || !document.body) return;
  observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        mutation.addedNodes.forEach((node) => walkAndTranslate(node));
      } else if (mutation.type === 'characterData') {
        translateTextNode(mutation.target as Text);
      } else if (mutation.type === 'attributes') {
        translateElementAttrs(mutation.target as Element);
      }
    }
    // 清理已脱离文档的节点，避免长时间使用后 Map 持续增长
    if (textStates.size > 20000) {
      for (const node of textStates.keys()) {
        if (!node.isConnected) textStates.delete(node);
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TRANSLATE_ATTRS],
  });
}

function stopObserver() {
  observer?.disconnect();
  observer = null;
}

function restoreOriginals() {
  stopObserver();
  for (const [node, state] of textStates) {
    if (node.isConnected) node.nodeValue = state.source;
  }
  for (const [el, store] of attrStates) {
    if (!el.isConnected) continue;
    (Object.keys(store) as Array<(typeof TRANSLATE_ATTRS)[number]>).forEach((attr) => {
      const state = store[attr];
      if (state) el.setAttribute(attr, state.source);
    });
  }
  textStates.clear();
  attrStates.clear();
}

export default function RuntimeTranslator() {
  const { locale } = useI18n();

  useEffect(() => {
    let cancelled = false;
    if (locale !== 'en-US') {
      restoreOriginals();
      return undefined;
    }
    const apply = (dict: RuntimeDictionary) => {
      if (cancelled || locale !== 'en-US' || !dict) return;
      walkAndTranslate(document.body);
      startObserver();
    };
    if (dictionary) {
      apply(dictionary);
    } else {
      loadDictionary().then(apply).catch(() => undefined);
    }
    return () => {
      cancelled = true;
      stopObserver();
    };
  }, [locale]);

  return null;
}
