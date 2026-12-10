/* 拾词 · UI 层：DOM 渲染、弹窗、语音合成 */
window.ShiciUI = (function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const R = window.ShiciReview;
  let H = {};
  let confirmCb = null;
  let voices = [];
  let selected = new Set();

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, 2600);
  }

  function closeModal(id) { $(id).hidden = true; }
  function openModal(id) { $(id).hidden = false; }

  function showImportPreview(cards) {
    const box = $('importPreview');
    if (!cards.length) {
      box.innerHTML = '<p class="import-empty">没识别到有效数据，请检查列格式（第 1 列单词、第 2 列含义）</p>';
      box.hidden = false;
      box._cards = [];
      return;
    }
    const rows = cards.slice(0, 5).map((c) => '<li><b>' + esc(c.front) + '</b> — ' + esc(c.back) + (c.extra ? ' <em>(' + esc(c.extra) + ')</em>' : '') + '</li>').join('');
    box.innerHTML = '<p class="import-count">识别到 ' + cards.length + ' 张卡片' + (cards.length > 5 ? '，预览前 5 张：' : '：') + '</p><ul>' + rows + '</ul>';
    box.hidden = false;
    box._cards = cards;
  }

  function confirm(title, message, onOk) {
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    confirmCb = onOk;
    openModal('modalConfirm');
  }

  function switchPage(name, opts) {
    document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + name));
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.go === name));
    opts = opts || {};
    if (opts.anchor) {
      // 切页后同步把指定锚点滚到顶部（用于保存后定位到统计卡，而非停留在页首 Hero）
      const el = $(opts.anchor);
      if (el) {
        const topbar = document.querySelector('.topbar');
        const offset = (topbar ? topbar.getBoundingClientRect().height : 0) + 10;
        const y = Math.max(0, el.getBoundingClientRect().top + window.pageYOffset - offset);
        window.scrollTo({ top: y, behavior: 'auto' });
      }
    } else if (!opts.keepScroll) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  /** 切换词库页的 Tab 高亮（供首页「已记住」统计卡直达使用） */
  function setWordTab(t) {
    document.querySelectorAll('#wordTabs .tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.tab === t);
    });
  }

  function updateStats(state) {
    const q = state.queue, cards = state.cards;
    const mastered = cards.filter((c) => R.isMastered(c)).length;
    // v2.8：首页数字与列表页实际条数一致
    const dueCount = q ? q.dueCount : 0;
    const newCount = q ? q.todayNewList.length : 0;
    $('statDue').textContent = dueCount;
    $('statNewToday').textContent = newCount;
    $('statMastered').textContent = mastered;
    $('tabPendingCount').textContent = cards.length - mastered;
    $('tabMasteredCount').textContent = mastered;
    const badge = $('navBadge');
    const count = q ? q.count : 0;
    badge.textContent = count > 99 ? '99+' : count;
    badge.hidden = count === 0;
    const reviewSub = $('quickReviewSub');
    if (reviewSub) reviewSub.textContent = count > 0 ? '有 ' + count + ' 张待学' : '暂无到期卡片';
    const heroTitle = $('heroTitle'), heroDesc = $('heroDesc');
    if (q && q.count > 0) {
      heroTitle.textContent = '有 ' + q.count + ' 张卡片等你学习。';
      heroDesc.textContent = '先学最近加入的新词，再复习到期的卡片。';
    } else {
      heroTitle.textContent = '让每个生词都记住。';
      heroDesc.textContent = '随手收集词句，用间隔复习把它们记住。';
    }
  }

  function statusText(c) {
    if (R.isNew(c)) return '新词';
    if (c.shortReviewAt > Date.now()) return '短间隔复习';
    if (c.nextReview <= Date.now()) return '已到期';
    return R.formatDate(c.nextReview) + '复习';
  }

  function cardItemHTML(c) {
    const due = R.isDue(c);
    return '' +
      '<article class="card-item" data-id="' + esc(c.id) + '">' +
        '<label class="card-check"><input type="checkbox" class="js-check"></label>' +
        '<div class="card-body">' +
          '<div class="card-top">' +
            '<span class="card-level ' + (c.level === 5 ? 'mastered' : 'lv' + c.level) + '">' + R.levelName(c.level) + '</span>' +
            '<span class="card-status ' + (due ? 'due' : '') + '">' + statusText(c) + '</span>' +
          '</div>' +
          '<h3 class="card-front">' + esc(c.front) + '</h3>' +
          '<p class="card-back">' + esc(c.back) + '</p>' +
          (c.extra ? '<p class="card-extra">🔤 ' + esc(c.extra) + '</p>' : '') +
          (c.context ? '<p class="card-context">📎 ' + esc(c.context) + '</p>' : '') +
          '<div class="card-meta">' +
            '<span class="meta-time">' + (R.isNew(c) ? '尚未学习' : '下次：' + R.formatDate(c.nextReview)) + '</span>' +
            '<div class="meta-actions">' +
              '<button class="mini-btn js-speak" title="朗读">🔊</button>' +
              '<button class="mini-btn js-edit" title="编辑">✎</button>' +
              '<button class="mini-btn js-del" title="删除">🗑</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  /** 释义池条目：不显示复习状态，提供「加入词库 / 认识 / 删除」 */
  function lexiconItemHTML(e) {
    return '' +
      '<article class="card-item lexicon-item" data-id="' + esc(e.id) + '">' +
        '<div class="card-body">' +
          '<div class="card-top">' +
            '<span class="card-level lexicon-tag">释义池</span>' +
            '<span class="card-status">' + (e.known ? '已认识' : '点词可查') + '</span>' +
          '</div>' +
          '<h3 class="card-front">' + esc(e.front) + '</h3>' +
          '<p class="card-back">' + esc(e.back) + '</p>' +
          (e.meanings && e.meanings.length ? '<p class="card-extra lexicon-other">＋ 另义：' + esc(e.meanings.join('；')) + '</p>' : '') +
          (e.extra ? '<p class="card-extra">🔤 ' + esc(e.extra) + '</p>' : '') +
          '<div class="card-meta">' +
            '<span class="meta-time">' + (e.source === 'smart' ? '智能识别' : '手动添加') + '</span>' +
            '<div class="meta-actions">' +
              '<button class="mini-btn js-speak" title="朗读">🔊</button>' +
              '<button class="mini-btn js-lex-add" title="加入词库" style="color:var(--accent);font-weight:700">＋</button>' +
              '<button class="mini-btn js-lex-known" title="标记认识">' + (e.known ? '↺' : '✓') + '</button>' +
              '<button class="mini-btn js-del" title="删除">🗑</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function bindList(container, mode) {
    container.querySelectorAll('.card-item').forEach((item) => {
      const id = item.dataset.id;
      const check = item.querySelector('.js-check');
      if (check) check.addEventListener('change', () => {
        if (check.checked) selected.add(id); else selected.delete(id);
        updateBatchBar();
      });
      item.querySelector('.js-speak').addEventListener('click', () => {
        const s = H.getSettings && H.getSettings();
        const entry = mode === 'lexicon'
          ? (H.getLexiconEntry && H.getLexiconEntry(id))
          : (H.getCard && H.getCard(id));
        if (entry) speak(entry.front, s && s.voiceURI);
      });
      const edit = item.querySelector('.js-edit');
      if (edit) edit.addEventListener('click', () => H.onEdit && H.onEdit(id));
      const add = item.querySelector('.js-lex-add');
      if (add) add.addEventListener('click', () => H.onLexiconAdd && H.onLexiconAdd(id));
      const known = item.querySelector('.js-lex-known');
      if (known) known.addEventListener('click', () => H.onLexiconKnown && H.onLexiconKnown(id));
      item.querySelector('.js-del').addEventListener('click', () =>
        mode === 'lexicon' ? (H.onLexiconDelete && H.onLexiconDelete(id)) : (H.onDelete && H.onDelete(id)));
    });
  }

  function renderWords(cards, emptyText, mode) {
    const list = $('wordList');
    if (!cards.length) {
      list.innerHTML = '<div class="list-empty">' + esc(emptyText || '还没有卡片') + '</div>';
      $('batchBar').hidden = true;
      return;
    }
    list.innerHTML = cards.map((c) => mode === 'lexicon' ? lexiconItemHTML(c) : cardItemHTML(c)).join('');
    bindList(list, mode);
  }

  /** v2.8：统计卡列表（待复习 / 今日新词），复用词库条目样式，不带批量勾选 */
  function renderPlanList(cards, emptyText) {
    const list = $('planList');
    if (!cards.length) {
      list.innerHTML = '<div class="list-empty">' + esc(emptyText || '暂时没有卡片') + '</div>';
      return;
    }
    list.innerHTML = cards.map((c) => cardItemHTML(c)).join('');
    bindList(list);
    list.querySelectorAll('.card-check').forEach((el) => { el.hidden = true; });
  }

  function renderRecent(cards) {
    const list = $('recentList');
    if (!cards.length) {
      list.innerHTML = '<div class="list-empty">还没有生词，点上面「添加新词」开始收集吧</div>';
      return;
    }
    list.innerHTML = cards.slice(0, 3).map((c) => cardItemHTML(c)).join('');
    bindList(list);
    list.querySelectorAll('.card-check').forEach((el) => { el.hidden = true; });
  }

  function updateBatchBar() {
    $('batchBar').hidden = selected.size === 0;
    $('batchCount').textContent = '已选 ' + selected.size + ' 项';
  }
  function clearSelection() { selected.clear(); updateBatchBar(); }
  function getSelected() { return Array.from(selected); }

  function setCard(card, queueInfo, isNew) {
    $('reviewCard').classList.remove('flipped');
    $('cardFront').hidden = false; $('cardBack').hidden = true;
    $('newbieTip').hidden = !isNew;
    $('reviewFront').textContent = card.front;
    $('reviewBack').textContent = card.back;
    $('reviewLevel').textContent = R.levelName(card.level);
    const echo = $('reviewFrontEcho');
    if (echo) echo.textContent = card.front;
    const extraBlock = $('reviewExtraBlock');
    if (extraBlock) {
      if (card.extra) { $('reviewExtra').textContent = card.extra; extraBlock.hidden = false; }
      else extraBlock.hidden = true;
    }
    const ctxBlock = $('reviewContextBlock');
    if (ctxBlock) {
      if (card.context) { $('reviewContext').textContent = card.context; ctxBlock.hidden = false; }
      else ctxBlock.hidden = true;
    }
    $('studySub').textContent = queueInfo || '看着词句回想，选一个熟练度。';
    const preview = R.previewNext(card);
    $('timeAgain').textContent = preview.again;
    $('timeGood').textContent = preview.good;
    $('timeEasy').textContent = preview.easy;
    $('btnEasy').hidden = !!isNew;
    $('reviewStage').hidden = false;
    $('reviewEmpty').hidden = true;
    $('frontFeedback').hidden = false;
    showNextButton(false);
  }

  /** 选了熟练度后自动翻到含义面 */
  function revealAnswer(grade) {
    if ($('cardFront').hidden === false) {
      $('cardFront').hidden = true; $('cardBack').hidden = false;
      $('frontFeedback').hidden = true;
      $('reviewCard').classList.add('flipped');
      showNextButton(true);
    }
  }

  function flipCard(autoSpeak, voiceURI) {
    const front = $('cardFront'), back = $('cardBack');
    if (front.hidden) {
      front.hidden = false; back.hidden = true;
      $('frontFeedback').hidden = false;
      $('reviewCard').classList.remove('flipped');
      showNextButton(false);
    } else {
      front.hidden = true; back.hidden = false;
      $('frontFeedback').hidden = true;
      $('reviewCard').classList.add('flipped');
      showNextButton(true);
      if (autoSpeak) {
        const card = H.getCurrentCard && H.getCurrentCard();
        if (card) speak(card.front, voiceURI);
      }
    }
  }
  function isFlipped() { return !$('cardBack').hidden; }
  function showNextButton(show) {
    // 控制整个操作栏（在卡片下方、固定在屏幕内），而不是卡片内的单个按钮
    $('reviewActions').hidden = !show;
    $('btnNextCard').hidden = false;
    $('btnFlipBack').hidden = false;
  }

  function showReviewEmpty(opts) {
    if (typeof opts === 'string') opts = { title: opts };
    opts = opts || {};
    $('reviewStage').hidden = true;
    $('reviewEmpty').hidden = false;
    $('reviewEmptyTitle').textContent = opts.title || '今天的复习完成啦';
    $('reviewEmptyDesc').textContent = opts.desc || '暂时没有到期卡片，去添加几个新词吧。';
    $('reviewEmptyEmoji').textContent = opts.emoji || '🎉';
    // 本轮学习统计
    if (opts.doneCount > 0) {
      $('sessionSummary').hidden = false;
      $('sessionDoneCount').textContent = opts.doneCount;
    } else $('sessionSummary').hidden = true;
    // v3.3：两个继续按钮 —— 继续复习 / 继续学新词（二选一，均不限量）
    $('btnContinueStudy').hidden = !opts.showContinue;
    if (opts.continueText) $('btnContinueStudy').textContent = opts.continueText;
    const btnNew = $('btnContinueNewWords');
    if (btnNew) {
      btnNew.hidden = !opts.showContinueNew;
      if (opts.continueNewText) btnNew.textContent = opts.continueNewText;
    }
    // v3.4：只在「今日新词与复习已完成」页显示今日已学单词入口
    const btnLearned = $('btnTodayLearned');
    if (btnLearned) {
      btnLearned.hidden = !opts.showTodayLearned;
      if (opts.todayLearnedText) btnLearned.textContent = opts.todayLearnedText;
    }
  }

  /** v3.5：今日已学单词弹窗 —— 今日新词 / 今日复习，列出单词、含义、语法说明；标题带总数 */
  function showTodayLearned(groups) {
    groups = groups || {};
    const newCards = Array.isArray(groups.newCards) ? groups.newCards : [];
    const reviewCards = Array.isArray(groups.reviewCards) ? groups.reviewCards : [];
    const ids = {};
    newCards.concat(reviewCards).forEach((c) => { ids[c.id] = 1; });
    const total = Object.keys(ids).length;
    $('todayLearnedTitle').textContent = '今日已学单词（' + total + '）';
    // v3.9：顶部概要 —— 新词与复习数量一眼可见
    const summary = '<div class="today-summary">今日新学 <b>' + newCards.length +
      '</b> 个 · 今日复习 <b>' + reviewCards.length + '</b> 个</div>';
    const line = (label, value) => '<div class="today-line"><b>' + label + '：</b>' +
      (value ? esc(value) : '<span class="muted">—</span>') + '</div>';
    const item = (c, i) => {
      const meanings = Array.isArray(c.meanings) ? c.meanings.filter(Boolean) : [];
      const meaning = String(c.back || '') + (meanings.length ? '（另义：' + meanings.join('；') + '）' : '');
      let html = '<div class="today-item"><div class="today-word">' + (i + 1) + '. ' + esc(c.front) + '</div>';
      html += line('含义', meaning);
      html += line('语法说明', c.extra);
      if (c.context) html += line('例句 / 语境', c.context);
      return html + '</div>';
    };
    const group = (title, list) => '<div class="today-group"><div class="today-group-head">' + title +
      '<span>' + list.length + ' 个</span></div>' +
      (list.length ? list.map(item).join('') : '<div class="today-empty">今天这类还没有学习记录</div>') + '</div>';
    $('todayLearnedList').innerHTML = summary + group('今日新词', newCards) + group('今日复习', reviewCards);
    openModal('modalTodayLearned');
  }

  function openEditor(card) {
    $('editorTitle').textContent = card ? '编辑卡片' : '添加新词';
    $('fieldFront').value = card ? card.front : '';
    $('fieldBack').value = card ? card.back : '';
    $('fieldExtra').value = card ? (card.extra || '') : '';
    $('fieldContext').value = card ? card.context : '';
    $('pasteHint').hidden = true;
    openModal('modalEditor');
    setTimeout(() => $('fieldFront').focus(), 100);
  }
  function getEditorValues() {
    return {
      front: $('fieldFront').value.trim(),
      back: $('fieldBack').value.trim(),
      extra: $('fieldExtra').value.trim(),
      context: $('fieldContext').value.trim()
    };
  }
  function openLimit(value) { $('limitInput').value = value || 0; openModal('modalLimit'); }

  /* ---------- 语音 ---------- */
  const LANG_LABELS = {
    'zh-CN': '中文', 'en-US': '英语(美)', 'en-GB': '英语(英)',
    'es-ES': '西语(西班牙)', 'es-MX': '西语(拉美)', 'fr-FR': '法语',
    'de-DE': '德语', 'ja-JP': '日语', 'ko-KR': '韩语'
  };
  const SAMPLE_TEXT = {
    'zh-CN': '你好，今天天气不错。',
    'en-US': 'Hello, how are you today?', 'en-GB': 'Hello, how are you today?',
    'es-ES': 'Hola, ¿cómo estás hoy?', 'es-MX': 'Hola, ¿cómo estás hoy?',
    'fr-FR': 'Bonjour, comment ça va ?', 'de-DE': 'Hallo, wie geht es dir?',
    'ja-JP': 'こんにちは、今日はいい天気ですね。', 'ko-KR': '안녕하세요, 오늘 날씨가 좋네요.'
  };

  function currentLang() {
    const s = H && H.getSettings && H.getSettings();
    return (s && s.speechLang) || 'zh-CN';
  }
  function langPrefix(lang) { return (lang || '').split('-')[0].toLowerCase(); }
  function voiceScore(v) {
    const n = (v.name || '').toLowerCase();
    let s = 0;
    if (/premium|neural|enhanced|高级|优化/.test(n)) s += 3;
    if (v.localService) s += 1;
    return s;
  }
  function pickVoice(lang, voiceURI) {
    if (voiceURI) {
      const v = voices.find((x) => x.voiceURI === voiceURI);
      if (v) return v;
    }
    // 先精确匹配完整语言标签（es-MX 优先于 es-ES），再退而求其次按前缀匹配
    const target = (lang || '').toLowerCase();
    const exact = voices.filter((v) => (v.lang || '').toLowerCase() === target);
    if (exact.length) {
      exact.sort((a, b) => voiceScore(b) - voiceScore(a));
      return exact[0];
    }
    const p = langPrefix(lang);
    const matches = voices.filter((v) => langPrefix(v.lang) === p);
    if (!matches.length) return null;
    matches.sort((a, b) => voiceScore(b) - voiceScore(a));
    return matches[0];
  }
  function updateVoiceHint() {
    const hint = $('voiceHint');
    if (!hint) return;
    const lang = currentLang();
    const has = voices.some((v) => langPrefix(v.lang) === langPrefix(lang));
    if (has) { hint.hidden = true; return; }
    hint.hidden = false;
    hint.textContent = '语音库里暂时没有「' + (LANG_LABELS[lang] || lang) + '」声音。iPhone 请到「设置 → 辅助功能 → 朗读内容 → 声音」下载对应语言后再回来刷新页面。';
  }
  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    voices = window.speechSynthesis.getVoices() || [];
    const select = $('settingVoice');
    if (!select) return;
    const current = select.value;
    const p = langPrefix(currentLang());
    const primary = voices.filter((v) => langPrefix(v.lang) === p);
    const others = voices.filter((v) => langPrefix(v.lang) !== p);
    const opt = (v) => '<option value="' + esc(v.voiceURI) + '">' + esc(v.name) + ' (' + esc(v.lang) + ')</option>';
    select.innerHTML = '<option value="">自动选择（按发音语言）</option>' +
      (primary.length ? '<optgroup label="当前语言">' + primary.map(opt).join('') + '</optgroup>' : '') +
      (others.length ? '<optgroup label="其他语言">' + others.map(opt).join('') + '</optgroup>' : '');
    if (current) select.value = current;
    updateVoiceHint();
  }
  function speak(text, voiceURI) {
    if (!('speechSynthesis' in window)) { toast('当前浏览器不支持语音朗读'); return; }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const lang = currentLang();
      const voice = pickVoice(lang, voiceURI);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      else u.lang = lang; // 关键修复：按所选语言朗读，不再写死 zh-CN
      u.rate = 0.92;
      window.speechSynthesis.speak(u);
    } catch (e) { toast('朗读失败：' + e.message); }
  }

  function fillSettings(s) {
    $('settingLimit').value = s.dailyLimit || 0;
    $('settingAutoSpeak').checked = !!s.autoSpeak;
    if ($('settingLang')) $('settingLang').value = s.speechLang || 'zh-CN';
    loadVoices();
    $('settingVoice').value = s.voiceURI || '';
    updateVoiceHint();
    if ($('trySpeakLabel')) $('trySpeakLabel').textContent = '按当前语言读一句' + (LANG_LABELS[s.speechLang || 'zh-CN'] || '') + '例句';
    $('backupNote').textContent = s.lastBackupAt
      ? '上次备份：' + new Date(s.lastBackupAt).toLocaleString('zh-CN')
      : '尚未备份过，建议现在导出一份。';
  }
  function setTheme(theme) { document.body.classList.toggle('dark', theme === 'dark'); }

  /* ---------- 事件 ---------- */
  function init(handlers) {
    H = handlers || {};

    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.closest('.modal').id));
    });
    $('btnConfirmOk').addEventListener('click', () => {
      closeModal('modalConfirm');
      if (confirmCb) { const cb = confirmCb; confirmCb = null; cb(); }
    });

    document.querySelectorAll('[data-go]').forEach((el) => {
      el.addEventListener('click', () => H.onNav && H.onNav(el.dataset.go));
    });
    document.querySelectorAll('[data-stat]').forEach((el) => {
      el.addEventListener('click', () => H.onStat && H.onStat(el.dataset.stat));
    });

    $('heroStartBtn').addEventListener('click', () => H.onNav && H.onNav('study'));
    $('quickAdd').addEventListener('click', () => { clearSelection(); openEditor(null); });
    // v3.3：主页快捷入口「开始复习」改为「智能识别」
    $('quickSmart').addEventListener('click', () => { if (window.ShiciSmartImport) window.ShiciSmartImport.open(); });
    // v2.8：计划列表页
    const planBack = $('planBackBtn');
    if (planBack) planBack.addEventListener('click', () => H.onNav && H.onNav('home'));
    const planStart = $('planStartBtn');
    if (planStart) planStart.addEventListener('click', () => H.startPlanNew && H.startPlanNew());
    $('addWordBtn').addEventListener('click', () => { clearSelection(); openEditor(null); });
    $('btnAddFromEmpty').addEventListener('click', () => openEditor(null));
    $('helpBtn').addEventListener('click', () => openModal('modalHelp'));
    $('studyLimitBtn').addEventListener('click', () => {
      const s = H.getSettings && H.getSettings();
      openLimit(s ? s.dailyLimit : 0);
    });
    $('limitMinus').addEventListener('click', () => { $('limitInput').value = Math.max(0, (parseInt($('limitInput').value, 10) || 0) - 5); });
    $('limitPlus').addEventListener('click', () => { $('limitInput').value = (parseInt($('limitInput').value, 10) || 0) + 5; });
    $('btnSaveLimit').addEventListener('click', () => {
      const v = Math.max(0, parseInt($('limitInput').value, 10) || 0);
      closeModal('modalLimit');
      H.onSettingChange && H.onSettingChange('dailyLimit', v);
    });

    $('editorForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = getEditorValues();
      if (!v.front || !v.back) { toast('单词和含义都要填写哦'); return; }
      H.onSubmit && H.onSubmit(v);
    });

    function detectPaste() {
      const val = $('fieldFront').value;
      const m = val.match(/^(.{1,80}?)[\s]*[:：\-\—–]\s*(.{1,200})$/);
      if (m && /[\u4e00-\u9fa5]/.test(m[2]) && !$('fieldBack').value.trim()) {
        $('pasteHint').hidden = false;
        detectPaste.parts = [m[1].trim(), m[2].trim()];
      } else { $('pasteHint').hidden = true; }
    }
    $('fieldFront').addEventListener('input', detectPaste);
    $('btnApplyPaste').addEventListener('click', () => {
      if (detectPaste.parts) {
        $('fieldFront').value = detectPaste.parts[0];
        $('fieldBack').value = detectPaste.parts[1];
        $('pasteHint').hidden = true;
      }
    });

    $('btnBatchDelete').addEventListener('click', () => H.onBatchDelete && H.onBatchDelete(getSelected()));
    $('btnBatchMastered').addEventListener('click', () => H.onBatchMastered && H.onBatchMastered(getSelected()));
    $('btnBatchCancel').addEventListener('click', () => { clearSelection(); H.onRefreshList && H.onRefreshList(); });
    $('searchWords').addEventListener('input', (e) => H.onSearch && H.onSearch(e.target.value));
    $('filterWords').addEventListener('change', (e) => H.onFilter && H.onFilter(e.target.value));
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
        H.onTab && H.onTab(tab.dataset.tab);
      });
    });

    $('cardFront').addEventListener('click', (e) => {
      if (e.target.closest('.feedback-btn') || e.target.closest('.speak-btn') || e.target.closest('.card-edit-btn')) return;
      if (H.onFlip) H.onFlip();
    });
    // v3.7：学习卡片上的「编辑」按钮 —— 复用添加/编辑弹窗，编辑当前卡片
    const btnEditReview = $('btnEditReview');
    if (btnEditReview) btnEditReview.addEventListener('click', (e) => {
      e.stopPropagation();
      if (H.onEditReview) H.onEditReview();
    });
    $('btnFlipBack').addEventListener('click', () => flipCard(false));
    $('btnNextCard').addEventListener('click', () => H.onNext && H.onNext());
    $('btnSpeakReview').addEventListener('click', (e) => {
      e.stopPropagation();
      const card = H.getCurrentCard && H.getCurrentCard();
      const s = H.getSettings && H.getSettings();
      if (card) speak(card.front, s && s.voiceURI);
    });
    document.querySelectorAll('#frontFeedback .feedback-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (H.onFeedback) H.onFeedback(btn.dataset.grade);
        revealAnswer(btn.dataset.grade);
      });
    });
    $('btnContinueStudy').addEventListener('click', () => H.onContinue && H.onContinue());
    const btnContinueNewWords = $('btnContinueNewWords');
    if (btnContinueNewWords) btnContinueNewWords.addEventListener('click', () => H.onContinueNewWords && H.onContinueNewWords());
    const btnTodayLearned = $('btnTodayLearned');
    if (btnTodayLearned) btnTodayLearned.addEventListener('click', () => H.onShowTodayLearned && H.onShowTodayLearned());
    $('btnBackHome').addEventListener('click', () => H.onNav && H.onNav('home'));

    $('settingLimit').addEventListener('change', (e) => H.onSettingChange && H.onSettingChange('dailyLimit', Math.max(0, parseInt(e.target.value, 10) || 0)));
    $('settingAutoSpeak').addEventListener('change', (e) => H.onSettingChange && H.onSettingChange('autoSpeak', e.target.checked));
    $('settingLang').addEventListener('change', (e) => {
      H.onSettingChange && H.onSettingChange('speechLang', e.target.value);
      loadVoices();
      $('settingVoice').value = '';
      if ($('trySpeakLabel')) $('trySpeakLabel').textContent = '按当前语言读一句' + (LANG_LABELS[e.target.value] || '') + '例句';
      const s = H.getSettings && H.getSettings();
      speak(SAMPLE_TEXT[e.target.value] || SAMPLE_TEXT['zh-CN'], s && s.voiceURI);
    });
    $('settingVoice').addEventListener('change', (e) => {
      H.onSettingChange && H.onSettingChange('voiceURI', e.target.value);
      const s = H.getSettings && H.getSettings();
      const lang = (s && s.speechLang) || 'zh-CN';
      speak(SAMPLE_TEXT[lang] || SAMPLE_TEXT['zh-CN'], e.target.value);
    });
    $('btnTrySpeak').addEventListener('click', () => {
      const s = H.getSettings && H.getSettings();
      const lang = (s && s.speechLang) || 'zh-CN';
      speak(SAMPLE_TEXT[lang] || SAMPLE_TEXT['zh-CN'], s && s.voiceURI);
    });
    $('btnImportTable').addEventListener('click', () => {
      $('fileImportTable').value = '';
      $('importPaste').value = '';
      $('importPreview').hidden = true;
      $('importPreview').innerHTML = '';
      openModal('modalImportTable');
    });
    $('btnDoImport').addEventListener('click', () => {
      const cards = $('importPreview')._cards;
      if (cards && cards.length) H.onImportCards && H.onImportCards(cards);
      else toast('请先选择文件或粘贴表格内容');
    });
    $('fileImportTable').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      $('importPaste').value = '';
      window.ShiciImporter.parseFile(file).then((rows) => {
        const cards = window.ShiciImporter.rowsToCards(rows);
        showImportPreview(cards);
      }).catch((err) => toast('读取失败：' + (err.message || err)));
    });
    $('importPaste').addEventListener('input', () => {
      if ($('importPaste').value.trim()) {
        const rows = window.ShiciImporter.parsePaste($('importPaste').value);
        showImportPreview(window.ShiciImporter.rowsToCards(rows));
      } else { $('importPreview').hidden = true; }
    });
    $('btnExport').addEventListener('click', () => H.onExport && H.onExport());
    $('btnImport').addEventListener('click', () => $('fileImport').click());
    $('fileImport').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) H.onImport && H.onImport(file);
      e.target.value = '';
    });
    $('btnClearAll').addEventListener('click', () => H.onClearAll && H.onClearAll());

    if ('speechSynthesis' in window) {
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }

    document.addEventListener('keydown', (e) => {
      if (document.querySelector('.modal:not([hidden])')) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if ($('page-study').classList.contains('active') && !$('reviewStage').hidden) {
        const gradeMap = { '1': 'again', '2': 'good', '3': 'easy' };
        if (!isFlipped() && gradeMap[e.key]) {
          e.preventDefault();
          const s = H.getSettings && H.getSettings();
          const grade = gradeMap[e.key];
          if (grade === 'easy' && $('btnEasy').hidden) return;
          H.onFeedback && H.onFeedback(grade);
          revealAnswer(grade);
        } else if (isFlipped() && (e.code === 'Space' || e.code === 'Enter')) {
          e.preventDefault();
          if (!$('reviewActions').hidden) H.onNext && H.onNext();
          else flipCard(false);
        }
      }
    });
  }

  return {
    init, $, toast, closeModal, openModal, confirm, switchPage, updateStats, setWordTab,
    renderWords, renderRecent, renderPlanList, updateBatchBar, clearSelection, getSelected,
    setCard, flipCard, revealAnswer, isFlipped, showNextButton, showReviewEmpty, showTodayLearned, openEditor, openLimit, getEditorValues,
    showImportPreview, loadVoices, speak, fillSettings, setTheme, esc
  };
})();
