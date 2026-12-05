/* 拾词 · 文章精读模块：文章列表/详情、逐句对照、点词注释、一键入库、本文单词定位 */
window.ShiciArticles = (function () {
  'use strict';

  const S = window.ShiciStorage;
  const U = window.ShiciUI;
  const $ = (id) => document.getElementById(id);

  let articles = [];
  let currentId = null;
  let H = {};
  let selectedWord = null;   // { text, key, sentenceId }
  let inputMode = 'annotation'; // 'annotation' | 'translation'

  function esc(s) { return U.esc(s); }

  function save() { S.saveArticles(articles); }
  function current() { return articles.find((a) => a.id === currentId); }

  function init(handlers) {
    H = handlers || {};
    articles = S.loadArticles();

    $('addArticleBtn').addEventListener('click', () => openEditor(null));
    $('articleBack').addEventListener('click', showList);
    $('articleEdit').addEventListener('click', () => openEditor(current()));
    $('articleAiDecode').addEventListener('click', openAiDecode);
    $('articleGrammarCopy').addEventListener('click', () => {
      const a = current(); if (!a || !a.grammar) return;
      copyText(a.grammar, null, '语法已复制');
    });
    $('btnCopyPrompt').addEventListener('click', () => {
      const box = $('aiPromptText');
      copyText(box.value, box, '提示词已复制，粘贴到 WorkBuddy 发送即可');
    });
    // v2.4：受限环境（预览面板 / iframe）里自动复制可能被拦截，给一个始终可用的全选入口
    $('btnSelectAll').addEventListener('click', () => {
      const box = $('aiPromptText');
      try {
        box.readOnly = false;
        box.focus({ preventScroll: true });
        box.select();
        if (box.setSelectionRange) box.setSelectionRange(0, box.value.length);
        box.scrollTop = 0;
      } catch (e) { /* 忽略 */ }
      const hint = $('aiCopyHint'); if (hint) hint.hidden = false;
      U.toast('已全选，请长按选择「拷贝」或按 Ctrl / ⌘ + C');
    });
    $('btnApplyAiResult').addEventListener('click', applyAiResult);
    $('articleShowWords').addEventListener('click', () => {
      const box = $('articleWordBank');
      box.hidden = !box.hidden;
      if (!box.hidden) renderWordBank();
    });
    $('articleWordBankClose').addEventListener('click', () => { $('articleWordBank').hidden = true; });

    $('articleForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const title = $('fieldArticleTitle').value.trim();
      const text = $('fieldArticleText').value.trim();
      if (!title || !text) { U.toast('标题和原文都要填写'); return; }
      const sentences = S.splitSentences(text).map((o) => ({ id: S.uid(), original: o }));
      const translationText = $('fieldArticleTranslation').value.trim();
      const grammar = $('fieldArticleGrammar').value.trim();
      const note = $('fieldArticleNote').value.trim();
      const now = Date.now();
      if (H.editingId) {
        articles = articles.map((a) => a.id === H.editingId
          ? Object.assign({}, a, { title, originalText: text, translationText, sentences, grammar, note, updatedAt: now }) : a);
        currentId = H.editingId;
        U.toast('文章已更新');
      } else {
        const article = S.normalizeArticle({ id: S.uid(), title, originalText: text, translationText, sentences, grammar, note, createdAt: now, updatedAt: now });
        articles.unshift(article);
        currentId = article.id;
        U.toast('文章已保存');
      }
      H.editingId = null;
      save();
      U.closeModal('modalArticleEditor');
      renderDetail();
    });

    // 选词浮层动作
    $('actAnnotate').addEventListener('click', () => {
      if (!selectedWord) return;
      const a = current(); if (!a) return;
      const existing = a.annotations[selectedWord.key];
      U.closeModal('modalWordAction');
      openWordInput('annotation', existing ? existing.meaning : '');
    });
    $('actTranslate').addEventListener('click', () => {
      const a = current(); if (!a) return;
      U.closeModal('modalWordAction');
      // v2.0：译文改为整段编辑，不再逐句对应
      openWordInput('translation', a.translationText || '');
    });
    $('articleTranslationEdit').addEventListener('click', () => {
      const a = current(); if (!a) return;
      openWordInput('translation', a.translationText || '');
    });
    $('actAddToWords').addEventListener('click', () => {
      if (!selectedWord) return;
      const a = current(); if (!a) return;
      const anno = a.annotations[selectedWord.key];
      const hit = selectedWord.hit || findMeaning(selectedWord.text);
      U.closeModal('modalWordAction');
      const meaning = (anno && anno.meaning) || (hit && hit.back);
      if (meaning) {
        H.onAddFromArticle && H.onAddFromArticle({
          front: selectedWord.text,
          back: meaning,
          extra: hit && hit.extra ? hit.extra : '',
          context: '《' + a.title + '》'
        });
      } else {
        H.onPrefillAdd && H.onPrefillAdd({
          front: selectedWord.text,
          context: '《' + a.title + '》'
        });
      }
    });
    $('actMarkKnown').addEventListener('click', () => {
      if (!selectedWord) return;
      const text = selectedWord.text;
      // v2.0：标记认识后保持浮层，方便继续操作
      if (H.onMarkKnown) H.onMarkKnown(text);
      if (selectedWord) selectWord(selectedWord.text, selectedWord.key, selectedWord.sentenceId);
    });
    $('actSpeakWord').addEventListener('click', () => {
      if (!selectedWord) return;
      const s = H.getSettings && H.getSettings();
      // v2.0：朗读后不关闭浮层，可连续点多读几遍
      U.speak(selectedWord.text, s && s.voiceURI);
    });
    $('actCopyWord').addEventListener('click', () => {
      if (!selectedWord) return;
      copyText(selectedWord.text);
    });

    $('wordInputForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = $('fieldWordInput').value.trim();
      if (!val) { U.toast('内容不能为空'); return; }
      const a = current(); if (!a) return;
      if (inputMode === 'annotation') {
        if (!selectedWord) return;
        a.annotations[selectedWord.key] = { meaning: val, createdAt: Date.now() };
        U.toast('注释已保存');
      } else {
        a.translationText = val;
        U.toast('译文已保存');
      }
      a.updatedAt = Date.now();
      save();
      U.closeModal('modalWordInput');
      renderDetail();
    });
  }

  function showList() {
    currentId = null;
    $('articleListView').hidden = false;
    $('articleDetail').hidden = true;
    renderList();
  }

  function renderList() {
    const list = $('articleList');
    if (!articles.length) {
      list.innerHTML = '<div class="list-empty">还没有文章，点右上「新建」粘贴一篇西语美文吧。</div>';
      return;
    }
    list.innerHTML = articles.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((a) => {
      const annoCount = Object.keys(a.annotations).length;
      return '<article class="article-item" data-id="' + esc(a.id) + '">' +
        '<div class="article-item-top"><b>' + esc(a.title) + '</b>' +
        '<button class="mini-btn js-article-del" title="删除">🗑</button></div>' +
        '<p class="article-item-sub">' + a.sentences.length + ' 句 · ' + annoCount + ' 条注释 · ' + new Date(a.updatedAt).toLocaleDateString('zh-CN') + '</p>' +
        '</article>';
    }).join('');
    list.querySelectorAll('.article-item').forEach((item) => {
      const id = item.dataset.id;
      item.addEventListener('click', (e) => {
        if (e.target.closest('.js-article-del')) return;
        currentId = id; renderDetail();
      });
      item.querySelector('.js-article-del').addEventListener('click', (e) => {
        e.stopPropagation();
        const article = articles.find((x) => x.id === id);
        U.confirm('删除文章', '确定删除《' + (article ? article.title : '') + '》吗？文章内的注释也会一并删除。', () => {
          articles = articles.filter((x) => x.id !== id);
          save(); renderList(); U.toast('文章已删除');
        });
      });
    });
  }

  function openEditor(article) {
    H.editingId = article ? article.id : null;
    $('articleEditorTitle').textContent = article ? '编辑文章' : '新建文章';
    $('fieldArticleTitle').value = article ? article.title : '';
    $('fieldArticleText').value = article ? article.sentences.map((s) => s.original).join('\n') : '';
    $('fieldArticleTranslation').value = article ? (article.translationText || '') : '';
    $('fieldArticleGrammar').value = article ? (article.grammar || '') : '';
    $('fieldArticleNote').value = article ? article.note : '';
    U.openModal('modalArticleEditor');
    setTimeout(() => $('fieldArticleTitle').focus(), 100);
  }

  function renderDetail() {
    const a = current();
    if (!a) { showList(); return; }
    $('articleListView').hidden = true;
    $('articleDetail').hidden = false;
    $('articleTitle').textContent = a.title;
    const annoCount = Object.keys(a.annotations).length;
    $('articleWordCount').textContent = annoCount;
    $('articleWordBank').hidden = true;

    if (a.grammar) {
      $('articleGrammarBox').hidden = false;
      $('articleGrammar').textContent = a.grammar;
    } else $('articleGrammarBox').hidden = true;

    if (a.note) {
      $('articleNoteBox').hidden = false;
      $('articleNote').textContent = a.note;
    } else $('articleNoteBox').hidden = true;

    // 译文整块显示（不再逐句对应）
    const trBox = $('articleTranslationBox');
    if (a.translationText) {
      trBox.hidden = false;
      $('articleTranslation').textContent = a.translationText;
    } else trBox.hidden = true;

    // 原文整段显示：词组优先匹配后逐词包 span
    const box = $('articleOriginal');
    box.innerHTML = renderOriginalHTML(a);

    box.querySelectorAll('.article-word').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.getSelection && String(window.getSelection()).trim()) return; // 划选优先
        selectWord(el.dataset.text, el.dataset.key, el.dataset.sid);
      });
    });
    // 拖选/长按取短语或整句
    box.addEventListener('mouseup', onSelection);
    box.addEventListener('touchend', onSelection, { passive: true });

    renderWordBank();
  }

  /** 收集可用于整段匹配的词条：词库/释义池里含空格的词组、句子 + 本文划选注释 */
  function collectPhrases(a) {
    const map = new Map();
    const add = (front, back, source) => {
      const k = S.phraseKey(front);
      // 只收含空格的多词条目；单个词交给逐词匹配
      if (!k || !/\s/.test(k) || k.length < 3) return;
      if (!map.has(k)) map.set(k, { front, back, source });
    };
    (H.getCards && H.getCards() || []).forEach((c) => add(c.front, c.back, 'card'));
    (H.getLexicon && H.getLexicon() || []).forEach((e) => add(e.front, e.back, 'lexicon'));
    // 本文划选后保存的注释（key 含空格即为词组/句子）
    Object.keys(a.annotations || {}).forEach((k) => {
      if (/\s/.test(k) && a.annotations[k].meaning) map.set(k, { front: k, back: a.annotations[k].meaning, source: 'annotation' });
    });
    return map;
  }

  /** 词组优先：在整句里先找出能整段匹配的词组（长词优先），其余按单词切；保留标点空格 */
  function tokenizeWithPhrases(text, phraseMap) {
    const units = tokenize(text);
    if (!phraseMap || !phraseMap.size) return units;
    const cands = Array.from(phraseMap.keys())
      .filter((k) => k.indexOf(' ') >= 0)
      .sort((x, y) => y.length - x.length);
    const wordIdx = [];
    units.forEach((u, i) => { if (u.isWord) wordIdx.push(i); });

    const out = [];
    let wi = 0;
    let cursor = 0;
    while (wi < wordIdx.length) {
      const firstIdx = wordIdx[wi];
      let matched = null;
      for (const pk of cands) {
        const need = pk.split(/\s+/).length;
        if (wi + need > wordIdx.length) continue;
        const idxs = wordIdx.slice(wi, wi + need);
        // 相邻词之间只能是空白（不能夹杂标点）
        let ok = true;
        for (let j = 0; j < need - 1; j++) {
          const between = text.slice(units[idxs[j]].pos + units[idxs[j]].text.length, units[idxs[j + 1]].pos);
          if (!/^\s+$/.test(between)) { ok = false; break; }
        }
        if (!ok) continue;
        const joined = idxs.map((i) => units[i].text).join(' ');
        if (S.phraseKey(joined) === pk) { matched = { pk, idxs, need }; break; }
      }
      if (matched) {
        const firstU = units[matched.idxs[0]];
        const lastU = units[matched.idxs[matched.idxs.length - 1]];
        const from = firstU.pos;
        const to = lastU.pos + lastU.text.length;
        if (from > cursor) out.push({ text: text.slice(cursor, from), isWord: false });
        out.push({ text: text.slice(from, to), isWord: true, isPhrase: true, key: matched.pk });
        cursor = to;
        wi += matched.need;
      } else {
        const u = units[firstIdx];
        if (u.pos > cursor) out.push({ text: text.slice(cursor, u.pos), isWord: false });
        out.push(u);
        cursor = u.pos + u.text.length;
        wi++;
      }
    }
    if (cursor < text.length) out.push({ text: text.slice(cursor), isWord: false });
    return out;
  }

  /** 生成整段原文 HTML：按句拼在一起，句间用空格，内部走词组优先切词 */
  function renderOriginalHTML(a) {
    const phraseMap = collectPhrases(a);
    const cards = H.getCards && H.getCards();
    const lexicon = H.getLexicon && H.getLexicon();
    return a.sentences.map((s) => {
      const units = tokenizeWithPhrases(s.original, phraseMap);
      return units.map((w) => {
        if (!w.isWord) return esc(w.text);
        const key = w.key || S.wordKey(w.text);
        const anno = a.annotations[key];
        const known = S.lookupMeaning(w.text, cards, lexicon);
        const cls = (w.isPhrase ? ' phrase' : '') + (anno ? ' annotated' : '') + (known ? ' in-vocab' : '') + (known && known.known ? ' is-known' : '');
        return '<span class="article-word' + cls + '" data-key="' + esc(key) + '" data-sid="' + esc(s.id) + '" data-text="' + esc(w.text) + '">' + esc(w.text) + '</span>';
      }).join('') + ' ';
    }).join('');
  }

  function onSelection() {
    setTimeout(() => {
      const sel = window.getSelection && String(window.getSelection()).trim();
      if (!sel) return;
      const anchor = window.getSelection().anchorNode;
      const el = anchor && (anchor.nodeType === 1 ? anchor : anchor.parentElement);
      const wordEl = el && el.closest ? el.closest('.article-word') : null;
      const sentenceEl = el && el.closest ? el.closest('.sentence-card') : null;
      const sid = wordEl ? wordEl.dataset.sid : (sentenceEl ? sentenceEl.dataset.sid : '');
      selectWord(sel.slice(0, 200), S.wordKey(sel), sid);
      window.getSelection().removeAllRanges();
    }, 60);
  }

  function tokenize(text) {
    // 按词切分，保留标点；西语字母含变音符号。pos 为在原文中的起始字符位置
    const re = /([\u00C0-\u024F\u4e00-\u9fffA-Za-z][\u00C0-\u024F\u4e00-\u9fffA-Za-z'’\-]*)/g;
    const out = [];
    let last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), isWord: false, pos: last });
      out.push({ text: m[0], isWord: true, pos: m.index });
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), isWord: false, pos: last });
    return out;
  }

  /** 先查词库卡片，再查释义池（含动词变位），返回统一结构 */
  function findMeaning(text) {
    return S.lookupMeaning(text, H.getCards && H.getCards(), H.getLexicon && H.getLexicon());
  }

  function selectWord(text, key, sentenceId) {
    const hit = findMeaning(text);
    selectedWord = { text, key, sentenceId, hit };
    $('wordActionTitle').textContent = text.length > 24 ? text.slice(0, 24) + '…' : text;
    $('wordActionQuote').textContent = text;

    // 像多邻国一样，点词先显示已有含义
    const card = $('wordMeaningCard');
    if (hit) {
      card.hidden = false;
      $('wordMeaningSource').textContent = hit.source === 'card' ? '词库释义' : '释义池释义';
      $('wordMeaningTag').textContent = hit.viaForm ? '词形匹配' : (hit.known ? '已认识' : '');
      $('wordMeaningText').textContent = hit.back;
      const ex = $('wordMeaningExtra');
      if (hit.extra) { ex.textContent = '🔤 ' + hit.extra; ex.hidden = false; } else ex.hidden = true;
      $('actMarkKnown').hidden = !(hit.source === 'lexicon' && !hit.known);
    } else {
      card.hidden = true;
      $('actMarkKnown').hidden = true;
    }

    const a = current();
    const anno = a && a.annotations[key];
    $('actAnnotate').querySelector('b').textContent = anno ? '编辑注释' : '添加注释';
    $('actAnnotate').querySelector('small').textContent = anno
      ? '当前：' + anno.meaning.slice(0, 40) + (anno.meaning.length > 40 ? '…' : '')
      : '保存后在原文高亮，并出现在「本文单词」';
    const meaning = (anno && anno.meaning) || (hit && hit.back);
    $('actAddToWords').querySelector('small').textContent = meaning
      ? '直接用「' + meaning.slice(0, 24) + '」作含义，一键入库'
      : '打开添加框，词句已预填，补含义即可';
    U.openModal('modalWordAction');
  }

  function openWordInput(mode, value) {
    inputMode = mode;
    $('wordInputTitle').textContent = mode === 'annotation' ? '添加 / 编辑注释' : '填写译文';
    $('wordInputLabel').innerHTML = mode === 'annotation' ? '含义 / 注释 <b>*</b>' : '中文译文 <b>*</b>';
    $('wordInputWord').textContent = selectedWord ? selectedWord.text : '';
    $('fieldWordInput').value = value || '';
    U.openModal('modalWordInput');
    setTimeout(() => $('fieldWordInput').focus(), 100);
  }

  /* ---------- AI 解读（路线一：提示词复制到 WorkBuddy，结果粘回拆分） ---------- */
  // v2.2：按用户固定文案重写；例句中的西语变位顺手补全重音（hablé / habló / habláis / hablaron）
  const PROMPT_TEMPLATE = [
    '请按以下规则解读这篇西语文章，输出严格分为三个部分。',
    '',
    '【第一部分：逐句对照】',
    '提取原文，逐句翻译，每句译文必须完整写全、不要省略或截断，格式：',
    '原文：xxx',
    '译文：xxx',
    '',
    '【第二部分：语法解读】',
    '提取文中的语法点并解释，每个语法点造两个例句。',
    '用慈爱、耐心、鼓励的老师口吻讲解，像给学生写批注一样。',
    '',
    '【第三部分：三列词表】',
    '提取文中所有单词、语法词组、固定搭配、常用句子，按词去重（同一词只保留一条，不同用法合并到语法说明里）。',
    '每行严格按以下格式，不要加序号、不要加任何多余文字：',
    '单词 | 含义 | 语法说明',
    '',
    '格式细节：',
    '- 分隔符是「空格 + 竖线 + 空格」，两侧各一个空格',
    '- 第一列只写词或词组本身，不写词性标注（写 hablar，不写 hablar（动词原形））',
    '- 第三列注明语法类别：动词原形、介词短语、名词、常用句式等',
    '- 动词变位必须写明：原型是哪个词、当前是什么人称什么时态，并把变位词逐个列出，用 / 隔开，放在第三列，最好有换行，看起来整齐点。例如：',
    '  hablar | 说话 | 动词原形；该动词为过去时第一人称单数；只需要陈述式现在时和简单过去时的各人称变位。文章里有 hablé，则这样写：',
    '  hablar | 说话 | 动词原形；该动词为过去时第一人称单数；',
    '  陈述式现在时变位：hablo / hablas / habla / hablamos / habláis / hablan；',
    '  陈述式简单过去时变位：hablé / hablaste / habló / hablamos / hablasteis / hablaron',
    '- 词组示例：antes de | 在……之前 | 介词短语，后跟动词原形或名词',
    '- 不要输出三列以外的任何内容',
    '',
    '以下是需要解读的文章：'
  ].join('\n');

  /** v2.4：复制兜底链 —— 优先在可见文本框上用 execCommand，失败再试 Clipboard API；
   *  都失败就解除只读 + 全选 + 常驻提示，保证预览面板/iframe 里也能手动复制到剪贴板 */
  function copyText(text, selectEl, successMsg) {
    if (!text) return;
    const okMsg = successMsg || '已复制';
    const hint = $('aiCopyHint');
    if (hint) hint.hidden = true;

    const fail = () => {
      if (selectEl) {
        try {
          selectEl.readOnly = false;
          selectEl.focus({ preventScroll: true });
          selectEl.select();
          if (selectEl.setSelectionRange) selectEl.setSelectionRange(0, selectEl.value.length);
          selectEl.scrollTop = 0;
          if (selectEl.scrollIntoView) selectEl.scrollIntoView({ block: 'center' });
        } catch (e) { /* 忽略选中失败 */ }
        if (selectEl.id === 'aiPromptText' && hint) hint.hidden = false;
      }
      U.toast(selectEl ? '已全选，请长按或按 Ctrl / ⌘ + C 复制' : '复制失败，请手动复制');
    };

    const legacy = () => {
      const useVisible = !!(selectEl && selectEl.tagName === 'TEXTAREA');
      let ta = null, restore = null;
      try {
        if (useVisible) {
          // 可见文本框更容易被 iOS / 内嵌浏览器允许选中复制
          restore = { ro: selectEl.readOnly };
          selectEl.readOnly = false;
          if (selectEl.value !== text) selectEl.value = text;
          ta = selectEl;
        } else {
          ta = document.createElement('textarea');
          ta.value = text;
          ta.contentEditable = 'true';
          ta.style.position = 'fixed';
          ta.style.top = '0';
          ta.style.left = '0';
          ta.style.width = '1px';
          ta.style.height = '1px';
          ta.style.opacity = '0';
          ta.style.fontSize = '16px';
          document.body.appendChild(ta);
        }
        ta.focus({ preventScroll: true });
        ta.select();
        if (ta.setSelectionRange) ta.setSelectionRange(0, ta.value.length);
        const ok = !!document.execCommand('copy');
        if (!useVisible && ta.parentNode) ta.parentNode.removeChild(ta);
        if (useVisible && restore) {
          selectEl.readOnly = restore.ro;
          if (selectEl.setSelectionRange) selectEl.setSelectionRange(0, selectEl.value.length);
        }
        return ok;
      } catch (e) {
        if (!useVisible && ta && ta.parentNode) ta.parentNode.removeChild(ta);
        if (useVisible && restore) { try { selectEl.readOnly = restore.ro; } catch (_) {} }
        return false;
      }
    };

    if (legacy()) { U.toast(okMsg); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(text).then(() => U.toast(okMsg)).catch(fail);
      } catch (e) { fail(); }
    } else fail();
  }

  function openAiDecode() {
    const a = current(); if (!a) return;
    const original = a.sentences.map((s) => s.original).join('\n') || a.originalText;
    $('aiPromptText').value = PROMPT_TEMPLATE + '\n\n' + original;
    $('aiResultText').value = '';
    $('aiDecodePreview').hidden = true;
    U.openModal('modalAiDecode');
  }

  /** 把 AI 回答拆成三段：逐句译文 / 语法讲解 / 三列词表 */
  function parseAiResult(text) {
    const src = String(text || '').replace(/\r\n?/g, '\n');
    const result = { translations: [], grammar: '', words: '' };
    const find = (re) => { const m = src.match(re); return m ? m.index : -1; };
    const i1 = find(/【?\s*第[一1]部分[\]：:]?\s*逐句对照/);
    const i2 = find(/【?\s*第[二2]部分[\]：:]?\s*语法解读/);
    const i3 = find(/【?\s*第[三3]部分[\]：:]?\s*三列词表/);
    if (i1 < 0 || i2 < 0 || i3 < 0) return null;

    const partTrans = src.slice(i1, i2);
    const partGram = src.slice(i2, i3);
    const partWords = src.slice(i3);

    // v2.1：译文多层解析，兼容 AI 的格式漂移（序号、粗体、译文跨行、只给译文、原文同段）
    const body = partTrans.replace(/^【?\s*第[一1]部分[^\n]*\n?/, '');
    const ORIGINAL_MARK = /^\s*(?:\d+[.、)]\s*)?\s*\*{0,2}原文\*{0,2}\s*[:：]?/;
    const TRANS_MARK = /\*{0,2}译文\*{0,2}\s*[:：]?/;

    // 方案A：逐句对照 —— 以「原文」分段，每段取「译文」之后的全部内容（含换行，不截断）
    body.split(/(?=^\s*(?:\d+[.、)]\s*)?\s*\*{0,2}原文\*{0,2}\s*[:：]?)/m)
      .filter((seg) => ORIGINAL_MARK.test(seg.replace(/^\s*\d+[.、)]\s*/, '')) || /^\s*\*{0,2}原文/.test(seg))
      .forEach((seg) => {
        const m = seg.match(/\*{0,2}原文\*{0,2}\s*[:：]?\s*([\s\S]*?)\s*\*{0,2}译文\*{0,2}\s*[:：]?\s*([\s\S]*)$/);
        if (m && m[2] && m[2].trim()) {
          result.translations.push({ original: m[1].trim().replace(/\s+/g, ' '), translation: m[2].trim() });
        }
      });

    // 方案B：只有「译文：」标记（没有逐句原文），逐条收集
    if (!result.translations.length) {
      body.split(/(?=^\s*(?:\d+[.、)]\s*)?\s*\*{0,2}译文\*{0,2}\s*[:：])/m)
        .filter((seg) => TRANS_MARK.test(seg))
        .forEach((seg) => {
          const m = seg.match(/译文\*{0,2}\s*[:：]\s*([\s\S]*)$/);
          if (m && m[1].trim()) result.translations.push({ original: '', translation: m[1].trim() });
        });
    }

    // 方案C：兜底 —— 去掉原文/译文标记行，剩下的全部作为整段译文，绝不让译文丢失
    if (!result.translations.length) {
      const lines = body.split('\n')
        .map((l) => l.replace(/^\s*(?:\d+[.、)]\s*)?/, '').trim())
        .filter((l) => l && !/^\*{0,2}原文\*{0,2}\s*[:：]?/.test(l));
      const whole = lines.map((l) => l.replace(/^\*{0,2}译文\*{0,2}\s*[:：]\s*/, '')).join('\n').trim();
      if (whole) result.translations.push({ original: '', translation: whole });
    }

    result.grammar = partGram.replace(/^【?\s*第[二2]部分[^\n]*\n?/, '').trim();

    // v2.2：词表第三列允许换行（变位分行写），把没有竖线的续行并回上一条，避免送进智能识别时丢字段
    const wordLines = partWords.replace(/^【?\s*第[三3]部分[^\n]*\n?/, '').split('\n')
      .map((l) => l.trim().replace(/^\s*(?:[-*•]\s+|\d+\s*[.、)]\s*)/, ''));
    const mergedLines = [];
    wordLines.forEach((line) => {
      if (!line) return;
      if (line.includes('|')) { mergedLines.push(line); return; }
      if (!mergedLines.length) return;
      const prev = mergedLines[mergedLines.length - 1];
      mergedLines[mergedLines.length - 1] = prev + (/[：:；;，,]$/.test(prev) ? '' : '；') + line;
    });
    result.words = mergedLines.filter((l) => l.includes('|')).join('\n');
    return result;
  }

  function applyAiResult() {
    const a = current(); if (!a) { U.toast('请先打开一篇文章'); return; }
    const text = $('aiResultText').value.trim();
    if (!text) { U.toast('请先粘贴 AI 的回答'); return; }
    const parsed = parseAiResult(text);
    if (!parsed) { U.toast('没找到三个部分的标记，请确认 AI 回答里保留【第一部分/第二部分/第三部分】'); return; }

    // v2.0：译文不再逐句对应，直接把 AI 的译文按行拼成整段填入
    const filled = parsed.translations.filter((p) => p.translation).length;
    if (filled) a.translationText = parsed.translations.map((p) => p.translation).filter(Boolean).join('\n');
    if (parsed.grammar) a.grammar = parsed.grammar;
    a.updatedAt = Date.now();
    save();
    U.closeModal('modalAiDecode');
    renderDetail();

    // 三列词表送进智能识别框（不直接入库，由用户预览确认）
    if (parsed.words && window.ShiciSmartImport) {
      window.ShiciSmartImport.openWithText(parsed.words);
      U.toast('已填入 ' + filled + ' 句译文、语法已保存；词表已送进识别框');
    } else {
      U.toast('已填入 ' + filled + ' 句译文和语法讲解');
    }
  }

  function renderWordBank() {
    const a = current(); if (!a) return;
    const box = $('articleWordBankList');
    const entries = Object.keys(a.annotations).map((k) => ({ key: k, text: findWordText(a, k), meaning: a.annotations[k].meaning }))
      .filter((e) => e.text);
    if (!entries.length) {
      box.innerHTML = '<div class="word-bank-empty">还没有注释的词。点原文里的单词，选「添加注释」就会出现在这里。</div>';
      return;
    }
    box.innerHTML = entries.map((e) =>
      '<button class="word-bank-item" data-key="' + esc(e.key) + '" type="button">' +
        '<b>' + esc(e.text) + '</b><span>' + esc(e.meaning) + '</span>' +
      '</button>'
    ).join('');
    box.querySelectorAll('.word-bank-item').forEach((item) => {
      item.addEventListener('click', () => {
        const key = item.dataset.key;
        const targets = Array.from(document.querySelectorAll('#articleOriginal .article-word'))
          .filter((el) => el.dataset.key === key);
        if (!targets.length) return;
        const first = targets[0];
        first.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targets.forEach((el) => el.classList.add('flash'));
        setTimeout(() => targets.forEach((el) => el.classList.remove('flash')), 1600);
      });
    });
  }

  function findWordText(a, key) {
    for (const s of a.sentences) {
      const words = tokenize(s.original);
      const hit = words.find((w) => w.isWord && S.wordKey(w.text) === key);
      if (hit) return hit.text;
    }
    return '';
  }

  function reload() {
    articles = S.loadArticles();
    if (currentId && articles.some((a) => a.id === currentId)) renderDetail();
    else showList();
  }

  return {
    init, showList, renderList, renderDetail, openEditor, reload,
    hasDetail: () => !!currentId,
    getArticles: () => articles
  };
})();
