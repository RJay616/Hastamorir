/* 拾词 · 表格导入解析：CSV / TSV / XLSX（纯前端，无外部依赖） */
window.ShiciImporter = (function () {
  'use strict';

  /* 解析 CSV 文本为二维数组：支持引号包裹、"" 转义、逗号、换行 */
  function parseCSV(text) {
    const rows = [];
    let row = [], field = '', i = 0, inQuotes = false;
    text = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    while (i < text.length) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"' && field === '') { inQuotes = true; i++; continue; }
      if (ch === ',') { row.push(field); field = ''; i++; continue; }
      if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
      field += ch; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  }

  /* 解析从 Excel 粘贴的文本：优先按 Tab，其次按逗号 */
  function parsePaste(text) {
    const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    const first = lines.find((l) => l.trim()) || '';
    const byTab = first.indexOf('\t') >= 0;
    const rows = [];
    lines.forEach((line) => {
      if (!line.trim()) return;
      if (byTab) rows.push(line.split('\t').map((s) => s.trim()));
      else rows.push(parseCSV(line)[0] || []);
    });
    return rows;
  }

  function colIndex(ref) {
    let n = 0;
    for (const ch of ref) {
      if (ch >= 'A' && ch <= 'Z') n = n * 26 + (ch.charCodeAt(0) - 64);
      else if (ch >= 'a' && ch <= 'z') n = n * 26 + (ch.charCodeAt(0) - 96);
      else break;
    }
    return n - 1;
  }

  function u16(d, p) { return d.getUint16(p, true); }
  function u32(d, p) { return d.getUint32(p, true); }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持直接解压 Excel，请在电脑上另存为 CSV 后导入');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* 解析 XLSX（ZIP 包）：读 central directory 定位工作表与共享字符串 */
  async function parseXLSX(arrayBuffer) {
    const data = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    const enc = new TextDecoder('utf-8');

    let eocd = -1;
    const lower = Math.max(0, bytes.length - 66000);
    for (let p = bytes.length - 22; p >= lower; p--) {
      if (u32(data, p) === 0x06054b50) { eocd = p; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 Excel 文件');
    const total = u16(data, eocd + 10);
    let cp = u32(data, eocd + 16);
    const entries = {};
    for (let i = 0; i < total; i++) {
      if (u32(data, cp) !== 0x02014b50) break;
      const method = u16(data, cp + 10);
      const compSize = u32(data, cp + 20);
      const nameLen = u16(data, cp + 28);
      const extraLen = u16(data, cp + 30);
      const commentLen = u16(data, cp + 32);
      const localOff = u32(data, cp + 42);
      const name = enc.decode(bytes.subarray(cp + 46, cp + 46 + nameLen));
      entries[name] = { method, compSize, localOff };
      cp += 46 + nameLen + extraLen + commentLen;
    }

    async function readEntry(name) {
      const e = entries[name];
      if (!e) return null;
      const lo = e.localOff;
      if (u32(data, lo) !== 0x04034b50) return null;
      const nameLen = u16(data, lo + 26);
      const extraLen = u16(data, lo + 28);
      const start = lo + 30 + nameLen + extraLen;
      const raw = bytes.subarray(start, start + e.compSize);
      if (e.method === 0) return enc.decode(raw);
      if (e.method === 8) return enc.decode(await inflateRaw(raw));
      throw new Error('不支持的压缩方式：' + e.method);
    }

    let shared = [];
    const ssXml = await readEntry('xl/sharedStrings.xml');
    if (ssXml) {
      const doc = new DOMParser().parseFromString(ssXml, 'application/xml');
      Array.from(doc.getElementsByTagNameNS('*', 'si')).forEach((si) => {
        let txt = '';
        Array.from(si.getElementsByTagNameNS('*', 't')).forEach((t) => { txt += t.textContent; });
        shared.push(txt);
      });
    }

    let sheetName = 'xl/worksheets/sheet1.xml';
    if (!entries[sheetName]) {
      const k = Object.keys(entries).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
      if (!k) throw new Error('Excel 中没有找到工作表');
      sheetName = k;
    }
    const sheetXml = await readEntry(sheetName);
    if (!sheetXml) throw new Error('无法读取工作表内容');
    const doc = new DOMParser().parseFromString(sheetXml, 'application/xml');
    const rows = [];
    Array.from(doc.getElementsByTagNameNS('*', 'row')).forEach((row) => {
      const cells = [];
      Array.from(row.getElementsByTagNameNS('*', 'c')).forEach((c) => {
        const ref = c.getAttribute('r') || '';
        const idx = Math.max(0, colIndex(ref));
        const type = c.getAttribute('t');
        let val = '';
        if (type === 'inlineStr') {
          const ts = c.getElementsByTagNameNS('*', 't');
          for (let i = 0; i < ts.length; i++) val += ts[i].textContent;
        } else {
          const vs = c.getElementsByTagNameNS('*', 'v');
          const raw = vs.length ? vs[0].textContent : '';
          if (type === 's') val = shared[parseInt(raw, 10)] || '';
          else val = raw;
        }
        while (cells.length < idx) cells.push('');
        cells[idx] = val;
      });
      if (cells.some((x) => String(x).trim() !== '')) rows.push(cells);
    });
    return rows;
  }

  function parseFile(file) {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.xlsx')) return file.arrayBuffer().then(parseXLSX);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(parseCSV(e.target.result));
      reader.onerror = () => reject(new Error('读取文件失败'));
      reader.readAsText(file, 'utf-8');
    });
  }

  /* 二维数组 → 卡片草稿。第一行若为表头则跳过 */
  const HEADER_RE = /^(单词|词|单词\/句子|句子|词汇|原文|word|term|vocabulary|front)$/i;
  function rowsToCards(rows) {
    const cards = [];
    let start = 0;
    if (rows.length && HEADER_RE.test(String(rows[0][0] == null ? '' : rows[0][0]).trim())) start = 1;
    for (let i = start; i < rows.length; i++) {
      const r = rows[i] || [];
      const front = String(r[0] == null ? '' : r[0]).trim();
      const back = String(r[1] == null ? '' : r[1]).trim();
      const extra = String(r[2] == null ? '' : r[2]).trim();
      const context = String(r[3] == null ? '' : r[3]).trim();
      if (!front || !back) continue;
      cards.push({ front, back, extra, context });
    }
    return cards;
  }

  return { parseCSV, parsePaste, parseXLSX, parseFile, rowsToCards };
})();
