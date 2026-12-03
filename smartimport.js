/* 拾词 · 智能识别粘贴：把「词 + 释义」文本自动拆成词条，默认进释义池，勾选才进词库 */
window.ShiciSmartImport = (function () {
  'use strict';

  const S = window.ShiciStorage;
  const U = window.ShiciUI;
  const $ = (id) => document.getElementById(id);
  let H = {};
  let rows = [];

  const STRONG = ['\t', '——', ' — ', ' – ', ' | ', ' = ', '：', ':', ' - ', ' → ', ' ~ '];
  const WEAK = ['，', ',', '；', ';'];

  function hasChinese(s) { return /[\u4e00-\u9fff]/.test(s); }
  function hasLatin(s) { return /[A-Za-zÀ-ÿ]/.test(s); }

  function stripIndex(line) {
    return String(line || '').replace(/^\s*(?:\(?\d+\s*[\.、\)）]|[①②③④⑤⑥⑦⑧⑨⑩])\s*/, '').trim();
  }

  /** 在一行里找第一个分隔符位置；弱分隔符只在右侧有中文时生效，避免切开西语句子 */
  function firstSep(line) {
    for (const sep of STRONG) {
      const i = line.indexOf(sep);
      if (i > 0) return { i, len: sep.length, strong: true };
    }
    for (const sep of WEAK) {
      let from = 0, i;
      while ((i = line.indexOf(sep, from)) > 0) {
        if (hasChinese(line.slice(i + sep.length))) return { i, len: sep.length, strong: false };
        from = i + sep.length;
      }
    }
    return null;
  }

  function makeRow(front, back, extra, rawIndex) {
    let f = String(front || '').trim();
    let b = String(back || '').trim();
    // 粘贴方向反了：中文在前、西语在后时自动交换
    if (f && b && hasChinese(f) && !hasChinese(b) && hasLatin(b)) { const t = f; f = b; b = t; }
    return { front: f, back: b, extra: String(extra || '').trim(), rawIndex, warn: '' };
  }

  /** 解析一段文本：支持行内分隔、空行分块（先词后义）、奇偶行交替三种写法 */
  function parse(text) {
    const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = src.split('\n');
    const out = [];
    const singles = [];
    let rawIndex = 0;

    // 整段分块模式：空行前全是词、空行后全是释义，且数量相等 → 一一配对
    const blankAt = lines.findIndex((l) => !stripIndex(l));
    if (blankAt > 0) {
      const words = lines.slice(0, blankAt).map(stripIndex).filter(Boolean);
      const meanings = lines.slice(blankAt + 1).map(stripIndex).filter(Boolean);
      if (words.length && words.length === meanings.length &&
          words.every((x) => !hasChinese(x)) && meanings.every((x) => hasChinese(x))) {
        return words.map((w, i) => makeRow(w, meanings[i], '', i));
      }
    }

    lines.forEach((line) => {
      const t = stripIndex(line);
      if (!t) { if (singles.length) { singles.push(null); } return; }
      const sep = firstSep(t);
      if (!sep) { singles.push({ text: t, rawIndex: rawIndex++ }); return; }
      let front = t.slice(0, sep.i).trim();
      let rest = t.slice(sep.i + sep.len).trim();
      let extra = '';
      // 三列：Tab 或竖线分隔时，第三段作为词形补充
      if (sep.strong && (sep.len === 1 && t[sep.i] === '\t' || t.slice(sep.i, sep.i + sep.len) === ' | ')) {
        const sep2 = firstSep(rest);
        if (sep2 && sep2.strong) {
          extra = rest.slice(sep2.i + sep2.len).trim();
          rest = rest.slice(0, sep2.i).trim();
        }
      }
      const r = makeRow(front, rest, extra, rawIndex++);
      if (r.front && r.back) out.push(r);
      else singles.push({ text: t, rawIndex: r.rawIndex });
    });

    // 处理没有分隔符的纯行：按空行切成块
    const blocks = [];
    let cur = [];
    singles.forEach((s) => {
      if (s === null) { if (cur.length) { blocks.push(cur); cur = []; } }
      else cur.push(s);
    });
    if (cur.length) blocks.push(cur);

    blocks.forEach((block) => {
      if (!block.length) return;
      const n = block.length;
      // 分块模式：上半全是词（无中文）、下半全是义（有中文），数量相等
      if (n % 2 === 0) {
        const half = n / 2;
        const firstHalf = block.slice(0, half).every((x) => !hasChinese(x.text));
        const secondHalf = block.slice(half).every((x) => hasChinese(x.text));
        if (firstHalf && secondHalf) {
          for (let i = 0; i < half; i++) {
            const r = makeRow(block[i].text, block[i + half].text, '', block[i].rawIndex);
            out.push(r);
          }
          return;
        }
      }
      // 交替模式：奇数行词、偶数行义；落单行标为待补
      for (let i = 0; i < n; i += 2) {
        const f = block[i].text;
        const b = i + 1 < n ? block[i + 1].text : '';
        const r = makeRow(f, b, '', block[i].rawIndex);
        if (!r.back) r.warn = '缺少释义，请手动补';
        out.push(r);
      }
    });

    // 按原始行号排序，内部去重
    out.sort((a, b) => a.rawIndex - b.rawIndex);
    const seen = new Set();
    return out.filter((r) => {
      const k = S.phraseKey(r.front) + '\u0000' + r.back;
      if (!r.front || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  function renderPreview() {
    const box = $('smartPreview');
    $('btnSmartSave').hidden = rows.length === 0;
    if (!rows.length) {
      box.innerHTML = '<div class="smart-empty">没识别到词条。试试每行写成 <b>hablar - 说话</b>，或用 Tab / 逗号分隔。</div>';
      box.hidden = false;
      return;
    }
    const vocabKeys = new Set();
    (H.getCards ? H.getCards() : []).forEach((c) => vocabKeys.add(S.phraseKey(c.front)));
    const lexKeys = new Set();
    (H.getLexicon ? H.getLexicon() : []).forEach((e) => lexKeys.add(S.phraseKey(e.front)));

    box.innerHTML = '<div class="smart-preview-head">识别到 <b>' + rows.length + '</b> 条 · 勾选的进词库（参加复习），其余只进释义池</div>' +
      '<div class="smart-rows">' + rows.map((r, i) => {
        const k = S.phraseKey(r.front);
        const dup = vocabKeys.has(k) || lexKeys.has(k);
        const checked = r.toVocab === true;
        return '<div class="smart-row' + (dup ? ' is-dup' : '') + '" data-i="' + i + '">' +
          '<div class="smart-row-top">' +
            '<label class="smart-pick"><input type="checkbox" class="js-smart-pick"' + (checked ? ' checked' : '') + '><span>加入词库</span></label>' +
            (dup ? '<span class="smart-dup">已有同名条目</span>' : '') +
            '<button class="mini-btn js-smart-del" title="删除本行" type="button">✕</button>' +
          '</div>' +
          '<input class="smart-input js-smart-front" value="' + U.esc(r.front) + '" placeholder="单词 / 句子">' +
          '<input class="smart-input js-smart-back" value="' + U.esc(r.back) + '" placeholder="中文释义">' +
          '<input class="smart-input smart-extra js-smart-extra" value="' + U.esc(r.extra) + '" placeholder="词形补充（可选）：hablar；hablé">' +
          (r.warn ? '<div class="smart-warn">' + U.esc(r.warn) + '</div>' : '') +
        '</div>';
      }).join('') + '</div>';
    box.hidden = false;
  }

  function onPreviewInput(e) {
    const rowEl = e.target.closest('.smart-row');
    if (!rowEl) return;
    const i = Number(rowEl.dataset.i);
    const r = rows[i];
    if (!r) return;
    if (e.target.classList.contains('js-smart-front')) r.front = e.target.value;
    else if (e.target.classList.contains('js-smart-back')) { r.back = e.target.value; r.warn = ''; }
    else if (e.target.classList.contains('js-smart-extra')) r.extra = e.target.value;
    else if (e.target.classList.contains('js-smart-pick')) r.toVocab = e.target.checked;
  }

  function onPreviewClick(e) {
    const del = e.target.closest('.js-smart-del');
    if (!del) return;
    const rowEl = del.closest('.smart-row');
    rows.splice(Number(rowEl.dataset.i), 1);
    renderPreview();
  }

  function doRecognize() {
    const text = $('smartText').value;
    if (!text.trim()) { U.toast('请先粘贴单词和释义'); return; }
    rows = parse(text);
    renderPreview();
    if (rows.length) U.toast('识别到 ' + rows.length + ' 条，检查后可修改');
  }

  function doSave() {
    const valid = rows.filter((r) => r.front.trim() && r.back.trim());
    if (!valid.length) { U.toast('没有可保存的词条，请至少填好单词和释义'); return; }
    const payload = {
      lexicon: valid.filter((r) => !r.toVocab).map((r) => ({ front: r.front.trim(), back: r.back.trim(), extra: r.extra.trim() })),
      cards: valid.filter((r) => r.toVocab).map((r) => ({ front: r.front.trim(), back: r.back.trim(), extra: r.extra.trim(), context: '' }))
    };
    const result = H.onSave && H.onSave(payload);
    if (result === false) return;
    U.closeModal('modalSmartImport');
  }

  function open() {
    $('smartText').value = '';
    rows = [];
    $('btnSmartSave').hidden = true;
    $('smartPreview').hidden = true;
    $('smartPreview').innerHTML = '';
    U.openModal('modalSmartImport');
    setTimeout(() => $('smartText').focus(), 100);
  }

  /** 从 AI 解读结果直接送入词表：预填并立即识别，用户只需确认勾选 */
  function openWithText(text) {
    open();
    $('smartText').value = String(text || '');
    doRecognize();
  }

  function init(handlers) {
    H = handlers || {};
    $('btnOpenSmart').addEventListener('click', open);
    $('btnOpenSmartFromWords').addEventListener('click', open);
    $('btnSmartRecognize').addEventListener('click', doRecognize);
    $('btnSmartSave').addEventListener('click', doSave);
    $('smartPreview').addEventListener('input', onPreviewInput);
    $('smartPreview').addEventListener('change', onPreviewInput);
    $('smartPreview').addEventListener('click', onPreviewClick);
  }

  return { init, open, openWithText, parse };
})();
