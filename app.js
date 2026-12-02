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
  let searchText = '';
  let filterValue = 'all';
  let wordTab = 'pending';
  let newRemainUsed = false;
  let page = 'home';
  const articleHooks = { editingId: null };

  function save() { S.saveCards(cards); }
  function getCard(id) { return cards.find((c) => c.id === id); }
  function getCurrentCard() { return currentId ? getCard(currentId) : null; }

  function filteredWords() {
    const mastered = wordTab === 'mastered';
    let list = cards.filter((c) => mastered ? R.isMastered(c) : !R.isMastered(c));
    const q = searchText.toLowerCase();
    if (q) list = list.filter((c) => (c.front + ' ' + c.back + ' ' + (c.extra || '') + ' ' + c.context).toLowerCase().includes(q));
    if (!mastered && filterValue !== 'all') {
      if (filterValue === 'due') list = list.filter((c) => R.isDue(c));
      else if (filterValue === 'new') list = list.filter((c) => R.isNew(c));
      else if (filterValue === 'learning') list = list.filter((c) => c.level > 0 && !R.isMastered(c));
    }
    return list;
  }

  function renderAll() {
    queue = R.buildQueue(cards, settings);
    U.updateStats({ queue, cards });
    U.renderRecent(cards.slice().sort((a, b) => b.createdAt - a.createdAt));
    U.renderWords(filteredWords(),
      wordTab === 'mastered' ? '还没有已记住的词，坚持复习后会自动来到这里' : '这里还没有卡片，点「添加新词」开始收集吧');
    U.clearSelection();
  }

  function startSession(mode) {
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
      const doneCount = session.length;
      if (queue.hasMoreNew && !newRemainUsed && queue.limit > 0) {
        U.showReviewEmpty({
          emoji: '👍', title: '今日新词已达上限',
          desc: '已学 ' + queue.limit + ' 个新词，还有 ' + queue.newCardsRemain.length + ' 个。可以见好就收，也可以继续。',
          doneCount: doneCount, showContinue: true, continueText: '继续学习剩余 ' + queue.newCardsRemain.length + ' 个新词'
        });
      } else if (cards.some((c) => !R.isMastered(c) && !R.isDue(c))) {
        U.showReviewEmpty({
          emoji: '👏', title: '本轮复习完成',
          desc: '到期的卡片都学完了，还有未到期的可以提前复习。',
          doneCount: doneCount, showContinue: true, continueText: '继续学习（提前复习未到期）'
        });
      } else {
        U.showReviewEmpty({
          emoji: '🎉', title: '今天全部完成啦',
          desc: '到期和新增的词都学完了。可以回首页看看进度，或去词库添加新词。',
          doneCount: doneCount, showContinue: false
        });
      }
      return;
    }
    const card = getCard(session[sessionIndex].id);
    if (!card || R.isMastered(card)) { sessionIndex++; showNextCard(); return; }
    currentId = card.id;
    const info = '第 ' + (sessionIndex + 1) + '/' + session.length + ' 张 · 到期 ' + queue.dueCards.length + ' · 新词 ' + queue.newCardsAllowed.length;
    U.setCard(card, info, R.isNew(card));
  }

  // 在原词面选难度：应用评分、翻到含义面由 UI 完成；sessionIndex 先推进，点「下一张」时显示下一卡
  function onFeedback(grade) {
    const card = getCurrentCard();
    if (!card || U.isFlipped()) return;
    const updated = R.gradeCard(card, grade);
    cards = cards.map((c) => c.id === updated.id ? updated : c);
    save();
    renderAll();
    U.showNextButton(true);
    if (grade === 'again') U.toast('已加入短间隔队列，稍后会再次出现');
  }

  function onNext() {
    sessionIndex++;
    U.showNextButton(false);
    showNextCard();
  }

  function onNav(target, opts) {
    page = target;
    U.switchPage(target, opts);
    if (target === 'study') {
      // 两个入口（首页「开始学习」/ 底部「学习」）统一走这里，保证每次进入都是干净、可继续的状态
      queue = R.buildQueue(cards, settings);
      if (session.length === 0 || sessionIndex >= session.length) {
        // 没有会话或会话已结束 → 从头开始新一轮
        newRemainUsed = false;
        startSession('recommended');
      } else {
        // 会话进行中 → 以正面重新呈现当前卡片（不再沿用上次离开时的背面/残留状态）
        const card = getCard(session[sessionIndex].id);
        if (card && !R.isMastered(card)) {
          currentId = card.id;
          const info = '第 ' + (sessionIndex + 1) + '/' + session.length + ' 张 · 到期 ' + queue.dueCards.length + ' · 新词 ' + queue.newCardsAllowed.length;
          U.setCard(card, info, R.isNew(card));
        } else {
          startSession('recommended');
        }
      }
    }
    if (target === 'words') renderAll();
    if (target === 'articles') {
      if (window.ShiciArticles.hasDetail()) window.ShiciArticles.renderDetail();
      else window.ShiciArticles.renderList();
    }
  }

  /** 文章里已有注释：一键入库，不打开编辑框 */
  function onAddFromArticle(values) {
    const now = Date.now();
    cards.unshift({
      id: S.uid(), front: values.front, back: values.back, extra: values.extra || '', context: values.context || '',
      ease: 2.5, interval: 0, repetitions: 0, nextReview: now, level: 0,
      shortReviewAt: 0, shortStep: 0, firstStudiedAt: 0, lastStudiedAt: 0,
      createdAt: now, updatedAt: now
    });
    save(); renderAll();
    U.toast('已加入词库：' + values.front.slice(0, 20));
  }

  /** 文章里未注释：打开添加框，预填词句与出处 */
  function onPrefillAdd(values) {
    editingId = null;
    U.openEditor({ front: values.front, back: '', extra: '', context: values.context || '' });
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
      cards = cards.map((c) => c.id === editingId ? Object.assign({}, c, values, { updatedAt: now }) : c);
      U.toast('已更新');
    } else {
      cards.unshift({
        id: S.uid(), front: values.front, back: values.back, extra: values.extra || '', context: values.context,
        ease: 2.5, interval: 0, repetitions: 0, nextReview: now, level: 0,
        shortReviewAt: 0, shortStep: 0, firstStudiedAt: 0, lastStudiedAt: 0,
        createdAt: now, updatedAt: now
      });
      U.toast('已收进待学习');
    }
    editingId = null;
    U.closeModal('modalEditor');
    save();
    renderAll();
    // 保存后回首页，并定位到统计卡开始显示（不再停留在页首 Hero）
    onNav('home', { anchor: 'statsGrid' });
  }

  function onDelete(id) {
    const card = getCard(id);
    if (!card) return;
    U.confirm('删除卡片', '确定删除「' + card.front.slice(0, 30) + '」吗？此操作不可撤销。', () => {
      cards = cards.filter((c) => c.id !== id);
      save(); renderAll(); U.toast('已删除');
    });
  }

  function onBatchDelete(ids) {
    if (!ids.length) return;
    U.confirm('批量删除', '确定删除选中的 ' + ids.length + ' 张卡片吗？此操作不可撤销。', () => {
      const set = new Set(ids);
      cards = cards.filter((c) => !set.has(c.id));
      save(); renderAll(); U.toast('已删除 ' + ids.length + ' 张卡片');
    });
  }

  function onBatchMastered(ids) {
    if (!ids.length) return;
    U.confirm('批量标记已记住', '将选中的 ' + ids.length + ' 张标记为「已记住」，不再进入复习队列。', () => {
      const now = Date.now();
      const set = new Set(ids);
      cards = cards.map((c) => set.has(c.id)
        ? Object.assign({}, c, { level: 5, repetitions: 5, interval: 365, nextReview: now + 365 * R.DAY, shortReviewAt: 0, updatedAt: now })
        : c);
      save(); renderAll(); U.toast('已标记为记住');
    });
  }

  function onSettingChange(key, value) {
    settings[key] = value;
    S.saveSettings(settings);
    queue = R.buildQueue(cards, settings);
    U.updateStats({ queue, cards });
    U.toast('设置已保存');
  }

  function onExport() {
    const d = new Date();
    const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const json = S.exportData(cards, settings, window.ShiciArticles.getArticles());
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
      renderAll();
      window.ShiciArticles.reload();
      U.toast('恢复成功：新增 ' + result.added + ' 张卡片、' + (result.articlesAdded || 0) + ' 篇文章');
    };
    reader.onerror = () => U.toast('读取文件失败');
    reader.readAsText(file, 'utf-8');
  }

  /** 批量导入卡片草稿：按 front+back 去重，不覆盖已有卡片的学习进度 */
  function addImportedCards(drafts) {
    if (!Array.isArray(drafts) || !drafts.length) { U.toast('没有可导入的卡片'); return; }
    const existing = new Set(cards.map((c) => c.front + '\u0000' + c.back));
    const now = Date.now();
    let added = 0, skipped = 0;
    drafts.forEach((d) => {
      const key = d.front + '\u0000' + d.back;
      if (existing.has(key)) { skipped++; return; }
      existing.add(key);
      cards.unshift({
        id: S.uid(), front: d.front, back: d.back, extra: d.extra || '', context: d.context || '',
        ease: 2.5, interval: 0, repetitions: 0, nextReview: now, level: 0,
        shortReviewAt: 0, shortStep: 0, firstStudiedAt: 0, lastStudiedAt: 0,
        createdAt: now + added, updatedAt: now + added
      });
      added++;
    });
    save();
    renderAll();
    U.closeModal('modalImportTable');
    U.toast('已导入 ' + added + ' 张' + (skipped ? '，跳过重复 ' + skipped + ' 张' : ''));
  }

  function onImportTableFile(file) {
    if (file.size > 20 * 1024 * 1024) { U.toast('文件过大（上限 20MB）'); return; }
    window.ShiciImporter.parseFile(file).then((rows) => {
      addImportedCards(window.ShiciImporter.rowsToCards(rows));
    }).catch((err) => U.toast('导入失败：' + (err.message || err)));
  }

  function onClearAll() {
    U.confirm('清空全部数据', '这将删除本机所有卡片，且无法恢复。确定继续吗？建议先导出备份。', () => {
      if (!S.clearAll()) { U.toast('清空失败'); return; }
      cards = []; session = []; sessionIndex = 0; currentId = null;
      settings = Object.assign({}, S.DEFAULT_SETTINGS);
      S.saveSettings(settings);
      queue = R.buildQueue(cards, settings);
      U.fillSettings(settings);
      renderAll();
      window.ShiciArticles.reload();
      U.toast('已清空全部数据');
    });
  }

  function init() {
    cards = S.loadCards();
    settings = S.loadSettings();
    U.setTheme(settings.theme);
    U.fillSettings(settings);

    window.ShiciArticles.init(Object.assign(articleHooks, {
      getSettings: () => settings,
      onAddFromArticle, onPrefillAdd
    }));

    U.init({
      onSubmit, onDelete, onBatchDelete, onBatchMastered,
      onEdit: (id) => { editingId = id; U.openEditor(getCard(id)); },
      onFlip: () => U.flipCard(settings.autoSpeak, settings.voiceURI),
      onFeedback, onNext, onContinue, onNav,
      onSearch: (q) => { searchText = q; U.renderWords(filteredWords()); U.clearSelection(); },
      onFilter: (v) => { filterValue = v; U.renderWords(filteredWords()); U.clearSelection(); },
      onTab: (t) => {
        wordTab = t; U.clearSelection();
        U.renderWords(filteredWords(), t === 'mastered' ? '还没有已记住的词' : '这里还没有卡片');
      },
      onRefreshList: () => U.renderWords(filteredWords()),
      onSettingChange, onExport, onImport, onClearAll,
      onImportCards: addImportedCards, onImportFile: onImportTableFile,
      getCard, getCurrentCard,
      getSettings: () => settings
    });

    renderAll();

    const params = new URLSearchParams(location.search);
    if (params.get('action') === 'add') U.openEditor(null);
    if (params.get('action') === 'review') onNav('study');

    if (settings.lastBackupAt && cards.length && Date.now() - settings.lastBackupAt > 14 * R.DAY) {
      setTimeout(() => U.toast('已经很久没备份了，建议在「我的」里导出 JSON'), 1200);
    }

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW 注册失败', e));
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
