/* 拾词 · 数据存储层：localStorage 持久化 + JSON 备份恢复 + 数据迁移 */
window.ShiciStorage = (function () {
  'use strict';

  const CARDS_KEY = 'shici.cards.v1';
  const SETTINGS_KEY = 'shici.settings.v1';
  const SCHEMA_VERSION = 1;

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

  /** 生成备份 JSON 字符串 */
  function exportData(cards, settings) {
    return JSON.stringify({
      app: '拾词',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      settings: settings || loadSettings(),
      cards: cards || loadCards()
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

    return { ok: true, added, updated, settings, error: '' };
  }

  function clearAll() {
    try {
      localStorage.removeItem(CARDS_KEY);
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
    exportData,
    importData,
    clearAll,
    downloadJSON
  };
})();
