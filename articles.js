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
      const sentences = S.splitSentences(text).map((o) => ({ id: S.uid(), original: o, translation: '' }));
      const transLines = $('fieldArticleTranslation').value.replace(/\r\n?/g, '\n').split(/\n+/).map((s) => s.trim()).filter(Boolean);
      sentences.forEach((s, i) => { if (transLines[i]) s.translation = transLines[i]; });
      const note = $('fieldArticleNote').value.trim();
      const now = Date.now();
      if (H.editingId) {
        articles = articles.map((a) => a.id === H.editingId
          ? Object.assign({}, a, { title, originalText: text, sentences, note, updatedAt: now }) : a);
        currentId = H.editingId;
        U.toast('文章已更新');
      } else {
        const article = S.normalizeArticle({ id: S.uid(), title, originalText: text, sentences, note, createdAt: now, updatedAt: now });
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
      if (!selectedWord) return;
      const a = current(); if (!a) return;
      const s = a.sentences.find((x) => x.id === selectedWord.sentenceId);
      U.closeModal('modalWordAction');
      openWordInput('translation', s ? s.translation : '');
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
      U.closeModal('modalWordAction');
      if (H.onMarkKnown) H.onMarkKnown(text);
    });
    $('actSpeakWord').addEventListener('click', () => {
      if (!selectedWord) return;
      const s = H.getSettings && H.getSettings();
      U.speak(selectedWord.text, s && s.voiceURI);
      U.closeModal('modalWordAction');
    });
    $('actCopyWord').addEventListener('click', () => {
      if (!selectedWord) return;
      const text = selectedWord.text;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => U.toast('已复制')).catch(() => U.toast('复制失败'));
      } else {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); U.toast('已复制'); } catch (e) { U.toast('复制失败'); }
        document.body.removeChild(ta);
      }
    });

    $('wordInputForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = $('fieldWordInput').value.trim();
      if (!val) { U.toast('内容不能为空'); return; }
      const a = current(); if (!a || !selectedWord) return;
      if (inputMode === 'annotation') {
        a.annotations[selectedWord.key] = { meaning: val, createdAt: Date.now() };
        U.toast('注释已保存');
      } else {
        const s = a.sentences.find((x) => x.id === selectedWord.sentenceId);
        if (s) {
          s.translation = val;
          U.toast('译文已保存');
        }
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
    $('fieldArticleTranslation').value = article ? article.sentences.map((s) => s.translation).filter(Boolean).join('\n') : '';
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

    if (a.note) {
      $('articleNoteBox').hidden = false;
      $('articleNote').textContent = a.note;
    } else $('articleNoteBox').hidden = true;

    const box = $('articleSentences');
    box.innerHTML = a.sentences.map((s, i) => {
      const words = tokenize(s.original);
      const wordHTML = words.map((w) => {
        if (!w.isWord) return esc(w.text);
        const key = S.wordKey(w.text);
        const anno = a.annotations[key];
        const known = S.lookupMeaning(w.text, H.getCards && H.getCards(), H.getLexicon && H.getLexicon());
        const cls = (anno ? ' annotated' : '') + (known ? ' in-vocab' : '') + (known && known.known ? ' is-known' : '');
        return '<span class="article-word' + cls + '" data-key="' + esc(key) + '" data-sid="' + esc(s.id) + '" data-text="' + esc(w.text) + '">' + esc(w.text) + '</span>';
      }).join('');
      return '<div class="sentence-card" data-sid="' + esc(s.id) + '">' +
        '<div class="sentence-no">' + (i + 1) + '</div>' +
        '<div class="sentence-body">' +
          '<p class="sentence-original">' + wordHTML + '</p>' +
          '<p class="sentence-translation' + (s.translation ? '' : ' empty') + '" data-trans-for="' + esc(s.id) + '">' +
            (s.translation ? esc(s.translation) : '＋ 点这里填写译文') +
          '</p>' +
        '</div>' +
      '</div>';
    }).join('');

    box.querySelectorAll('.article-word').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.getSelection && String(window.getSelection()).trim()) return; // 划选优先
        selectWord(el.dataset.text, el.dataset.key, el.dataset.sid);
      });
    });
    // 点译文直接编辑该句译文
    box.querySelectorAll('[data-trans-for]').forEach((el) => {
      el.addEventListener('click', () => {
        const sid = el.dataset.transFor;
        const s = a.sentences.find((x) => x.id === sid);
        selectedWord = { text: '第 ' + (a.sentences.indexOf(s) + 1) + ' 句译文', key: '__sentence__', sentenceId: sid };
        openWordInput('translation', s ? s.translation : '');
      });
    });
    // 拖选/长按取短语或整句
    box.addEventListener('mouseup', onSelection);
    box.addEventListener('touchend', onSelection, { passive: true });

    renderWordBank();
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
    // 按词切分，保留标点；西语字母含变音符号
    const re = /([\u00C0-\u024F\u4e00-\u9fffA-Za-z][\u00C0-\u024F\u4e00-\u9fffA-Za-z'’\-]*)/g;
    const out = [];
    let last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), isWord: false });
      out.push({ text: m[0], isWord: true });
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), isWord: false });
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
        const targets = Array.from(document.querySelectorAll('#articleSentences .article-word'))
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
