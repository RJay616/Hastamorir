/* 拾词 · UI 层：DOM 渲染、弹窗、语音合成 */
window.ShiciUI = (function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const R = window.ShiciReview;
  let H = {};          // 事件回调
  let confirmCb = null;
  let voices = [];
  let selected = new Set();

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function toast(msg, type) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast' + (type ? ' toast-' + type : '');
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, 2600);
  }

  function closeModal(id) {
    $(id).hidden = true;
  }

  function openModal(id) {
    $(id).hidden = false;
  }

  function confirm(title, message, onOk) {
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    confirmCb = onOk;
    openModal('modalConfirm');
  }

  function switchView(name) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.dataset.view === name));
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.target === name));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function updateStats(queue, cards) {
    $('statDue').textContent = queue ? queue.count : 0;
    $('statNewToday').textContent = queue ? queue.todayNewCount : 0;
    $('statLimit').textContent = queue && queue.limit > 0 ? queue.limit : '∞';
    const badge = $('navBadge');
    const count = queue ? queue.count : 0;
    badge.textContent = count > 99 ? '99+' : count;
    badge.hidden = count === 0;
  }

  function statusText(c) {
    if (R.isNew(c)) return '新词';
    if (c.shortReviewAt > Date.now()) return '短间隔复习';
    if (c.nextReview <= Date.now()) return '已到期';
    return R.formatDate(c.nextReview) + '复习';
  }

  function cardItemHTML(c, opts) {
    opts = opts || {};
    const due = R.isDue(c);
    const statusClass = due ? 'due' : '';
    const checked = selected.has(c.id) ? 'checked' : '';
    return '' +
      '<article class="card-item" data-id="' + esc(c.id) + '">' +
        '<label class="card-check" aria-label="选择"><input type="checkbox" class="js-check" ' + checked + '></label>' +
        '<div class="card-body">' +
          '<div class="card-top">' +
            '<span class="card-level ' + (c.level === 5 ? 'mastered' : 'lv' + c.level) + '">' + R.levelName(c.level) + '</span>' +
            '<span class="card-status ' + statusClass + '">' + statusText(c) + '</span>' +
          '</div>' +
          '<h3 class="card-front">' + esc(c.front) + '</h3>' +
          '<p class="card-back">' + esc(c.back) + '</p>' +
          (c.context ? '<p class="card-context">📎 ' + esc(c.context) + '</p>' : '') +
          '<div class="card-meta">' +
            '<span class="meta-time">' + (R.isNew(c) ? '尚未学习' : '下次：' + R.formatDate(c.nextReview)) + '</span>' +
            '<div class="meta-actions">' +
              '<button class="mini-btn js-speak" title="朗读" aria-label="朗读">🔊</button>' +
              '<button class="mini-btn js-edit" title="编辑" aria-label="编辑">✎</button>' +
              '<button class="mini-btn js-del" title="删除" aria-label="删除">🗑</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function bindListEvents(container) {
    container.querySelectorAll('.card-item').forEach((item) => {
      const id = item.dataset.id;
      const check = item.querySelector('.js-check');
      check.addEventListener('change', () => {
        if (check.checked) selected.add(id); else selected.delete(id);
        updateBatchBar();
      });
      item.querySelector('.js-speak').addEventListener('click', () => {
        const card = H.getCard && H.getCard(id);
        if (card) speak(card.front);
      });
      item.querySelector('.js-edit').addEventListener('click', () => H.onEdit && H.onEdit(id));
      item.querySelector('.js-del').addEventListener('click', () => H.onDelete && H.onDelete(id));
    });
  }

  function renderPendingList(cards) {
    const list = $('pendingList');
    if (!cards.length) {
      list.innerHTML = '<div class="empty-state small"><div class="empty-emoji">📭</div><h3>这里空空的</h3><p>点右下角 ＋ 添加第一个生词吧</p></div>';
      return;
    }
    list.innerHTML = cards.map((c) => cardItemHTML(c)).join('');
    bindListEvents(list);
  }

  function renderMasteredList(cards) {
    const list = $('masteredList');
    if (!cards.length) {
      list.innerHTML = '<div class="empty-state small"><div class="empty-emoji">🌱</div><h3>还没有已记住的词</h3><p>坚持复习，Lv.5 的卡片会自动来到这里</p></div>';
      return;
    }
    list.innerHTML = cards.map((c) => cardItemHTML(c)).join('');
    bindListEvents(list);
  }

  function updateBatchBar() {
    const bar = $('batchBar');
    bar.hidden = selected.size === 0;
    $('batchCount').textContent = '已选 ' + selected.size + ' 项';
  }

  function clearSelection() {
    selected.clear();
    updateBatchBar();
  }

  function getSelected() { return Array.from(selected); }

  function setCard(card, queueInfo, isNew) {
    $('reviewCard').classList.remove('flipped');
    $('cardFront').hidden = false;
    $('cardBack').hidden = true;
    $('reviewControls').hidden = true;
    $('newbieTip').hidden = !isNew;
    $('reviewFront').textContent = card.front;
    $('reviewBack').textContent = card.back;
    $('reviewLevel').textContent = R.levelName(card.level);
    const ctx = $('reviewContext');
    if (card.context) { ctx.textContent = '📎 ' + card.context; ctx.hidden = false; }
    else ctx.hidden = true;
    $('queueInfo').textContent = queueInfo || '';
    const preview = R.previewNext(card);
    $('timeAgain').textContent = preview.again;
    $('timeGood').textContent = preview.good;
    $('timeEasy').textContent = preview.easy;
    $('btnEasy').hidden = !!isNew;
    $('reviewStage').hidden = false;
    $('reviewEmpty').hidden = true;
  }

  function flipCard(autoSpeak, voiceURI) {
    const front = $('cardFront');
    const back = $('cardBack');
    if (front.hidden) {
      front.hidden = false; back.hidden = true;
      $('reviewCard').classList.remove('flipped');
      $('reviewControls').hidden = true;
    } else {
      front.hidden = true; back.hidden = false;
      $('reviewCard').classList.add('flipped');
      $('reviewControls').hidden = false;
      if (autoSpeak) {
        const card = H.getCurrentCard && H.getCurrentCard();
        if (card) speak(card.front, voiceURI);
      }
    }
  }

  function isFlipped() { return !$('cardBack').hidden; }

  function showReviewEmpty(desc, showContinue) {
    $('reviewStage').hidden = true;
    $('reviewEmpty').hidden = false;
    $('reviewEmptyDesc').textContent = desc || '暂时没有到期卡片，去添加几个新词吧。';
    $('btnContinueStudy').hidden = !showContinue;
  }

  function openEditor(card) {
    $('editorTitle').textContent = card ? '编辑卡片' : '添加新词';
    $('fieldFront').value = card ? card.front : '';
    $('fieldBack').value = card ? card.back : '';
    $('fieldContext').value = card ? card.context : '';
    $('pasteHint').hidden = true;
    openModal('modalEditor');
    setTimeout(() => $('fieldFront').focus(), 100);
  }

  function getEditorValues() {
    return {
      front: $('fieldFront').value.trim(),
      back: $('fieldBack').value.trim(),
      context: $('fieldContext').value.trim()
    };
  }

  /* ---------- 语音合成 ---------- */
  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    voices = window.speechSynthesis.getVoices() || [];
    const select = $('settingVoice');
    const current = select.value;
    const zh = voices.filter((v) => /^zh/i.test(v.lang));
    const others = voices.filter((v) => !/^zh/i.test(v.lang));
    const ordered = zh.concat(others);
    select.innerHTML = '<option value="">系统默认</option>' + ordered.map((v) =>
      '<option value="' + esc(v.voiceURI) + '">' + esc(v.name) + ' (' + esc(v.lang) + ')</option>'
    ).join('');
    if (current) select.value = current;
  }

  function speak(text, voiceURI) {
    if (!('speechSynthesis' in window)) { toast('当前浏览器不支持语音朗读'); return; }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const voice = voices.find((v) => v.voiceURI === voiceURI);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      else u.lang = 'zh-CN';
      u.rate = 0.92;
      window.speechSynthesis.speak(u);
    } catch (e) {
      toast('朗读失败：' + e.message);
    }
  }

  function fillSettings(s) {
    $('settingLimit').value = s.dailyLimit || 0;
    $('settingAutoSpeak').checked = !!s.autoSpeak;
    loadVoices();
    $('settingVoice').value = s.voiceURI || '';
    $('backupNote').textContent = s.lastBackupAt
      ? '上次备份：' + new Date(s.lastBackupAt).toLocaleString('zh-CN')
      : '尚未备份过，建议现在导出一份。';
  }

  function setTheme(theme) {
    document.body.classList.toggle('dark', theme === 'dark');
  }

  /* ---------- 事件绑定 ---------- */
  function init(handlers) {
    H = handlers || {};

    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.closest('.modal').id));
    });

    $('btnConfirmOk').addEventListener('click', () => {
      closeModal('modalConfirm');
      if (confirmCb) { const cb = confirmCb; confirmCb = null; cb(); }
    });

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => H.onNav && H.onNav(btn.dataset.target));
    });

    $('btnAdd').addEventListener('click', () => { clearSelection(); openEditor(null); });
    $('btnAddFromEmpty').addEventListener('click', () => openEditor(null));

    $('editorForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = getEditorValues();
      if (!v.front || !v.back) { toast('单词和含义都要填写哦'); return; }
      H.onSubmit && H.onSubmit(v);
    });

    // 粘贴即识别（简化版）：形如 "word：释义" / "word - 释义"
    function detectPaste() {
      const val = $('fieldFront').value;
      const m = val.match(/^(.{1,80}?)[\s]*[:：\-\—–]\s*(.{1,200})$/);
      if (m && /[\u4e00-\u9fa5]/.test(m[2]) && !$('fieldBack').value.trim()) {
        $('pasteHint').hidden = false;
        detectPaste.parts = [m[1].trim(), m[2].trim()];
      } else {
        $('pasteHint').hidden = true;
      }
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
    $('btnBatchCancel').addEventListener('click', () => { clearSelection(); renderPendingList(H.getPending && H.getPending()); });
    $('searchPending').addEventListener('input', (e) => H.onSearchPending && H.onSearchPending(e.target.value));
    $('filterPending').addEventListener('change', (e) => H.onFilterPending && H.onFilterPending(e.target.value));
    $('searchMastered').addEventListener('input', (e) => H.onSearchMastered && H.onSearchMastered(e.target.value));

    $('cardFront').addEventListener('click', () => { if (H.onFlip) H.onFlip(); });
    $('btnFlipBack').addEventListener('click', () => flipCard(false));
    $('btnSpeakReview').addEventListener('click', (e) => {
      e.stopPropagation();
      const card = H.getCurrentCard && H.getCurrentCard();
      if (card) speak(card.front, H.getSettings && H.getSettings().voiceURI);
    });
    document.querySelectorAll('.feedback-btn').forEach((btn) => {
      btn.addEventListener('click', () => H.onFeedback && H.onFeedback(btn.dataset.grade));
    });
    $('btnContinueStudy').addEventListener('click', () => H.onContinue && H.onContinue());

    $('btnSettings').addEventListener('click', () => {
      if (H.onSettingsOpen) H.onSettingsOpen();
      openModal('modalSettings');
    });
    $('settingLimit').addEventListener('change', (e) => H.onSettingChange && H.onSettingChange('dailyLimit', Math.max(0, parseInt(e.target.value, 10) || 0)));
    $('settingAutoSpeak').addEventListener('change', (e) => H.onSettingChange && H.onSettingChange('autoSpeak', e.target.checked));
    $('settingVoice').addEventListener('change', (e) => {
      H.onSettingChange && H.onSettingChange('voiceURI', e.target.value);
      speak('你好', e.target.value);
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

    // 键盘快捷键（桌面端）
    document.addEventListener('keydown', (e) => {
      if (!$('modalEditor').hidden || !$('modalSettings').hidden || !$('modalConfirm').hidden) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (document.querySelector('#viewReview.active') && !$('reviewStage').hidden) {
        if (e.code === 'Space') { e.preventDefault(); if (!isFlipped()) { flipCard(H.getSettings && H.getSettings().autoSpeak, H.getSettings && H.getSettings().voiceURI); } }
        if (isFlipped() && ['1', '2', '3'].includes(e.key)) {
          H.onFeedback && H.onFeedback({ '1': 'again', '2': 'good', '3': 'easy' }[e.key]);
        }
      }
    });
  }

  return {
    init, $, toast, closeModal, openModal, confirm, switchView, updateStats,
    renderPendingList, renderMasteredList, updateBatchBar, clearSelection,
    setCard, flipCard, isFlipped, showReviewEmpty, openEditor, getEditorValues,
    loadVoices, speak, fillSettings, setTheme, esc
  };
})();
