/* 拾词 · 文章精读模块：文章列表/详情、逐句对照、点词注释、一键入库、本文单词定位 */
window.ShiciArticles = (function () {
  'use strict';

  const S = window.ShiciStorage;
  const U = window.ShiciUI;
  const $ = (id) => document.getElementById(id);

  let articles = [];
  let folders = [];          // v2.6：分类文件夹 [{id, name, createdAt}]
  let articleFilter = '';    // v2.6：''=全部，'__none'=未分类，其他=文件夹名
  let articleKeyword = '';   // v2.6：标题检索（小写）
  let editingFolder = null;  // v2.6：正在重命名的文件夹 id
  const folderOpenState = new Map(); // 全部视图下用户点开的分组（默认全收起）
  const forcedCollapsed = new Set(); // 搜索/筛选视图下用户手动收起的分组
  let lastAutoOpen = false;
  let currentId = null;
  let H = {};
  let selectedWord = null;   // { text, key, sentenceId }
  let inputMode = 'annotation'; // 'annotation' | 'translation'

  function esc(s) { return U.esc(s); }

  /** v3.2：从标题提取前导数字序号，没有返回 null */
  function titleSeq(a) {
    const m = String((a && a.title) || '').trim().match(/^(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  }

  /** v3.2：列表排序——有序号按数字升序（小在上），无序号按创建时间升序（后添加在下）；有序号的排在无序号前 */
  function articleSortCompare(a, b) {
    const sa = titleSeq(a), sb = titleSeq(b);
    if (sa !== null && sb !== null) {
      if (sa !== sb) return sa - sb;
      return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
    }
    if (sa !== null) return -1;
    if (sb !== null) return 1;
    return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
  }

  function save() { S.saveArticles(articles); }
  function current() { return articles.find((a) => a.id === currentId); }

  function init(handlers) {
    H = handlers || {};
    articles = S.loadArticles();
    folders = S.loadFolders();

    $('addArticleBtn').addEventListener('click', () => openEditor(null));
    // v2.6：文件夹 / 检索 / 已学习
    $('addFolderBtn').addEventListener('click', () => openFolderInput(null));
    $('articleSearch').addEventListener('input', (e) => {
      articleKeyword = String(e.target.value || '').trim().toLowerCase();
      renderList();
    });
    $('articleLearnedBtn').addEventListener('click', toggleCurrentLearned);
    $('folderInputForm').addEventListener('submit', onFolderSubmit);
    $('articleBack').addEventListener('click', showList);
    $('articleEdit').addEventListener('click', () => openEditor(current()));
    $('articleAiDecode').addEventListener('click', openAiDecode);
    $('articleGrammarCopy').addEventListener('click', () => {
      const a = current(); if (!a || !a.grammar) return;
      copyText(a.grammar, '语法已复制');
    });
    $('btnCopyPrompt').addEventListener('click', () => {
      const box = $('aiPromptText');
      copyText(box.value, '提示词已复制，粘贴到 WorkBuddy 发送即可');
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
      const folder = $('fieldArticleFolder') ? $('fieldArticleFolder').value : '';
      const now = Date.now();
      if (H.editingId) {
        articles = articles.map((a) => a.id === H.editingId
          ? Object.assign({}, a, { title, originalText: text, translationText, sentences, grammar, note, folder, updatedAt: now }) : a);
        currentId = H.editingId;
        U.toast('文章已更新');
      } else {
        const article = S.normalizeArticle({ id: S.uid(), title, originalText: text, translationText, sentences, grammar, note, folder, createdAt: now, updatedAt: now });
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
    $('articleBack').hidden = true;
    renderList();
  }

  /** v2.6：文件夹筛选条（全部 / 未分类 / 各文件夹） */
  function renderFolderFilter() {
    const box = $('articleFolderFilter');
    if (!box) return;
    const names = folders.map((f) => f.name);
    articles.forEach((a) => { if (a.folder && names.indexOf(a.folder) === -1) names.push(a.folder); });
    if (!names.length && !articleFilter) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    const chip = (key, label) => '<button type="button" class="folder-chip' + (articleFilter === key ? ' active' : '') +
      '" data-folder="' + esc(key) + '">' + esc(label) + '</button>';
    box.innerHTML = chip('', '全部') + chip('__none', '未分类') + names.map((n) => chip(n, n)).join('');
    box.querySelectorAll('.folder-chip').forEach((b) => b.addEventListener('click', () => {
      articleFilter = b.dataset.folder;
      renderList();
    }));
  }

  function articleItemHTML(a) {
    const annoCount = Object.keys(a.annotations).length;
    return '<article class="article-item' + (a.learned ? ' learned' : '') + '" data-id="' + esc(a.id) + '">' +
      '<div class="article-item-top"><b>' + esc(a.title) + '</b>' +
      '<div class="article-item-actions">' +
      '<button class="js-article-learned' + (a.learned ? ' on' : '') + '" type="button" title="' + (a.learned ? '取消已学习' : '标记已学习') + '">' +
      (a.learned ? '🔖 已学' : '🔖 未学') + '</button>' +
      '<button class="mini-btn js-article-del" title="删除">🗑</button></div></div>' +
      '<p class="article-item-sub">' + a.sentences.length + ' 句 · ' + annoCount + ' 条注释 · ' +
      new Date(a.updatedAt).toLocaleDateString('zh-CN') + '</p></article>';
  }

  function bindArticleListEvents(list) {
    list.querySelectorAll('.article-item').forEach((item) => {
      const id = item.dataset.id;
      item.addEventListener('click', (e) => {
        if (e.target.closest('.js-article-del') || e.target.closest('.js-article-learned')) return;
        currentId = id; renderDetail();
      });
      const learnBtn = item.querySelector('.js-article-learned');
      if (learnBtn) learnBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleLearned(id); });
      item.querySelector('.js-article-del').addEventListener('click', (e) => {
        e.stopPropagation();
        const article = articles.find((x) => x.id === id);
        U.confirm('删除文章', '确定删除《' + (article ? article.title : '') + '》吗？文章内的注释也会一并删除。', () => {
          articles = articles.filter((x) => x.id !== id);
          save(); renderList(); U.toast('文章已删除');
        });
      });
    });
    list.querySelectorAll('.js-folder-rename').forEach((btn) => btn.addEventListener('click', () => {
      const f = folders.find((x) => x.id === btn.dataset.id);
      if (f) openFolderInput(f);
    }));
    list.querySelectorAll('.js-folder-del').forEach((btn) => btn.addEventListener('click', () => deleteFolder(btn.dataset.id)));
  }

  function renderList() {
    const list = $('articleList');
    renderFolderFilter();
    const kw = articleKeyword;
    const filtered = articles.filter((a) => {
      if (articleFilter === '__none') { if (a.folder) return false; }
      else if (articleFilter && a.folder !== articleFilter) return false;
      if (kw && a.title.toLowerCase().indexOf(kw) === -1) return false;
      return true;
    });
    const count = $('articleCount');
    if (count) count.textContent = filtered.length === articles.length
      ? '共 ' + articles.length + ' 篇' : filtered.length + ' / ' + articles.length + ' 篇';
    if (!filtered.length) {
      list.innerHTML = '<div class="list-empty">' +
        (articles.length ? '没有匹配的文章，换个标题或分类试试。' : '还没有文章，点右上「新建文章」粘贴一篇西语美文吧。') + '</div>';
      return;
    }
    // 分组：已建文件夹（按创建顺序）→ 文章里出现过但未建文件夹的分类 → 未分类
    const names = folders.map((f) => f.name);
    articles.forEach((a) => { if (a.folder && names.indexOf(a.folder) === -1) names.push(a.folder); });
    const groups = names.map((n) => ({ name: n, folder: folders.find((f) => f.name === n) || null, items: [] }));
    groups.push({ name: '未分类', folder: null, items: [], none: true });
    const noneGroup = groups[groups.length - 1];
    filtered.forEach((a) => {
      const g = a.folder ? groups.find((x) => x.name === a.folder) : noneGroup;
      (g || noneGroup).items.push(a);
    });
    const autoOpen = !!kw || (!!articleFilter && articleFilter !== '__none');
    if (lastAutoOpen && !autoOpen) forcedCollapsed.clear();
    lastAutoOpen = autoOpen;
    const html = [];
    groups.forEach((g) => {
      const items = g.items.slice().sort(articleSortCompare);
      if (!items.length) return;
      const open = autoOpen ? !forcedCollapsed.has(g.name) : folderOpenState.get(g.name) === true;
      html.push('<div class="article-group-head"><span class="article-group-name js-folder-toggle' + (open ? ' is-open' : '') +
        '" data-name="' + esc(g.name) + '" role="button" tabindex="0" title="点击展开/收起"><span class="folder-caret">' +
        (open ? '▾' : '▸') + '</span> 📁 ' + esc(g.name) +
        ' <small>(' + items.length + ')</small></span><div class="article-group-actions">' +
        (g.folder ? '<button class="mini-btn js-folder-rename" data-id="' + esc(g.folder.id) + '" title="重命名">✎</button>' +
          '<button class="mini-btn js-folder-del" data-id="' + esc(g.folder.id) + '" title="删除文件夹">🗑</button>' : '') +
        '</div></div>');
      if (open) items.forEach((a) => html.push(articleItemHTML(a)));
    });
    list.innerHTML = html.join('');
    list.querySelectorAll('.js-folder-toggle').forEach((el) => {
      const toggle = () => {
        const name = el.dataset.name;
        const isOpen = el.classList.contains('is-open');
        if (autoOpen) {
          if (isOpen) forcedCollapsed.add(name); else forcedCollapsed.delete(name);
        } else {
          folderOpenState.set(name, !isOpen);
        }
        renderList();
      };
      el.addEventListener('click', toggle);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
      });
    });
    bindArticleListEvents(list);
  }

  function saveFoldersNow() { S.saveFolders(folders); }

  function openFolderInput(folder) {
    editingFolder = folder ? folder.id : null;
    $('folderInputTitle').textContent = folder ? '重命名文件夹' : '新建文件夹';
    $('fieldFolderName').value = folder ? folder.name : '';
    U.openModal('modalFolderInput');
    setTimeout(() => { try { $('fieldFolderName').focus(); } catch (e) { /* 忽略 */ } }, 80);
  }

  function onFolderSubmit(e) {
    e.preventDefault();
    const name = $('fieldFolderName').value.trim();
    if (!name) { U.toast('请填写文件夹名称'); return; }
    const dup = folders.find((f) => f.name === name && f.id !== editingFolder);
    if (dup) { U.toast('已经有同名文件夹了'); return; }
    if (editingFolder) {
      const folder = folders.find((f) => f.id === editingFolder);
      if (!folder) { U.closeModal('modalFolderInput'); return; }
      const old = folder.name;
      folder.name = name;
      if (old !== name) {
        articles = articles.map((a) => a.folder === old ? Object.assign({}, a, { folder: name, updatedAt: Date.now() }) : a);
        if (articleFilter === old) articleFilter = name;
        save();
      }
      saveFoldersNow();
      U.toast('文件夹已重命名');
    } else {
      folders.push({ id: S.uid(), name, createdAt: Date.now() });
      saveFoldersNow();
      U.toast('文件夹已创建');
    }
    editingFolder = null;
    U.closeModal('modalFolderInput');
    renderList();
  }

  function deleteFolder(id) {
    const folder = folders.find((f) => f.id === id);
    if (!folder) return;
    const count = articles.filter((a) => a.folder === folder.name).length;
    U.confirm('删除文件夹', '确定删除文件夹「' + folder.name + '」吗？' +
      (count ? '里面 ' + count + ' 篇文章会移到「未分类」，文章本身不会删除。' : ''), () => {
      folders = folders.filter((f) => f.id !== id);
      articles = articles.map((a) => a.folder === folder.name ? Object.assign({}, a, { folder: '' }) : a);
      if (articleFilter === folder.name) articleFilter = '';
      save(); saveFoldersNow();
      renderList();
      U.toast('文件夹已删除');
    });
  }

  function toggleLearned(id) {
    const a = articles.find((x) => x.id === id);
    if (!a) return;
    a.learned = !a.learned;
    save();
    renderList();
    if (currentId === id) updateLearnedBtn();
    U.toast(a.learned ? '已标记为已学习' : '已取消已学习标记');
  }

  function toggleCurrentLearned() { if (currentId) toggleLearned(currentId); }

  function updateLearnedBtn() {
    const btn = $('articleLearnedBtn');
    if (!btn) return;
    const a = current();
    btn.textContent = a && a.learned ? '🔖 已学习 ✓' : '🔖 标记已学习';
    btn.classList.toggle('on', !!(a && a.learned));
  }

  function fillFolderOptions(selected) {
    const sel = $('fieldArticleFolder');
    if (!sel) return;
    const names = folders.map((f) => f.name);
    articles.forEach((a) => { if (a.folder && names.indexOf(a.folder) === -1) names.push(a.folder); });
    sel.innerHTML = '<option value="">未分类</option>' + names.map((n) =>
      '<option value="' + esc(n) + '">' + esc(n) + '</option>').join('');
    sel.value = selected || '';
  }

  function openEditor(article) {
    H.editingId = article ? article.id : null;
    $('articleEditorTitle').textContent = article ? '编辑文章' : '新建文章';
    $('fieldArticleTitle').value = article ? article.title : '';
    fillFolderOptions(article ? article.folder : (articleFilter && articleFilter !== '__none' ? articleFilter : ''));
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
    $('articleBack').hidden = false;
    $('articleTitle').textContent = a.title;
    updateLearnedBtn();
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
      const extraBits = [];
      if (hit.meanings && hit.meanings.length) extraBits.push('＋ 另义：' + hit.meanings.join('；'));
      if (hit.extra) extraBits.push('🔤 ' + hit.extra);
      if (extraBits.length) { ex.textContent = extraBits.join('  '); ex.hidden = false; } else ex.hidden = true;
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
  // v2.7：按用户最新固定文案重写；新增名词单复数/阴阳性、相关词两条规则。
  // 变位示例沿用已补正的重音；词表统一写在一行（用「；」分隔），不再要求 AI 换行输出。
  const PROMPT_TEMPLATE = [
    '请按以下规则解读这篇西语文章，输出严格分为三个部分。',
    '有拼写错误请根据语义自动更改过来。',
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
    '每行严格按以下格式，不要加序号、不要加任何多余文字，每条必须写在同一行：',
    '单词 | 含义 | 语法说明',
    '',
    '格式细节：',
    '- 分隔符是「空格 + 竖线 + 空格」，两侧各一个空格',
    '- 第一列只写词或词组本身，不写词性标注（写 hablar，不写 hablar（动词原形））',
    '- 第三列注明语法类别：动词原形、介词短语、名词、常用句式等',
    '- 动词变位必须写明：原型是哪个词、当前是什么人称什么时态，并把变位词逐个列出，用 / 隔开，放在第三列；只需要陈述式现在时和简单过去时的各人称变位。例如文章里有 hablé，则写：',
    '  hablar | 说话 | 动词原形；该动词为过去时第一人称单数；陈述式现在时变位：hablo / hablas / habla / hablamos / habláis / hablan；陈述式简单过去时变位：hablé / hablaste / habló / hablamos / hablasteis / hablaron',
    '- 词组或固定搭配示例：antes de | 在……之前 | 介词短语，后跟动词原形或名词；造句一（翻译中文）；造句二（翻译中文）',
    '- 名词：如果是复数，在语法说明里注明单数形式；如果是单数，注明复数形式；如果是阳性，注明阴性形式；如果是阴性，注明阳性形式',
    '- 相关词：如果有相关的动词，也一并列出（形容词 cansado → 动词原形 cansar；形容词 emocionado → 动词原形 emocionar；名词 entrenamiento → 动词原形 entrenar），其他词也一样',
    '- 不要输出三列以外的任何内容',
    '',
    '以下是需要解读的文章：'
  ].join('\n');

  /** v2.5：回退到 v2.1/v2.2 已验证可用的写法 —— 剪贴板接口优先，失败再用普通文本框 execCommand。
   *  注意：不要给临时文本框加 contentEditable / focus / 定位样式，那些改动会让原本可用的复制失效。 */
  function copyText(text, successMsg) {
    if (!text) return;
    const okMsg = successMsg || '已复制';
    const hint = $('aiCopyHint');
    if (hint) hint.hidden = true;

    // 与 v2.2 完全相同的回退文本框（无额外样式、无 contentEditable、无 focus）
    const legacy = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { document.execCommand('copy'); ok = true; } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    };

    const fail = () => {
      const box = $('aiPromptText');
      if (box) {
        try {
          box.readOnly = false;
          box.focus({ preventScroll: true });
          box.select();
          if (box.setSelectionRange) box.setSelectionRange(0, box.value.length);
        } catch (e) { /* 忽略 */ }
      }
      if (hint) hint.hidden = false;
      U.toast('复制失败，文字已全选，请手动复制');
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(text)
          .then(() => U.toast(okMsg))
          .catch(() => { if (legacy()) U.toast(okMsg); else fail(); });
      } catch (e) { if (legacy()) U.toast(okMsg); else fail(); }
    } else {
      if (legacy()) U.toast(okMsg); else fail();
    }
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
    folders = S.loadFolders();
    if (articleFilter && articleFilter !== '__none' && !folders.some((f) => f.name === articleFilter)) articleFilter = '';
    if (currentId && articles.some((a) => a.id === currentId)) renderDetail();
    else showList();
  }

  return {
    init, showList, renderList, renderDetail, openEditor, reload,
    hasDetail: () => !!currentId,
    getArticles: () => articles
  };
})();
