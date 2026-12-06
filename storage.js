/* 拾词 · 数据存储层：localStorage 持久化 + JSON 备份恢复 + 数据迁移 */
window.ShiciStorage = (function () {
  'use strict';

  const CARDS_KEY = 'shici.cards.v1';
  const SETTINGS_KEY = 'shici.settings.v1';
  const ARTICLES_KEY = 'shici.articles.v1';
  const LEXICON_KEY = 'shici.lexicon.v1';   // 释义池：只供文章点词查释义，不进复习
  const FOLDERS_KEY = 'shici.folders.v1';   // v2.6：文章分类文件夹
  const SCHEMA_VERSION = 4;

  const DEFAULT_SETTINGS = {
    dailyLimit: 0,        // 0 表示不限制（库里所有新词）
    autoSpeak: false,
    speechLang: 'zh-CN',  // 朗读语言，默认中文；记西语可改为 es-ES / es-MX
    voiceURI: '',
    lastBackupAt: null,
    theme: 'light'
  };

  function storageAvailable() {
    try {
      const k = '__shici_test__';
      localStorage.setItem(k, '1');
      localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  }

  function uid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /** 把任意来源的卡片规范成当前结构，兼容旧版本备份 */
  function normalizeCard(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const now = Date.now();
    const card = {
      id: String(raw.id || uid()),
      front: String(raw.front || raw.word || raw.question || '').trim(),
      back: String(raw.back || raw.meaning || raw.answer || '').trim(),
      extra: String(raw.extra || raw.verb || raw.form || '').trim(),
      context: String(raw.context || '').trim(),
      ease: Number(raw.ease) > 0 ? Number(raw.ease) : 2.5,
      interval: Number(raw.interval) >= 0 ? Number(raw.interval) : 0,
      repetitions: Number(raw.repetitions) >= 0 ? Number(raw.repetitions) : 0,
      nextReview: Number(raw.nextReview) > 0 ? Number(raw.nextReview) : now,
      level: Number.isInteger(raw.level) ? Math.min(5, Math.max(0, raw.level)) : 0,
      shortReviewAt: Number(raw.shortReviewAt) > 0 ? Number(raw.shortReviewAt) : 0,
      shortStep: Number.isInteger(raw.shortStep) ? raw.shortStep : 0,
      createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now,
      updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : now,
      lastStudiedAt: Number(raw.lastStudiedAt) > 0 ? Number(raw.lastStudiedAt) : 0,
      firstStudiedAt: Number(raw.firstStudiedAt) > 0 ? Number(raw.firstStudiedAt) : 0
    };
    // 旧数据迁移：已标记 mastered 或旧版 repetitions 很高 → Lv5
    if (raw.mastered === true && card.level < 5) card.level = 5;
    if (!raw.level && card.repetitions >= 5 && card.interval >= 21 && card.level < 5) card.level = 5;
    return card.front ? card : null;
  }

  function loadCards() {
    if (!storageAvailable()) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(CARDS_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.map(normalizeCard).filter(Boolean);
    } catch (e) {
      console.warn('[拾词] 读取卡片失败', e);
      return [];
    }
  }

  function saveCards(cards) {
    if (!storageAvailable()) return false;
    try {
      localStorage.setItem(CARDS_KEY, JSON.stringify(cards));
      return true;
    } catch (e) {
      console.error('[拾词] 保存失败（可能空间不足）', e);
      return false;
    }
  }

  function loadSettings() {
    if (!storageAvailable()) return Object.assign({}, DEFAULT_SETTINGS);
    try {
      const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return Object.assign({}, DEFAULT_SETTINGS, raw || {});
    } catch (e) {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  function saveSettings(settings) {
    if (!storageAvailable()) return false;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------- 文章精读 ---------- */
  /** 规范文章结构：sentences 只存原文分句（供点词/划选），译文整段存 translationText；annotations 为词->释义映射 */
  function normalizeArticle(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const now = Date.now();
    let sentences = [];
    if (Array.isArray(raw.sentences)) {
      sentences = raw.sentences.map((s) => ({
        id: String(s.id || uid()),
        original: String(s.original || '').trim()
      })).filter((s) => s.original);
    }
    // v3.1 修复：内置文章只有 originalText、没有 sentences（详情页按 sentences 渲染原文），
    // 导致只剩标题、原文空白。这里从 originalText 兜底重建句子，
    // 同时修复已存进 localStorage、sentences 为空的老数据。
    if (!sentences.length) {
      const src = String(raw.originalText || raw.original || '');
      if (src.trim()) sentences = splitSentences(src).map((o) => ({ id: uid(), original: o }));
    }
    // v2.0：译文改为整段字段；旧备份里逐句 translation 迁移过来，避免丢失
    let translationText = String(raw.translationText || '').trim();
    if (!translationText && Array.isArray(raw.sentences)) {
      const old = raw.sentences.map((s) => String(s.translation || '').trim()).filter(Boolean).join('\n');
      if (old) translationText = old;
    }
    const annotations = {};
    if (raw.annotations && typeof raw.annotations === 'object' && !Array.isArray(raw.annotations)) {
      Object.keys(raw.annotations).forEach((k) => {
        const a = raw.annotations[k];
        if (!a) return;
        const meaning = typeof a === 'string' ? a : String(a.meaning || '');
        if (meaning.trim()) annotations[k] = { meaning: meaning.trim(), createdAt: Number(a.createdAt) > 0 ? Number(a.createdAt) : now };
      });
    }
    const title = String(raw.title || '').trim() || '未命名文章';
    return {
      id: String(raw.id || uid()),
      title,
      // v2.6：分类文件夹名（'' = 未分类），learned = 是否已学标记
      folder: String(raw.folder || '').trim(),
      learned: !!raw.learned,
      originalText: String(raw.originalText || ''),
      translationText,
      note: String(raw.note || '').trim(),
      grammar: String(raw.grammar || '').trim(),
      sentences,
      annotations,
      createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now,
      updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : now
    };
  }

  /** 西语/中文按句切分：保留句末标点，空行忽略 */
  function splitSentences(text) {
    const src = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!src) return [];
    const lines = src.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const out = [];
    lines.forEach((line) => {
      const parts = line.match(/[^.!?。！？]+[.!?。！？”"』）)]*|[^.!?。！？]+$/g);
      if (parts && parts.length) parts.forEach((p) => { if (p.trim()) out.push(p.trim()); });
      else out.push(line);
    });
    return out;
  }

  function loadArticles() {
    if (!storageAvailable()) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(ARTICLES_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.map(normalizeArticle).filter(Boolean);
    } catch (e) {
      console.warn('[拾词] 读取文章失败', e);
      return [];
    }
  }

  function saveArticles(articles) {
    if (!storageAvailable()) return false;
    try {
      localStorage.setItem(ARTICLES_KEY, JSON.stringify(articles));
      return true;
    } catch (e) {
      console.error('[拾词] 保存文章失败', e);
      return false;
    }
  }

  /* ---------- v2.6：文章分类文件夹 ---------- */
  function normalizeFolder(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    if (!name) return null;
    return {
      id: String(raw.id || uid()),
      name,
      createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : Date.now()
    };
  }

  function loadFolders() {
    if (!storageAvailable()) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(FOLDERS_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      const seen = new Set();
      return raw.map(normalizeFolder).filter((f) => {
        if (!f || seen.has(f.name)) return false;
        seen.add(f.name);
        return true;
      });
    } catch (e) {
      console.warn('[拾词] 读取文件夹失败', e);
      return [];
    }
  }

  function saveFolders(folders) {
    if (!storageAvailable()) return false;
    try {
      localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders || []));
      return true;
    } catch (e) {
      console.error('[拾词] 保存文件夹失败', e);
      return false;
    }
  }

  /** 词规范化：去首尾标点、小写、去变音符号，用作注释 key（这样 aproveché 与 aprovechar 不同，但大小写一致） */
  function wordKey(word) {
    return String(word || '').trim()
      .replace(/^[¿¡"'“‘(\[<]+|[.,;:!?¿¡"'”’)\]}>]+$/g, '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /* ---------- 释义池（v1.7）---------- */
  /** 词条结构：front/back 必填；extra 可写动词变位等多个词形；known=已认识（文章不再高亮提示） */
  function normalizeLexiconEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const front = String(raw.front || raw.word || '').trim();
    const back = String(raw.back || raw.meaning || '').trim();
    if (!front || !back) return null;
    const now = Date.now();
    return {
      id: String(raw.id || uid()),
      front,
      back,
      extra: String(raw.extra || '').trim(),
      // v3.1：同一词形的其他含义。back 保留第一次导入的主释义，其余放这里
      meanings: Array.isArray(raw.meanings)
        ? raw.meanings.map((m) => String(m || '').trim()).filter((m) => m && m !== back)
        : [],
      known: raw.known === true,
      source: String(raw.source || 'smart'),
      createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now,
      updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : now
    };
  }

  /**
   * v3.1：同词形不同含义合并。主释义留在 back，新含义追加到 meanings。
   * 用 phraseKey 之外的精确文本比较，完全相同的含义不重复追加。
   * @returns {boolean} 是否确实新增了一条含义
   */
  function mergeLexiconMeaning(entry, back) {
    if (!entry || typeof entry !== 'object') return false;
    const text = String(back || '').trim();
    if (!text) return false;
    const pool = [entry.back].concat(Array.isArray(entry.meanings) ? entry.meanings : []);
    if (pool.some((m) => String(m || '').trim() === text)) return false;
    if (!Array.isArray(entry.meanings)) entry.meanings = [];
    entry.meanings.push(text);
    entry.updatedAt = Date.now();
    return true;
  }

  function loadLexicon() {
    if (!storageAvailable()) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(LEXICON_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.map(normalizeLexiconEntry).filter(Boolean);
    } catch (e) {
      console.warn('[拾词] 读取释义池失败', e);
      return [];
    }
  }

  function saveLexicon(entries) {
    if (!storageAvailable()) return false;
    try {
      localStorage.setItem(LEXICON_KEY, JSON.stringify(entries));
      return true;
    } catch (e) {
      console.error('[拾词] 保存释义池失败', e);
      return false;
    }
  }

  /** 短语级规范化：去变音、小写、折叠空白，用于整句/短语匹配 */
  function phraseKey(text) {
    return wordKey(String(text || '').replace(/\s+/g, ' ').trim());
  }

  /** 从「词形补充」里抽出拉丁字母词形（hablar / hablé / hablando 等），供变位匹配 */
  function extraForms(extra) {
    const out = [];
    const tokens = String(extra || '').match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’\-]*/g) || [];
    tokens.forEach((t) => {
      const k = phraseKey(t);
      if (k && k.length >= 2 && out.indexOf(k) < 0) out.push(k);
    });
    return out;
  }

  /**
   * 文章点词查释义：先查词库卡片（front 精确 → extra 变位），再查释义池。
   * @returns {{source:'card'|'lexicon', front:string, back:string, extra:string, known:boolean, viaForm:boolean}|null}
   */
  function lookupMeaning(text, cards, lexicon) {
    const key = phraseKey(text);
    if (!key) return null;
    const mk = (source, item, viaForm) => ({
      source, front: item.front, back: item.back, extra: item.extra || '',
      meanings: source === 'lexicon' && Array.isArray(item.meanings) ? item.meanings.slice() : [],
      known: source === 'lexicon' ? !!item.known : false,
      viaForm: !!viaForm
    });
    const list1 = Array.isArray(cards) ? cards : [];
    const list2 = Array.isArray(lexicon) ? lexicon : [];
    // 1) 词库 front 精确匹配
    for (const c of list1) if (phraseKey(c.front) === key) return mk('card', c, false);
    // 2) 词库 extra 词形/变位匹配
    for (const c of list1) if (c.extra && extraForms(c.extra).indexOf(key) >= 0) return mk('card', c, true);
    // 3) 释义池 front 精确匹配
    for (const e of list2) if (phraseKey(e.front) === key) return mk('lexicon', e, false);
    // 4) 释义池 extra 词形匹配
    for (const e of list2) if (e.extra && extraForms(e.extra).indexOf(key) >= 0) return mk('lexicon', e, true);
    return null;
  }

  /** 生成备份 JSON 字符串 */
  function exportData(cards, settings, articles, lexicon, folders) {
    return JSON.stringify({
      app: '拾词',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      settings: settings || loadSettings(),
      cards: cards || loadCards(),
      articles: articles || loadArticles(),
      lexicon: lexicon || loadLexicon(),
      folders: folders || loadFolders()
    }, null, 2);
  }

  /**
   * 从 JSON 恢复数据。按 id 合并：备份中的卡片覆盖同 id 的本地卡片。
   * @returns {{ok:boolean, added:number, updated:number, settings:object|null, error:string}}
   */
  function importData(jsonText) {
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (e) {
      return { ok: false, added: 0, updated: 0, settings: null, error: 'JSON 文件格式不正确' };
    }

    const incomingRaw = Array.isArray(parsed) ? parsed : (parsed && parsed.cards);
    if (!Array.isArray(incomingRaw)) {
      return { ok: false, added: 0, updated: 0, settings: null, error: '文件中没有找到卡片数据' };
    }

    const incoming = incomingRaw.map(normalizeCard).filter(Boolean);
    if (!incoming.length) {
      return { ok: false, added: 0, updated: 0, settings: null, error: '文件中没有有效卡片' };
    }

    const existing = loadCards();
    const map = new Map(existing.map((c) => [c.id, c]));
    let added = 0, updated = 0;
    incoming.forEach((card) => {
      if (map.has(card.id)) updated++; else added++;
      map.set(card.id, card);
    });

    if (!saveCards(Array.from(map.values()))) {
      return { ok: false, added: 0, updated: 0, settings: null, error: '写入本地存储失败' };
    }

    let settings = null;
    if (parsed.settings && typeof parsed.settings === 'object') {
      settings = Object.assign({}, loadSettings(), parsed.settings);
      saveSettings(settings);
    }

    // 文章数据：兼容新备份；旧备份没有 articles 字段时保留本机现有文章不动
    let articlesAdded = 0, articlesUpdated = 0;
    if (Array.isArray(parsed.articles)) {
      const aMap = new Map(loadArticles().map((a) => [a.id, a]));
      parsed.articles.map(normalizeArticle).filter(Boolean).forEach((a) => {
        if (aMap.has(a.id)) articlesUpdated++; else articlesAdded++;
        aMap.set(a.id, a);
      });
      saveArticles(Array.from(aMap.values()));
    }

    // v2.6：文件夹分类。旧备份无 folders 字段时保留本机；同时把文章里用到的分类名补进来，避免分类丢失
    if (Array.isArray(parsed.folders) || Array.isArray(parsed.articles)) {
      const fMap = new Map(loadFolders().map((f) => [f.name, f]));
      if (Array.isArray(parsed.folders)) {
        parsed.folders.map(normalizeFolder).filter(Boolean).forEach((f) => {
          if (!fMap.has(f.name)) fMap.set(f.name, f);
        });
      }
      if (Array.isArray(parsed.articles)) {
        parsed.articles.forEach((a) => {
          const name = String((a && a.folder) || '').trim();
          if (name && !fMap.has(name)) fMap.set(name, { id: uid(), name, createdAt: Date.now() });
        });
      }
      saveFolders(Array.from(fMap.values()));
    }

    // 释义池：兼容旧备份（无 lexicon 字段时保留本机现有释义池）
    let lexiconAdded = 0, lexiconUpdated = 0;
    if (Array.isArray(parsed.lexicon)) {
      const lMap = new Map(loadLexicon().map((e) => [e.id, e]));
      parsed.lexicon.map(normalizeLexiconEntry).filter(Boolean).forEach((e) => {
        if (lMap.has(e.id)) lexiconUpdated++; else lexiconAdded++;
        lMap.set(e.id, e);
      });
      saveLexicon(Array.from(lMap.values()));
    }

    return { ok: true, added, updated, articlesAdded, articlesUpdated, lexiconAdded, lexiconUpdated, settings, error: '' };
  }

  function clearAll() {
    try {
      localStorage.removeItem(CARDS_KEY);
      localStorage.removeItem(ARTICLES_KEY);
      localStorage.removeItem(LEXICON_KEY);
      localStorage.removeItem(FOLDERS_KEY);
      return true;
    } catch (e) {
      return false;
    }
  }

  function downloadJSON(filename, content) {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return {
    SCHEMA_VERSION,
    DEFAULT_SETTINGS,
    uid,
    storageAvailable,
    loadCards,
    saveCards,
    loadSettings,
    saveSettings,
    loadArticles,
    saveArticles,
    normalizeArticle,
    loadFolders,
    saveFolders,
    normalizeFolder,
    loadLexicon,
    saveLexicon,
    normalizeLexiconEntry,
    mergeLexiconMeaning,
    lookupMeaning,
    phraseKey,
    splitSentences,
    wordKey,
    exportData,
    importData,
    clearAll,
    downloadJSON
  };
})();
