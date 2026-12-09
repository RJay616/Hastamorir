/* 拾词 · 随机测试：从已学过的词里抽题，中外互译，自评正确率 */
window.ShiciTest = (function () {
  'use strict';

  const U = window.ShiciUI;
  const R = window.ShiciReview;
  const $ = (id) => document.getElementById(id);
  let H = {};
  let pool = [];        // 候选项：{ key, front, back, extra, context, label }
  let questions = [];   // 本轮题目
  let index = 0;
  let right = 0;
  let wrong = 0;
  let revealed = false;
  let wrongItems = [];

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /** 按出题范围收集候选：已学过 / 已记住 / 标记认识 */
  function buildPool() {
    const cards = H.getCards ? H.getCards() : [];
    const lexicon = H.getLexicon ? H.getLexicon() : [];
    const useLearned = $('scopeLearned').checked;
    const useMastered = $('scopeMastered').checked;
    const useKnown = $('scopeKnown').checked;
    const out = [];
    const seen = new Set();
    const add = (item) => {
      const k = window.ShiciStorage.phraseKey(item.front);
      if (!k || seen.has(k)) return;
      seen.add(k);
      out.push(item);
    };

    cards.forEach((c) => {
      const learned = !!c.firstStudiedAt;
      const mastered = R.isMastered(c);
      if ((useLearned && learned && !mastered) || (useMastered && mastered)) {
        add({ front: c.front, back: c.back, extra: c.extra || '', context: c.context || '' });
      }
    });
    if (useKnown) {
      lexicon.forEach((e) => {
        if (e.known) add({ front: e.front, back: e.back, extra: e.extra || '', context: '' });
      });
    }
    return out;
  }

  function refreshPoolInfo(quiet) {
    pool = buildPool();
    const btn = $('btnStartTest');
    if (pool.length === 0) {
      $('testPoolInfo').textContent = '当前可选 0 题 · 默认考「已学过」的词。可勾选「已记住 / 标记认识」，或先去学习页学几个词再来。';
      // 不再禁用按钮：禁用后点击毫无反应，用户会以为按钮坏了。保留可点，点击时给出明确引导。
      btn.disabled = false;
      btn.classList.add('btn-idle');
      btn.textContent = '开始测试 →';
    } else {
      $('testPoolInfo').textContent = '当前可选 ' + pool.length + ' 题';
      btn.disabled = false;
      btn.classList.remove('btn-idle');
      btn.textContent = '开始测试 →';
    }
  }

  function start() {
    refreshPoolInfo(true);
    if (!pool.length) {
      // 兜底：若「已学过」范围为空但词库里有词，提示用户放宽范围；否则引导去学习
      const cards = H.getCards ? H.getCards() : [];
      const lexicon = H.getLexicon ? H.getLexicon() : [];
      const knownCount = lexicon.filter((e) => e.known).length;
      const msg = knownCount > 0
        ? '还没有「已学过」的题，请勾选下方「标记认识」后再开始'
        : (cards.length
          ? '还没有「已学过」的题，请先去学习页学几个词，或勾选「标记认识」'
          : '词库还是空的，请先添加几个词句再来测试');
      U.toast(msg);
      return;
    }
    const n = Math.max(1, Math.min(500, parseInt($('testCount').value, 10) || 20));
    questions = shuffle(pool).slice(0, n).map((item) => {
      const dir = $('testDirection').value;
      const mode = dir === 'random' ? (Math.random() < 0.5 ? 'toCn' : 'toForeign') : dir;
      return Object.assign({}, item, { mode });
    });
    index = 0; right = 0; wrong = 0; wrongItems = [];
    // v3.6：进入专注答题页 —— 收起设置区，答题卡成为当前页主体（像学习卡片那样）
    $('testSetup').hidden = true;
    $('testResult').hidden = true;
    $('testStage').hidden = false;
    showQuestion();
  }

  function showQuestion() {
    const q = questions[index];
    if (!q) return finish();
    revealed = false;
    $('testProgress').textContent = '第 ' + (index + 1) + ' / ' + questions.length + ' 题';
    $('testScore').textContent = '✓ ' + right + ' · ✕ ' + wrong;
    const toCn = q.mode === 'toCn';
    $('testQLabel').textContent = toCn ? '这个词/句子是什么意思？' : '这个中文对应哪个词/句子？';
    $('testQuestion').textContent = toCn ? q.front : q.back;
    $('btnShowAnswer').hidden = false;
    $('testAnswer').hidden = true;
    $('testGradeActions').hidden = true;
    $('testNextAction').hidden = true;
  }

  function reveal() {
    if (revealed) return;
    revealed = true;
    const q = questions[index];
    const toCn = q.mode === 'toCn';
    $('testAnswerText').textContent = toCn ? q.back : q.front;
    const extra = $('testAnswerExtra');
    if (q.extra) { extra.textContent = '🔤 ' + q.extra; extra.hidden = false; } else extra.hidden = true;
    const ctx = $('testAnswerContext');
    if (q.context) { ctx.textContent = '📎 ' + q.context; ctx.hidden = false; } else ctx.hidden = true;
    $('testAnswer').hidden = false;
    $('btnShowAnswer').hidden = true;
    $('testGradeActions').hidden = false;
  }

  function grade(ok) {
    const q = questions[index];
    if (ok) right++;
    else { wrong++; wrongItems.push(q); }
    $('testScore').textContent = '✓ ' + right + ' · ✕ ' + wrong;
    $('testGradeActions').hidden = true;
    $('testNextAction').hidden = false;
  }

  function next() {
    index++;
    if (index >= questions.length) finish();
    else showQuestion();
  }

  function finish() {
    $('testStage').hidden = true;
    $('testResult').hidden = false;
    const total = right + wrong;
    const pct = total ? Math.round(right / total * 100) : 0;
    $('testResultEmoji').textContent = pct >= 90 ? '🏆' : pct >= 60 ? '👍' : '💪';
    $('testResultTitle').textContent = '测试完成：' + pct + '%';
    $('testResultDesc').textContent = '共 ' + total + ' 题，答对 ' + right + ' 题，答错 ' + wrong + ' 题。';
    const box = $('testWrongList');
    if (wrongItems.length) {
      box.hidden = false;
      box.innerHTML = '<div class="test-wrong-head">错题回顾（' + wrongItems.length + '）</div>' +
        wrongItems.map((q) => '<div class="test-wrong-row"><b>' + U.esc(q.front) + '</b><span>' + U.esc(q.back) + '</span></div>').join('');
    } else box.hidden = true;
  }

  function quit() {
    $('testStage').hidden = true;
    $('testResult').hidden = true;
    $('testSetup').hidden = false; // v3.6：退出后恢复设置区
    refreshPoolInfo();
  }

  function init(handlers) {
    H = handlers || {};
    $('btnStartTest').addEventListener('click', start);
    $('btnShowAnswer').addEventListener('click', reveal);
    $('btnTestRight').addEventListener('click', () => grade(true));
    $('btnTestWrong').addEventListener('click', () => grade(false));
    $('btnTestNext').addEventListener('click', next);
    $('btnTestQuit').addEventListener('click', quit);
    $('btnTestAgain').addEventListener('click', start);
    $('btnTestBack').addEventListener('click', quit);
    ['scopeLearned', 'scopeMastered', 'scopeKnown'].forEach((id) => {
      $(id).addEventListener('change', refreshPoolInfo);
    });
    $('testCount').addEventListener('input', refreshPoolInfo);
  }

  return { init, refreshPoolInfo, start };
})();
