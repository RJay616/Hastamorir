/* 拾词 · 应用主逻辑 */
(function () {
  'use strict';

  const S = window.ShiciStorage;
  const R = window.ShiciReview;
  const U = window.ShiciUI;

  let cards = [];
  let settings = Object.assign({}, S.DEFAULT_SETTINGS);
  let queue = null;
  let session = [];
  let sessionIndex = 0;
  let currentId = null;
  let editingId = null;
  let searchPending = '';
  let filterPending = 'all';
  let searchMastered = '';
  let newRemainUsed = false;
  let view = 'pending';

  function save() { S.saveCards(cards); }

  function getCard(id) { return cards.find((c) => c.id === id); }
  function getCurrentCard() { return currentId ? getCard(currentId) : null; }

  function filteredPending() {
    let list = cards.filter((c) => c.level < 5);
    const q = searchPending.toLowerCase();
    if (q) list = list.filter((c) =>
      (c.front + ' ' + c.back + ' ' + c.context).toLowerCase().includes(q));
    if (filterPending === 'due') list = list.filter((c) => R.isDue(c));
    else if (filterPending === 'new') list = list.filter((c) => R.isNew(c));
    else if (filterPending === 'learning') list = list.filter((c) => c.level > 0 && c.level < 5);
    return list;
  }

  function filteredMastered() {
    let list = cards.filter((c) => c.level >= 5);
    const q = searchMastered.toLowerCase();
    if (q) list = list.filter((c) => (c.front + ' ' + c.back).toLowerCase().includes(q));
    return list;
  }

  function refresh() {
    queue = R.buildQueue(cards, settings);
    U.updateStats(queue, cards);
    U.renderPendingList(filteredPending());
    U.renderMasteredList(filteredMastered());
    U.clearSelection();
  }

  function startSession(mode) {
    // mode: 'recommended' | 'newRemain' | 'all'
    if (mode === 'newRemain') session = queue.newCardsRemain.slice();
    else if (mode === 'all') {
      const seen = new Set();
      session = queue.recommended.concat(queue.extraCards).filter((c) => {
        if (seen.has(c.id)) return false;
        seen.add(c.id); return true;
      });
    } else session = queue.recommended.slice();
    sessionIndex = 0;
    showNextCard();
  }

  function showNextCard() {
    if (sessionIndex >= session.length) {
      currentId = null;
      const btn = U.$('btnContinueStudy');
      if (queue.hasMoreNew && !newRemainUsed && queue.limit > 0) {
        U.showReviewEmpty('今日新词已达上限（' + queue.limit + ' 个），还有 ' + queue.newCardsRemain.length + ' 个新词。', true);
        btn.textContent = '继续学习剩余新词';
      } else if (cards.some((c) => c.level < 5 && !R.isDue(c))) {
        U.showReviewEmpty('推荐队列已学完。还有未到期的卡片可以提前复习。', true);
        btn.textContent = '继续学习（不受推荐限制）';
      } else {
        U.showReviewEmpty('所有卡片都已掌握，太棒了！可以添加新词继续积累。', false);
      }
      return;
    }
    const card = getCard(session[sessionIndex].id);
    if (!card || card.level >= 5) { sessionIndex++; showNextCard(); return; }
    currentId = card.id;
    const total = session.length;
    const info = '第 ' + (sessionIndex + 1) + '/' + total + ' 张 · 到期 ' + queue.dueCards.length + ' · 新词 ' + queue.newCardsAllowed.length;
    U.setCard(card, info, R.isNew(card));
  }

  function onFeedback(grade) {
    const card = getCurrentCard();
    if (!card || U.isFlipped() === false) return; // 必须先翻面才反馈
    const updated = R.gradeCard(card, grade);
    cards = cards.map((c) => c.id === updated.id ? updated : c);
    save();
    sessionIndex++;
    refresh();
    showNextCard();
    if (grade === 'again') U.toast('已加入短间隔队列，稍后会再次出现');
  }

  function onNav(target) {
    view = target;
    U.switchView(target);
    if (target === 'review' && (session.length === 0 || sessionIndex >= session.length)) {
      queue = R.buildQueue(cards, settings);
      newRemainUsed = false;
      startSession('recommended');
    }
  }

  function onContinue() {
    if (queue.hasMoreNew && !newRemainUsed && queue.limit > 0) {
      newRemainUsed = true;
      startSession('newRemain');
    } else {
      queue = R.buildQueue(cards, settings);
      startSession('all');
    }
  }

  function onSubmit(values) {
    const now = Date.now();
    if (editingId) {
      cards = cards.map((c) => c.id === editingId
        ? Object.assign({}, c, values, { updatedAt: now }) : c);
      U.toast('已更新');
    } else {
      cards.unshift({
        id: S.uid(),
        front: values.front,
        back: values.back,
        context: values.context,
        ease: 2.5,
        interval: 0,
        repetitions: 0,
        nextReview: now,
        level: 0,
        shortReviewAt: 0,
        shortStep: 0,
        firstStudiedAt: 0,
        lastStudiedAt: 0,
        createdAt: now,
        updatedAt: now
      });
      queue = R.buildQueue(cards, settings);
      session = session.concat([]); // 新词在学习中可被下一轮纳入
      U.toast('已收进待学习');
    }
    editingId = null;
    U.closeModal('modalEditor');
    save();
    refresh();
  }

  function onDelete(id) {
    const card = getCard(id);
    if (!card) return;
    U.confirm('删除卡片', '确定删除「' + card.front.slice(0, 30) + '」吗？此操作不可撤销。', () => {
      cards = cards.filter((c) => c.id !== id);
      save(); refresh(); U.toast('已删除');
    });
  }

  function onBatchDelete(ids) {
    if (!ids.length) return;
    U.confirm('批量删除', '确定删除选中的 ' + ids.length + ' 张卡片吗？此操作不可撤销。', () => {
      const set = new Set(ids);
      cards = cards.filter((c) => !set.has(c.id));
      save(); refresh(); U.toast('已删除 ' + ids.length + ' 张卡片');
    });
  }

  function onBatchMastered(ids) {
    if (!ids.length) return;
    U.confirm('批量标记已记住', '将选中的 ' + ids.length + ' 张卡片标记为「已记住」，不再进入复习队列。', () => {
      const now = Date.now();
      const set = new Set(ids);
      cards = cards.map((c) => set.has(c.id)
        ? Object.assign({}, c, { level: 5, repetitions: 5, interval: 365, nextReview: now + 365 * R.DAY, shortReviewAt: 0, updatedAt: now })
        : c);
      save(); refresh(); U.toast('已标记为记住');
    });
  }

  function onSettingChange(key, value) {
    settings[key] = value;
    S.saveSettings(settings);
    queue = R.buildQueue(cards, settings);
    U.updateStats(queue, cards);
    U.toast('设置已保存');
  }

  function onExport() {
    const d = new Date();
    const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const json = S.exportData(cards, settings);
    S.downloadJSON('shici-backup-' + stamp + '.json', json);
    settings.lastBackupAt = Date.now();
    S.saveSettings(settings);
    U.fillSettings(settings);
    U.toast('备份已导出，请妥善保存 JSON 文件');
  }

  function onImport(file) {
    if (file.size > 20 * 1024 * 1024) { U.toast('文件过大，请选择正确的备份文件'); return; }
    const reader = new FileReader();
    reader.onload = (e) => {
      const result = S.importData(String(e.target.result));
      if (!result.ok) { U.toast('恢复失败：' + result.error); return; }
      cards = S.loadCards();
      settings = S.loadSettings();
      queue = R.buildQueue(cards, settings);
      session = []; sessionIndex = 0; currentId = null;
      U.fillSettings(settings);
      refresh();
      U.toast('恢复成功：新增 ' + result.added + ' 张，更新 ' + result.updated + ' 张');
    };
    reader.onerror = () => U.toast('读取文件失败');
    reader.readAsText(file, 'utf-8');
  }

  function onClearAll() {
    U.confirm('清空全部数据', '这将删除本机所有卡片，且无法恢复。确定继续吗？建议先导出备份。', () => {
      if (!S.clearAll()) { U.toast('清空失败'); return; }
      cards = []; session = []; sessionIndex = 0; currentId = null;
      settings = Object.assign({}, S.DEFAULT_SETTINGS);
      S.saveSettings(settings);
      queue = R.buildQueue(cards, settings);
      refresh();
      U.toast('已清空全部数据');
    });
  }

  function init() {
    cards = S.loadCards();
    settings = S.loadSettings();
    U.setTheme(settings.theme);
    U.fillSettings(settings);

    U.init({
      onSubmit,
      onDelete,
      onEdit: (id) => { editingId = id; U.openEditor(getCard(id)); },
      onBatchDelete,
      onBatchMastered,
      onFlip: () => U.flipCard(settings.autoSpeak, settings.voiceURI),
      onFeedback,
      onContinue,
      onNav,
      onSearchPending: (q) => { searchPending = q; U.renderPendingList(filteredPending()); U.clearSelection(); },
      onFilterPending: (v) => { filterPending = v; U.renderPendingList(filteredPending()); U.clearSelection(); },
      onSearchMastered: (q) => { searchMastered = q; U.renderMasteredList(filteredMastered()); },
      onSettingsOpen: () => U.fillSettings(settings),
      onSettingChange,
      onExport,
      onImport,
      onClearAll,
      getCard,
      getCurrentCard,
      getSettings: () => settings,
      getPending: () => filteredPending()
    });

    refresh();

    // URL 快捷入口：PWA 长按图标 / 分享目标使用
    const params = new URLSearchParams(location.search);
    if (params.get('action') === 'add') U.openEditor(null);
    if (params.get('action') === 'review') onNav('review');

    // 备份提醒：超过 14 天未导出且有数据时提示
    if (settings.lastBackupAt && cards.length &&
        Date.now() - settings.lastBackupAt > 14 * R.DAY) {
      setTimeout(() => U.toast('已经很久没备份了，建议在设置中导出 JSON'), 1200);
    }

    // 注册 Service Worker
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW 注册失败', e));
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
