/* 拾词 · 应用主逻辑 */
(function () {
  'use strict';

  const S = window.ShiciStorage;
  const R = window.ShiciReview;
  const U = window.ShiciUI;

  let cards = [];
  let lexicon = [];   // 释义池：只供查释义，不参加复习
  let settings = Object.assign({}, S.DEFAULT_SETTINGS);
  let queue = null;
  let session = [];
  let sessionIndex = 0;
  let currentId = null;
  let editingId = null;
  let editorFromStudy = false;  // v3.7：编辑弹窗从学习卡片打开时，保存后留在学习页
  let editorWasFlipped = false; // v3.8：从背面点编辑时，保存后仍停在背面
  let searchText = '';
  let filterValue = 'all';
  let wordTab = 'pending';
  let newRemainUsed = false;
  // v3.3：学习分阶段。'new'=今日新词 → 'due'=今日到期复习 → 结束二选一：'extra'=继续复习（不限量）/ 'newRemain'=继续学新词（不限量）
  let studyPhase = 'new';
  let page = 'home';
  let donePollTimer = null;   // v3.6：完成页到期轮询
  let dueStamp = new Map();   // v3.6: cardId -> 已处理过的到期时间戳；评分会更新到期戳，故「忘记」后再次到点仍可插入
  const articleHooks = { editingId: null };

  function clearDonePoll() { if (donePollTimer) { clearInterval(donePollTimer); donePollTimer = null; } }

  /** v3.6：卡片当前到期时间戳（短间隔优先） */
  function dueStampOf(c) { return Number(c.shortReviewAt || c.nextReview) || 0; }

  /** v3.6：把当前会话的卡标记为「本次到期已处理」，避免重复插入 */
  function markSessionDue() {
    session.forEach((x) => {
      const c = getCard(x.id);
      if (c) dueStamp.set(c.id, dueStampOf(c));
    });
  }

  /** v3.6：重建队列，取出「新到期、且该到期事件尚未处理过」的卡（含「忘记」后短间隔再次到点） */
  function takeNewDueCards() {
    queue = R.buildQueue(cards, settings);
    const now = Date.now();
    return queue.dueCards.filter((c) => {
      if (R.isMastered(c) || !R.isDue(c, now)) return false;
      const st = dueStampOf(c);
      if (dueStamp.get(c.id) === st) return false; // 这次到期已处理过
      dueStamp.set(c.id, st);
      return true;
    });
  }

  /** 把新到期卡插入当前会话剩余队列，返回插入数量 */
  function insertDueCards(list) {
    if (!list || !list.length) return 0;
    session = session.concat(list.map((c) => ({ id: c.id })));
    return list.length;
  }

  function save() { S.saveCards(cards); }
  function getCard(id) { return cards.find((c) => c.id === id); }
  function getCurrentCard() { return currentId ? getCard(currentId) : null; }

  /** v2.1：词库同名词检查。返回已存在的卡片（按规范化词形匹配），没有则返回 null */
  function findDuplicateCard(front) {
    const k = S.phraseKey(front);
    if (!k) return null;
    return cards.find((c) => S.phraseKey(c.front) === k) || null;
  }

  /**
   * v2.1：同名词提醒。发现词库已有相同词形时弹确认框，避免重复添加。
   * @param {string} front 要加入的词
   * @param {Function} onProceed 用户确认仍要继续（覆盖/更新）时执行
   * @param {string} action 动作描述，如「加入词库」
   * @returns {boolean} true=已拦截并弹出提醒；false=没有重名，调用方照常继续
   */
  function guardDuplicate(front, onProceed, action) {
    const dup = findDuplicateCard(front);
    if (!dup) return false;
    const sameMeaning = S.phraseKey(dup.back) === S.phraseKey(arguments[3] || '');
    const msg = '词库里已经有「' + front.slice(0, 24) + '」' +
      (sameMeaning ? '，而且含义相同。' : '（当前含义：' + String(dup.back).slice(0, 30) + '）。') +
      '\n\n为避免重复，默认不再添加。' +
      (action ? '若确实要' + action + '，请点「确定」。' : '如果你确认仍要继续，请点「确定」。');
    U.confirm('发现重复的单词 / 句子', msg, onProceed);
    return true;
  }

  function filteredWords() {
    if (wordTab === 'lexicon') return lexicon.slice().sort((a, b) => b.createdAt - a.createdAt);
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
    const lexCount = document.getElementById('tabLexiconCount');
    if (lexCount) lexCount.textContent = lexicon.length;
    U.renderRecent(cards.slice().sort((a, b) => b.createdAt - a.createdAt));
    U.renderWords(filteredWords(),
      wordTab === 'lexicon' ? '释义池还是空的。在「我的 → 智能识别粘贴」批量加入，或在文章里给词加注释时留意。'
        : wordTab === 'mastered' ? '还没有已记住的词，坚持复习后会自动来到这里'
          : '这里还没有卡片，点「添加新词」开始收集吧', wordTab);
    const intro = document.getElementById('lexiconIntro');
    if (intro) intro.hidden = wordTab !== 'lexicon';
    U.clearSelection();
    if (page === 'plan') renderPlan();
  }

  /** v3.3：按阶段取会话卡片。'extra' 的排序已在 review.js 里按「今日刚学优先，再未到复习日」处理 */
  function cardsForPhase(phase) {
    if (phase === 'new') return queue.newCardsAllowed.slice();
    if (phase === 'due') return queue.dueCards.slice();
    if (phase === 'extra') return queue.extraCards.slice();
    if (phase === 'newRemain') return queue.newCardsRemain.slice();
    return queue.recommended.slice();
  }

  /**
   * v3.3：启动一个学习阶段。空阶段按流程跳过，不卡住用户：
   *   new 空 → 直接进 due；due 空 → 直接到「二选一」完成页；extra/newRemain 空 → 完成页。
   */
  function startPhase(phase) {
    clearDonePoll();
    queue = R.buildQueue(cards, settings); // v3.6：进入阶段时刷新队列，纳入期间新到期的卡
    studyPhase = phase;
    session = cardsForPhase(phase);
    sessionIndex = 0;
    markSessionDue();
    if (!session.length) {
      if (phase === 'new') { startPhase('due'); return; }
      showSessionDone();
      return;
    }
    showNextCard();
  }

  /** 兼容旧入口：mode 仍可用，但统一改走阶段机 */
  function startSession(mode) {
    if (mode === 'newRemain' || mode === 'extra' || mode === 'due' || mode === 'new') startPhase(mode);
    else startPhase('new');
  }

  /**
   * v3.9：今日已学单词 —— 明确分成两组，且都完整列出：
   *   今日新词 = 今天第一次接触的词（firstStudiedAt 在今天）
   *   今日复习 = 今天做过复习评分的词：以前学过今天复习，或今天新学后又被复习（短间隔回炉/继续复习）
   * 两张分组互斥地按"首次学习时间"归类主归属，但今天新学后又被复习的词会同时出现在两组，
   * 让用户既能看到"今天新增了哪些"，也能看到"今天又练了哪些"。总数按 id 去重。
   */
  function todayLearnedGroups() {
    const today = R.todayStart();
    const byTime = (a, b) => (Number(a.lastStudiedAt) || 0) - (Number(b.lastStudiedAt) || 0);
    const isToday = (t) => Number(t) >= today;
    // 今天被学过的词：只要最近一次学习落在今天就算（新学或复习都会刷新 lastStudiedAt）
    const learned = cards.filter((c) => isToday(c.lastStudiedAt));
    // 新词组：今天首次学
    const newCards = learned.filter((c) => isToday(c.firstStudiedAt)).sort(byTime);
    // 复习组：今天有复习行为——首次学习早于今天，或今天首次学但之后又被复习过（last > first）
    const reviewCards = learned.filter((c) => {
      const first = Number(c.firstStudiedAt) || 0;
      const last = Number(c.lastStudiedAt) || 0;
      return first < today || last > first;
    }).sort(byTime);
    const ids = {};
    newCards.concat(reviewCards).forEach((c) => { ids[c.id] = 1; });
    return { newCards, reviewCards, total: Object.keys(ids).length };
  }

  /** v3.6：完成页停留期间，定时检查是否有单词到复习时间，有则直接插入继续复习 */
  function startDonePoll() {
    clearDonePoll();
    donePollTimer = setInterval(() => {
      if (page !== 'study' || currentId !== null) return; // currentId 为空 = 正停在完成页
      const fresh = takeNewDueCards();
      if (!fresh.length) return;
      clearDonePoll();
      U.toast('有 ' + fresh.length + ' 个单词到复习时间，已自动继续复习');
      studyPhase = 'due';
      session = fresh.map((c) => ({ id: c.id }));
      sessionIndex = 0;
      showNextCard();
    }, 15000);
  }

  /** v3.3：今日新词 + 到期复习都学完后的「二选一」完成页 */
  function showSessionDone() {
    currentId = null;
    startDonePoll();
    const doneCount = session.length;
    const canReview = queue.extraCards.length > 0;
    const canNew = queue.newCardsRemain.length > 0;
    // v3.10：按钮上显示「今日新词 + 今日复习」相加总数（不去重）
    const learnedGroups = todayLearnedGroups();
    const learnedTotal = learnedGroups.newCards.length + learnedGroups.reviewCards.length;
    U.showReviewEmpty({
      emoji: '👍', title: '今日新词与复习已完成',
      desc: canReview || canNew
        ? '今天该学的都学完了。想继续复习未到期的词，或继续学新词，都可以——继续后不再设上限。'
        : '今天的新词和到期复习都完成了，可以回首页看看进度，或去词库添加新词。',
      doneCount: doneCount,
      showContinue: canReview, continueText: '继续复习（' + queue.extraCards.length + ' 张）',
      showContinueNew: canNew, continueNewText: '继续学新词（' + queue.newCardsRemain.length + ' 个）',
      showTodayLearned: true, todayLearnedText: '今日已学单词（' + learnedTotal + '）'
    });
  }

  function showNextCard() {
    if (sessionIndex >= session.length) {
      currentId = null;
      // v3.3 阶段流转：新词学完 → 通知并自动进入到期复习；复习学完 → 二选一
      if (studyPhase === 'new') {
        U.toast('今日新词已学完，开始复习今日该复习的单词');
        startPhase('due');
        return;
      }
      // v3.6：复习阶段结束前，把学习途中新到期的卡插进来继续复习，不必回主页重新点开始
      const fresh = takeNewDueCards();
      if (fresh.length) {
        const n = insertDueCards(fresh);
        U.toast('有 ' + n + ' 个单词到复习时间，已自动插入继续复习');
        showNextCard();
        return;
      }
      showSessionDone();
      return;
    }
    const card = getCard(session[sessionIndex].id);
    if (!card || R.isMastered(card)) { sessionIndex++; showNextCard(); return; }
    currentId = card.id;
    U.setCard(card, phaseInfo(), R.isNew(card));
  }

  /** v3.3：统一的阶段进度文案，进入/恢复卡片共用 */
  function phaseInfo() {
    const phaseName = studyPhase === 'new' ? '新词' : studyPhase === 'due' ? '复习' : studyPhase === 'extra' ? '继续复习' : '继续新词';
    return '第 ' + (sessionIndex + 1) + '/' + session.length + ' 张 · ' + phaseName + ' · 到期 ' + queue.dueCards.length + ' · 新词 ' + queue.newCardsAllowed.length;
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

  /** v2.8：首页统计卡 —— 待复习/今日新词进入词库式列表页；已记住直达词库列表 */
  let planMode = 'due';
  function onStat(type) {
    if (type === 'mastered') {
      wordTab = 'mastered';
      U.setWordTab('mastered');
      onNav('words');
      return;
    }
    planMode = type === 'new' ? 'new' : 'due';
    onNav('plan');
  }

  /** 渲染「今日计划」列表：待复习列到期卡（复习过即移除）；今日新词列今日应学（学过也保留） */
  function renderPlan() {
    queue = R.buildQueue(cards, settings);
    const isNew = planMode === 'new';
    const list = isNew ? queue.todayNewList : queue.dueCards;
    document.getElementById('planTitle').textContent = isNew ? '今日新词' : '待复习';
    document.getElementById('planSub').textContent = isNew
      ? '今天需要学的词 · 已学过的也保留在列表中，共 ' + list.length + ' 个'
      : '今天该复习的词 · 复习过的会自动移出，共 ' + list.length + ' 张';
    document.getElementById('planStartWrap').hidden = !isNew;
    U.renderPlanList(list, isNew ? '今天还没有新词，去词库添加吧' : '暂时没有到期的复习，可以点「开始学习」提前复习');
  }

  /** v2.8：今日新词列表页顶部的「开始学习」——按当前额度学习这批新词 */
  function startPlanNew() {
    queue = R.buildQueue(cards, settings);
    newRemainUsed = false;
    onNav('study', { keepSession: true });
    // v3.3：从「今日新词」阶段开始，学完自动进入复习
    startPhase('new');
  }

  function onNav(target, opts) {
    page = target;
    if (target !== 'study') clearDonePoll(); // v3.6：离开学习页停止到期轮询
    U.switchPage(target, opts);
    if (target === 'study' && !(opts && opts.keepSession)) {
      // 两个入口（首页「开始学习」/ 底部「学习」）统一走这里，保证每次进入都是干净、可继续的状态
      queue = R.buildQueue(cards, settings);
      if (session.length === 0 || sessionIndex >= session.length) {
        // 没有会话或会话已结束 → 从「今日新词」阶段开始新一轮
        newRemainUsed = false;
        startPhase('new');
      } else {
        // 会话进行中 → 以正面重新呈现当前卡片（不再沿用上次离开时的背面/残留状态）
        const card = getCard(session[sessionIndex].id);
        if (card && !R.isMastered(card)) {
          currentId = card.id;
          U.setCard(card, phaseInfo(), R.isNew(card));
        } else {
          startPhase('new');
        }
      }
    }
    if (target === 'words') renderAll();
    if (target === 'plan') renderPlan();
    if (target === 'articles') {
      if (window.ShiciArticles.hasDetail()) window.ShiciArticles.renderDetail();
      else window.ShiciArticles.renderList();
    }
    if (target === 'test' && window.ShiciTest) window.ShiciTest.refreshPoolInfo();
  }

  /** 文章里已有注释/释义：一键入库，不打开编辑框 */
  function onAddFromArticle(values) {
    const doAdd = () => {
      const now = Date.now();
      cards.unshift({
        id: S.uid(), front: values.front, back: values.back, extra: values.extra || '', context: values.context || '',
        ease: 2.5, interval: 0, repetitions: 0, nextReview: now, level: 0,
        shortReviewAt: 0, shortStep: 0, firstStudiedAt: 0, lastStudiedAt: 0,
        createdAt: now, updatedAt: now
      });
      ensureLexiconCopy(values.front, values.back, values.extra || '', 'article');
      save(); saveLex(); renderAll();
      U.toast('已加入词库：' + values.front.slice(0, 20));
    };
    // v2.1：文章里一键入库同样做重名提醒，避免重复添加
    if (guardDuplicate(values.front, doAdd, '仍然加入词库', values.back)) return;
    doAdd();
  }

  /* ---------- 释义池（v1.7）---------- */
  function saveLex() { S.saveLexicon(lexicon); }

  /** 文章里点词 → 标记认识：以后该词不再高亮提示 */
  function onMarkKnown(text) {
    const key = S.phraseKey(text);
    const entry = lexicon.find((e) => S.phraseKey(e.front) === key);
    if (!entry) {
      // 词库里的词也支持标记：把词形写进释义池，标记为认识，用来抑制文章提示
      const card = cards.find((c) => S.phraseKey(c.front) === key);
      if (!card) { U.toast('这个词还不在词库或释义池里'); return; }
      lexicon.unshift({ id: S.uid(), front: card.front, back: card.back, extra: card.extra || '', meanings: [], known: true, source: 'manual', createdAt: Date.now(), updatedAt: Date.now() });
    } else entry.known = true;
    saveLex();
    U.toast('已标记为认识，文章里不再高亮提示');
    if (window.ShiciArticles && window.ShiciArticles.hasDetail()) window.ShiciArticles.renderDetail();
  }

  function onLexiconDelete(id) {
    const entry = lexicon.find((e) => e.id === id);
    if (!entry) return;
    U.confirm('删除释义', '确定从释义池删除「' + entry.front.slice(0, 24) + '」吗？', () => {
      lexicon = lexicon.filter((e) => e.id !== id);
      saveLex(); renderAll(); U.toast('已删除');
    });
  }

  function onLexiconKnown(id) {
    const entry = lexicon.find((e) => e.id === id);
    if (!entry) return;
    entry.known = !entry.known;
    saveLex(); renderAll();
    U.toast(entry.known ? '已标记为认识' : '已取消认识标记');
    if (window.ShiciArticles && window.ShiciArticles.hasDetail()) window.ShiciArticles.renderDetail();
  }

  /** 确保词库里的词在释义池也有一份（释义池 = 所有见过的词，词库 = 要背的词）；同词形不同含义合并为另义 */
  function ensureLexiconCopy(front, back, extra, source) {
    const k = S.phraseKey(front);
    if (!k) return false;
    const existing = lexicon.find((e) => S.phraseKey(e.front) === k);
    if (existing) return S.mergeLexiconMeaning(existing, back);
    const now = Date.now();
    lexicon.unshift({
      id: S.uid(), front, back, extra: extra || '', known: false, meanings: [],
      source: source || 'card', createdAt: now, updatedAt: now
    });
    return true;
  }

  function onLexiconAdd(id) {
    const entry = lexicon.find((e) => e.id === id);
    if (!entry) return;
    const doAdd = () => {
      const now = Date.now();
      cards.unshift({
        id: S.uid(), front: entry.front, back: entry.back, extra: entry.extra || '', context: '',
        ease: 2.5, interval: 0, repetitions: 0, nextReview: now, level: 0,
        shortReviewAt: 0, shortStep: 0, firstStudiedAt: 0, lastStudiedAt: 0,
        createdAt: now, updatedAt: now
      });
      // v2.0：加入词库后保留释义池副本，不再移除
      save(); renderAll();
      U.toast('已加入词库，开始复习：' + entry.front.slice(0, 16));
    };
    // v2.1：词库已有同名词时先提醒，默认不重复添加
    if (guardDuplicate(entry.front, doAdd, '仍然加入词库', entry.back)) return;
    doAdd();
  }

  /** 智能识别保存：所有词都进释义池；勾选的额外进词库；同词形不同含义合并到 meanings */
  function onSmartSave(payload) {
    const lexDrafts = Array.isArray(payload.lexicon) ? payload.lexicon : [];
    const cardDrafts = Array.isArray(payload.cards) ? payload.cards : [];
    if (!lexDrafts.length && !cardDrafts.length) { U.toast('没有可保存的词条'); return false; }
    const now = Date.now();
    const vocabKeys = new Set(cards.map((c) => S.phraseKey(c.front)));
    const lexMap = new Map();
    lexicon.forEach((e) => { const k = S.phraseKey(e.front); if (k) lexMap.set(k, e); });
    let lexAdded = 0, lexMerged = 0, cardAdded = 0, skipped = 0;

    // ① 所有词（含勾选要背的）先进入释义池；同词形不同含义追加为「另义」，相同含义才跳过
    lexDrafts.concat(cardDrafts).forEach((d) => {
      const k = S.phraseKey(d.front);
      if (!k) return;
      const existing = lexMap.get(k);
      if (existing) {
        if (S.mergeLexiconMeaning(existing, d.back)) lexMerged++;
        return;
      }
      const entry = {
        id: S.uid(), front: d.front, back: d.back, extra: d.extra || '', known: false,
        meanings: [], source: 'smart', createdAt: now + lexAdded, updatedAt: now + lexAdded
      };
      lexMap.set(k, entry);
      lexicon.unshift(entry);
      lexAdded++;
    });

    // ② 勾选的额外进词库参加复习
    cardDrafts.forEach((d) => {
      const k = S.phraseKey(d.front);
      if (vocabKeys.has(k)) { skipped++; return; }
      vocabKeys.add(k);
      cards.unshift({
        id: S.uid(), front: d.front, back: d.back, extra: d.extra || '', context: d.context || '',
        ease: 2.5, interval: 0, repetitions: 0, nextReview: now, level: 0,
        shortReviewAt: 0, shortStep: 0, firstStudiedAt: 0, lastStudiedAt: 0,
        createdAt: now + cardAdded, updatedAt: now + cardAdded
      });
      cardAdded++;
    });
    saveLex(); save(); renderAll();
    U.toast('释义池 +' + lexAdded + (lexMerged ? '，合并另义 ' + lexMerged : '') +
      '，词库 +' + cardAdded + (skipped ? '，跳过重复 ' + skipped : ''));
    return true;
  }

  /** 文章里未注释：打开添加框，预填词句与出处 */
  function onPrefillAdd(values) {
    editingId = null;
    U.openEditor({ front: values.front, back: '', extra: '', context: values.context || '' });
  }

  /** v3.3：二选一 —— 「继续复习」进入 extra（今日刚学优先，全部未到期），不限量 */
  function onContinue() {
    queue = R.buildQueue(cards, settings);
    startPhase('extra');
  }

  /** v3.3：二选一 —— 「继续学新词」进入 newRemain（剩余全部新词），不限量 */
  function onContinueNewWords() {
    newRemainUsed = true;
    queue = R.buildQueue(cards, settings);
    startPhase('newRemain');
  }

  /** v3.8：学习卡片背面点「编辑」，复用添加/编辑弹窗编辑当前卡片 */
  function onEditReview() {
    if (!currentId) return;
    const card = getCard(currentId);
    if (!card) return;
    editingId = card.id;
    editorFromStudy = true;
    editorWasFlipped = U.isFlipped();
    U.openEditor(card);
  }

  function onSubmit(values) {
    if (editingId) {
      const now = Date.now();
      const fromStudy = editorFromStudy;
      cards = cards.map((c) => c.id === editingId ? Object.assign({}, c, values, { updatedAt: now }) : c);
      U.toast('已更新');
      editingId = null;
      editorFromStudy = false;
      const wasFlipped = editorWasFlipped;
      editorWasFlipped = false;
      U.closeModal('modalEditor');
      save(); saveLex(); renderAll();
      if (fromStudy) {
        // v3.8：从学习卡片背面编辑 —— 保存后重绘当前卡并回到背面（会话和进度不变）
        const updated = getCard(currentId);
        if (updated) {
          U.setCard(updated, phaseInfo(), R.isNew(updated));
          if (wasFlipped) U.flipCard(false);
        }
      } else {
        onNav('home', { anchor: 'statsGrid' });
      }
      return;
    }
    // v2.1：新建词库时若已有同名词，先提醒，默认不重复添加
    const doAdd = () => {
      const now = Date.now();
      cards.unshift({
        id: S.uid(), front: values.front, back: values.back, extra: values.extra || '', context: values.context,
        ease: 2.5, interval: 0, repetitions: 0, nextReview: now, level: 0,
        shortReviewAt: 0, shortStep: 0, firstStudiedAt: 0, lastStudiedAt: 0,
        createdAt: now, updatedAt: now
      });
      ensureLexiconCopy(values.front, values.back, values.extra || '', 'manual');
      U.toast('已收进待学习');
      editingId = null;
      U.closeModal('modalEditor');
      save(); saveLex(); renderAll();
      onNav('home', { anchor: 'statsGrid' });
    };
    if (guardDuplicate(values.front, doAdd, '仍然新建这个词', values.back)) {
      U.closeModal('modalEditor');
      return;
    }
    doAdd();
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
    const json = S.exportData(cards, settings, window.ShiciArticles.getArticles(), lexicon);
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
      lexicon = S.loadLexicon();
      settings = S.loadSettings();
      queue = R.buildQueue(cards, settings);
      session = []; sessionIndex = 0; currentId = null;
      U.fillSettings(settings);
      renderAll();
      window.ShiciArticles.reload();
      U.toast('恢复成功：卡片 +' + result.added + '、释义池 +' + (result.lexiconAdded || 0) + '、文章 +' + (result.articlesAdded || 0));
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
      cards = []; lexicon = []; session = []; sessionIndex = 0; currentId = null;
      settings = Object.assign({}, S.DEFAULT_SETTINGS);
      S.saveSettings(settings);
      queue = R.buildQueue(cards, settings);
      U.fillSettings(settings);
      renderAll();
      window.ShiciArticles.reload();
      U.toast('已清空全部数据');
    });
  }

  /**
   * 内置默认文章（5 章 137 篇）。
   * v2.9：首次打开写入，不覆盖已有数据。
   * v3.0：seed.version=2 时，把同 id 内置文章的「原文 / 词汇备注」升级为清洗版，
   *       但保留用户自己的译文、语法、笔记与已学状态；用户自建文章不受影响。
   * v3.1：seed.version=4 时，再把 5 篇文章正文同步为修正版 Word 的准确文本，
   *       同样只改原文与词汇备注，用户填写的译文、语法、笔记和已学状态全部保留。
   */
  function seedDefaultArticles() {
    const seed = window.ShiciSeedArticles;
    const FLAG = 'shici.seeded.v1';
    const VER_FLAG = 'shici.seed.version';
    if (!seed || !S.storageAvailable()) return;
    try {
      const firstTime = localStorage.getItem(FLAG) !== '1';
      const needUpgrade = Number(localStorage.getItem(VER_FLAG) || 0) < (seed.version || 1);
      if (!firstTime && !needUpgrade) return;

      const folders = S.loadFolders();
      const folderNames = new Set(folders.map((f) => f.name));
      (seed.folders || []).forEach((f) => {
        if (!folderNames.has(f.name)) {
          folders.push(S.normalizeFolder(f));
          folderNames.add(f.name);
        }
      });
      S.saveFolders(folders);

      const articles = S.loadArticles();
      const byId = new Map(articles.map((a) => [a.id, a]));
      (seed.articles || []).forEach((s) => {
        const clean = S.normalizeArticle(s);
        const old = byId.get(clean.id);
        if (!old) {
          articles.push(clean);
          byId.set(clean.id, clean);
        } else if (needUpgrade) {
          // 升级内置文章的原文与词汇备注；用户填写的内容保留
          const userNote = String(old.note || '').replace(/【原文词汇注释（OCR）】[\s\S]*$/, '').trim();
          old.originalText = clean.originalText;
          old.note = (userNote ? userNote + '\n' : '') + clean.note;
          old.updatedAt = Date.now();
        }
      });
      S.saveArticles(articles);
      localStorage.setItem(FLAG, '1');
      localStorage.setItem(VER_FLAG, String(seed.version || 1));
    } catch (e) {
      console.warn('[拾词] 写入默认文章失败', e);
    }
  }

  function init() {
    seedDefaultArticles();
    cards = S.loadCards();
    lexicon = S.loadLexicon();
    settings = S.loadSettings();
    U.setTheme(settings.theme);
    U.fillSettings(settings);

    window.ShiciArticles.init(Object.assign(articleHooks, {
      getSettings: () => settings,
      getCards: () => cards,
      getLexicon: () => lexicon,
      onAddFromArticle, onPrefillAdd, onMarkKnown
    }));

    window.ShiciSmartImport.init({
      getCards: () => cards,
      getLexicon: () => lexicon,
      onSave: onSmartSave
    });

    window.ShiciTest.init({
      getCards: () => cards,
      getLexicon: () => lexicon
    });

    U.init({
      onSubmit, onDelete, onBatchDelete, onBatchMastered,
      onEdit: (id) => { editingId = id; editorFromStudy = false; U.openEditor(getCard(id)); },
      onEditReview,
      onFlip: () => U.flipCard(settings.autoSpeak, settings.voiceURI),
      onFeedback, onNext, onContinue, onContinueNewWords, onNav, onStat, startPlanNew,
      onShowTodayLearned: () => U.showTodayLearned(todayLearnedGroups()),
      onSearch: (q) => { searchText = q; U.renderWords(filteredWords()); U.clearSelection(); },
      onFilter: (v) => { filterValue = v; U.renderWords(filteredWords()); U.clearSelection(); },
      onTab: (t) => {
        wordTab = t; U.clearSelection(); renderAll();
      },
      onRefreshList: () => U.renderWords(filteredWords(), '', wordTab),
      onSettingChange, onExport, onImport, onClearAll,
      onImportCards: addImportedCards, onImportFile: onImportTableFile,
      getCard, getCurrentCard,
      getLexicon: () => lexicon,
      getLexiconEntry: (id) => lexicon.find((e) => e.id === id),
      onLexiconAdd, onLexiconKnown, onLexiconDelete,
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
