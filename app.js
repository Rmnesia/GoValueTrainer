/* =========================================================
   围棋官子训练库 · Go Value Trainer
   零依赖原生 JS，数据保存在浏览器 localStorage
   文件：index.html / styles.css / app.js
   ========================================================= */
(function () {
  'use strict';

  /* ---------------- 常量 ---------------- */
  const KEY_DB = 'goyose.db.v1';
  const KEY_SESSION = 'goyose.session.v1';
  const KEY_SETTINGS = 'goyose.settings.v1';
  const DATA_FILE = 'data.json';
  const FS_DB = 'goyose-fs', FS_STORE = 'handles';

  const CELL = 40, PAD = 32;
  const SIZES = [9, 13, 19];
  const COL_LABELS = 'ABCDEFGHJKLMNOPQRST'; // 围棋惯例跳过 I
  const TYPES = [['both', '双先'], ['single', '单先'], ['gote', '后手']];
  const TYPE_LABEL = { both: '双先', single: '单先', gote: '后手', '': '未标注' };
  const STARS = {
    9: [[2, 2], [2, 6], [6, 2], [6, 6], [4, 4]],
    13: [[3, 3], [3, 9], [9, 3], [9, 9], [6, 6]],
    19: [[3, 3], [3, 9], [3, 15], [9, 3], [9, 9], [9, 15], [15, 3], [15, 9], [15, 15]]
  };
  const DEFAULT_FILTERS = { keyword: '', ziMin: '', ziMax: '', muMin: '', muMax: '', types: [], size: '' };
  const HINTS = {
    B: '黑子：点击交叉点落子，再点一次取消；落在判断点上会移除该点及其答案。',
    W: '白子：点击交叉点落子，再点一次取消；落在判断点上会移除该点及其答案。',
    mark: '价值判断点：点击空点添加 A / B / C 标记，再点一次删除；添加后请在右侧填写价值。',
    erase: '橡皮擦：点击交叉点，移除该点的棋子与判断点。'
  };

  /* ---------------- 小工具 ---------------- */
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const key = (x, y) => x + ',' + y;
  const clone = o => JSON.parse(JSON.stringify(o));
  const num = v => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
  const fmt = v => (v == null || v === '' ? '—' : String(v));
  const inBoard = (x, y, n) => { const a = Number(x), b = Number(y); return Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a < n && b >= 0 && b < n; };
  const px = x => PAD + x * CELL;
  const py = y => PAD + y * CELL;
  const coordText = (x, y) => (COL_LABELS[x] || String(x + 1)) + (y + 1);
  const typeClass = t => t || 'muted';

  function letter(i) { // 0 -> A, 25 -> Z, 26 -> AA
    let s = '', n = i + 1;
    while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.add('hidden'), 2600);
  }
  function readJSON(k, fallback) {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function writeJSON(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch (e) { toast('本地保存失败：浏览器存储不可用或空间已满，建议导出备份'); return false; }
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function saveDB() { writeJSON(KEY_DB, db); }
  function saveSettings() { writeJSON(KEY_SETTINGS, settings); }
  function saveSession() { writeJSON(KEY_SESSION, session); }
  function dateStr() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }
  // 内容签名：固定字段顺序，忽略时间戳与格式差异，用于判断 data.json 是否变化
  function signature(positions) {
    return JSON.stringify(positions.map(p => ({
      id: p.id, name: p.name, boardSize: p.boardSize,
      stones: Object.keys(p.stones || {}).sort().map(k => [k, p.stones[k]]),
      marks: (p.marks || []).map(m => [m.x, m.y, m.zi, m.mu, m.type, m.note]),
      note: p.note, demo: !!p.demo
    })));
  }
  function hashText(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  const contentHash = positions => hashText(signature(positions));
  function payloadText() {
    return JSON.stringify({ app: 'GoValueTrainer', version: 1, exportedAt: new Date().toISOString(), positions: db.positions }, null, 2);
  }
  function downloadText(text, filename) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  /* ---------------- 文件句柄持久化（File System Access API） ---------------- */
  function openFS() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no indexedDB'));
      const r = indexedDB.open(FS_DB, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(FS_STORE)) r.result.createObjectStore(FS_STORE); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function getHandle() {
    try {
      const d = await openFS();
      return await new Promise((res, rej) => {
        const q = d.transaction(FS_STORE, 'readonly').objectStore(FS_STORE).get('data');
        q.onsuccess = () => res(q.result || null);
        q.onerror = () => rej(q.error);
      });
    } catch (e) { return null; }
  }
  async function setHandle(h) {
    try {
      const d = await openFS();
      await new Promise((res, rej) => {
        const t = d.transaction(FS_STORE, 'readwrite');
        t.objectStore(FS_STORE).put(h, 'data');
        t.oncomplete = res; t.onerror = () => rej(t.error);
      });
      return true;
    } catch (e) { return false; }
  }
  async function readHandle(h) {
    if (h.queryPermission && await h.queryPermission({ mode: 'readwrite' }) !== 'granted') return null;
    const f = await h.getFile();
    return await f.text();
  }
  async function writeHandle(h, text) {
    if (h.queryPermission) {
      let perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && h.requestPermission) perm = await h.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') throw new Error('没有文件写入权限');
    }
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
  }

  /* ---------------- 数据规范化 ---------------- */
  function normalize(p) {
    p = p || {};
    const size = SIZES.includes(+p.boardSize) ? +p.boardSize : 9;
    const stones = {}, raw = p.stones;
    if (Array.isArray(raw)) {
      raw.forEach(s => { if (s && inBoard(s.x, s.y, size) && (s.color === 'B' || s.color === 'W')) stones[key(+s.x, +s.y)] = s.color; });
    } else if (raw && typeof raw === 'object') {
      Object.keys(raw).forEach(k => {
        const parts = k.split(',');
        if (inBoard(parts[0], parts[1], size) && (raw[k] === 'B' || raw[k] === 'W')) stones[key(+parts[0], +parts[1])] = raw[k];
      });
    }
    const marks = (Array.isArray(p.marks) ? p.marks : [])
      .filter(m => m && inBoard(m.x, m.y, size)).slice(0, 52)
      .map(m => ({
        id: String(m.id || uid()), x: +m.x, y: +m.y,
        zi: num(m.zi), mu: num(m.mu),
        type: TYPES.some(t => t[0] === m.type) ? m.type : '',
        note: String(m.note == null ? '' : m.note)
      }));
    return {
      id: String(p.id || uid()),
      name: String(p.name == null ? '' : p.name),
      boardSize: size, stones, marks,
      note: String(p.note == null ? '' : p.note),
      demo: !!p.demo,
      createdAt: +p.createdAt || Date.now(),
      updatedAt: +p.updatedAt || Date.now()
    };
  }
  function stoneMap(pairs) { const o = {}; pairs.forEach(([k, c]) => { o[k] = c; }); return o; }

  function demoPositions() {
    const now = Date.now();
    const note = '演示局面：仅用于体验录入 / 筛选 / 测试流程，标注价值为占位示例，请按自己的教材核对后修改或删除。';
    return [
      normalize({
        id: uid(), name: '演示｜一路边界的收束', boardSize: 9, demo: true, createdAt: now, updatedAt: now, note,
        stones: stoneMap([['1,2', 'B'], ['2,2', 'B'], ['3,2', 'B'], ['4,2', 'B'], ['5,2', 'B'],
          ['1,3', 'W'], ['2,3', 'W'], ['3,3', 'W'], ['4,3', 'W'], ['5,3', 'W'], ['1,4', 'B'], ['5,4', 'B']]),
        marks: [
          { x: 6, y: 3, zi: 1, mu: 2, type: 'gote', note: '示例：后手官子' },
          { x: 6, y: 2, zi: 0.5, mu: 1, type: 'single', note: '示例：单先 / 逆官子' }
        ]
      }),
      normalize({
        id: uid(), name: '演示｜两块之间的先手点', boardSize: 9, demo: true, createdAt: now, updatedAt: now, note,
        stones: stoneMap([['3,1', 'B'], ['4,1', 'B'], ['3,2', 'B'], ['4,2', 'B'], ['3,3', 'W'], ['4,3', 'W'],
          ['7,5', 'B'], ['8,5', 'B'], ['7,6', 'B'], ['8,6', 'B'], ['7,7', 'W'], ['8,7', 'W']]),
        marks: [
          { x: 5, y: 2, zi: 2, mu: 4, type: 'both', note: '示例：双方先手' },
          { x: 7, y: 4, zi: 1, mu: 2, type: 'gote', note: '' }
        ]
      }),
      normalize({
        id: uid(), name: '演示｜13 路局部官子', boardSize: 13, demo: true, createdAt: now, updatedAt: now, note,
        stones: stoneMap([['4,4', 'B'], ['5,4', 'B'], ['6,4', 'B'], ['7,4', 'B'], ['8,4', 'B'],
          ['4,5', 'W'], ['5,5', 'W'], ['6,5', 'W'], ['7,5', 'W'], ['8,5', 'W']]),
        marks: [
          { x: 9, y: 4, zi: 1.5, mu: 3, type: 'single', note: '示例：单方先手' },
          { x: 9, y: 5, zi: 1, mu: 2, type: 'gote', note: '' }
        ]
      })
    ];
  }

  /* ---------------- 全局状态 ---------------- */
  let db, settings, session, draft, savedSnapshot = '';
  let undoStack = [], currentTool = 'B', currentView = 'library', pendingImport = null;
  let fileHandle = null, fileMode = 'none'; // none | handle | fetch | missing | error

  function emptyPosition() {
    return { id: null, name: '', boardSize: settings.lastSize || 9, stones: {}, marks: [], note: '', demo: false, createdAt: Date.now(), updatedAt: Date.now() };
  }
  function draftData() {
    return { name: draft.name, boardSize: draft.boardSize, stones: draft.stones, marks: draft.marks, note: draft.note };
  }
  function isDirty() { return JSON.stringify(draftData()) !== savedSnapshot; }
  function updateDirty() {
    const d = isDirty();
    $('#dirty-dot').classList.toggle('on', d);
    $('#dirty-dot').title = d ? '有未保存的修改' : '已保存';
  }
  function loadForm() {
    $('#pos-name').value = draft.name || '';
    $('#pos-size').value = String(draft.boardSize);
    $('#pos-note').value = draft.note || '';
  }
  function newDraft(skipDirty) {
    if (!skipDirty && isDirty() && !confirm('当前编辑尚未保存，确定放弃修改并新建局面吗？')) return false;
    draft = emptyPosition();
    undoStack = [];
    loadForm();
    savedSnapshot = JSON.stringify(draftData());
    return true;
  }

  /* ---------------- 筛选 ---------------- */
  function inRange(v, min, max) {
    const lo = (min === '' || min == null) ? null : Number(min);
    const hi = (max === '' || max == null) ? null : Number(max);
    if (lo == null && hi == null) return true;
    if (v == null || !Number.isFinite(Number(v))) return false;
    const n = Number(v);
    if (lo != null && Number.isFinite(lo) && n < lo) return false;
    if (hi != null && Number.isFinite(hi) && n > hi) return false;
    return true;
  }
  function matches(p, f, kw) {
    if (f.size && +p.boardSize !== +f.size) return false;
    if (kw) {
      const hay = [p.name, p.note].concat(p.marks.map(m => m.note)).join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    const types = f.types || [];
    const ms = p.marks.filter(m => !types.length || types.includes(m.type || ''));
    if (!ms.length) return false;
    return ms.some(m => inRange(m.zi, f.ziMin, f.ziMax) && inRange(m.mu, f.muMin, f.muMax));
  }
  function filtered() {
    const f = settings.filters, kw = String(f.keyword || '').trim().toLowerCase();
    return db.positions.filter(p => matches(p, f, kw));
  }
  function filterLabel() {
    const f = settings.filters, parts = [];
    if (f.size) parts.push(f.size + ' 路');
    if ((f.types || []).length) parts.push(f.types.map(t => TYPE_LABEL[t] || t).join(' / '));
    if (f.ziMin !== '' || f.ziMax !== '') parts.push('子 ' + (f.ziMin || '0') + '–' + (f.ziMax || '∞'));
    if (f.muMin !== '' || f.muMax !== '') parts.push('目 ' + (f.muMin || '0') + '–' + (f.muMax || '∞'));
    if (f.keyword) parts.push('关键词「' + f.keyword + '」');
    return parts.length ? parts.join(' · ') : '全部局面';
  }
  function persistFilters() {
    saveSettings(); renderList();
    if (currentView === 'test') renderTest();
  }
  function syncFilterUI() {
    $$('[data-filter]').forEach(el => { const v = settings.filters[el.dataset.filter]; el.value = v == null ? '' : v; });
    $$('[data-filter-type]').forEach(el => { el.checked = (settings.filters.types || []).includes(el.dataset.filterType); });
    $$('[data-setting]').forEach(el => { el.checked = !!settings[el.dataset.setting]; });
  }

  /* ---------------- SVG 棋盘 ---------------- */
  function defs(mode) { // 两个棋盘同时存在，渐变 id 必须唯一
    return '<defs>' +
      '<radialGradient id="gBlack-' + mode + '" cx="34%" cy="28%" r="78%"><stop offset="0%" stop-color="#5c5c5c"/><stop offset="55%" stop-color="#242424"/><stop offset="100%" stop-color="#050505"/></radialGradient>' +
      '<radialGradient id="gWhite-' + mode + '" cx="34%" cy="28%" r="78%"><stop offset="0%" stop-color="#ffffff"/><stop offset="68%" stop-color="#f4f0e8"/><stop offset="100%" stop-color="#cfc6b4"/></radialGradient>' +
      '</defs>';
  }
  function stoneSVG(cx, cy, c, mode) {
    const r = CELL * 0.455;
    if (c === 'B') return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="url(#gBlack-' + mode + ')" stroke="#111" stroke-width=".8"/>' +
      '<ellipse cx="' + (cx - 4.5) + '" cy="' + (cy - 5.5) + '" rx="' + (r * 0.36) + '" ry="' + (r * 0.24) + '" fill="rgba(255,255,255,.13)"/>';
    return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="url(#gWhite-' + mode + ')" stroke="#8b7c60" stroke-width=".8"/>';
  }
  function markColor(type, revealed) {
    if (!revealed) return '#c2410c';
    return { both: '#b91c1c', single: '#b45309', gote: '#1d4ed8' }[type] || '#6b7280';
  }
  function markSVG(cx, cy, label, color) {
    return '<g><circle cx="' + cx + '" cy="' + cy + '" r="14.5" fill="' + color + '" stroke="#fff" stroke-width="2.4"/>' +
      '<text x="' + cx + '" y="' + (cy + 5.2) + '" text-anchor="middle" class="mark-letter">' + esc(label) + '</text></g>';
  }
  function renderBoard(sel, pos, mode, revealed) {
    const svg = $(sel);
    if (!svg || !pos) return;
    const n = +pos.boardSize, S = (n - 1) * CELL + 2 * PAD, end = PAD + (n - 1) * CELL;
    let s = defs(mode) + '<rect x="0" y="0" width="' + S + '" height="' + S + '" rx="6" fill="#dcb168"/>' +
      '<rect x="1" y="1" width="' + (S - 2) + '" height="' + (S - 2) + '" rx="6" fill="none" stroke="#a8792f" stroke-width="1.5"/>';
    for (let i = 0; i < n; i++) {
      const p = PAD + i * CELL, cls = (i === 0 || i === n - 1) ? 'grid edge' : 'grid';
      s += '<line x1="' + PAD + '" y1="' + p + '" x2="' + end + '" y2="' + p + '" class="' + cls + '"/>';
      s += '<line x1="' + p + '" y1="' + PAD + '" x2="' + p + '" y2="' + end + '" class="' + cls + '"/>';
    }
    (STARS[n] || []).forEach(([x, y]) => { s += '<circle cx="' + px(x) + '" cy="' + py(y) + '" r="3.6" class="star"/>'; });
    if (settings.showCoords) {
      for (let i = 0; i < n; i++) {
        const p = PAD + i * CELL, c = COL_LABELS[i] || '', row = i + 1;
        s += '<text x="' + p + '" y="' + (PAD - 12) + '" text-anchor="middle" class="coord">' + c + '</text>';
        s += '<text x="' + p + '" y="' + (S - 10) + '" text-anchor="middle" class="coord">' + c + '</text>';
        s += '<text x="12" y="' + (p + 4) + '" text-anchor="middle" class="coord">' + row + '</text>';
        s += '<text x="' + (S - 12) + '" y="' + (p + 4) + '" text-anchor="middle" class="coord">' + row + '</text>';
      }
    }
    Object.keys(pos.stones).forEach(k => {
      const parts = k.split(',');
      if (inBoard(parts[0], parts[1], n)) s += stoneSVG(px(+parts[0]), py(+parts[1]), pos.stones[k], mode);
    });
    (pos.marks || []).forEach((m, i) => {
      if (inBoard(m.x, m.y, n)) s += markSVG(px(m.x), py(m.y), letter(i), markColor(m.type, mode === 'test' && revealed));
    });
    if (mode === 'edit') {
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        s += '<rect class="hit" data-x="' + x + '" data-y="' + y + '" x="' + (px(x) - CELL / 2) + '" y="' + (py(y) - CELL / 2) +
          '" width="' + CELL + '" height="' + CELL + '" fill="transparent"/>';
      }
    }
    svg.setAttribute('viewBox', '0 0 ' + S + ' ' + S);
    svg.innerHTML = s;
  }
  function thumbnail(p) {
    const n = +p.boardSize, S = 100, pad = 8, c = (S - 2 * pad) / (n - 1);
    let s = '<svg viewBox="0 0 ' + S + ' ' + S + '" class="thumb-svg" aria-hidden="true"><rect width="' + S + '" height="' + S + '" rx="5" fill="#dcb168"/>';
    for (let i = 0; i < n; i++) {
      const q = pad + i * c;
      s += '<line x1="' + pad + '" y1="' + q + '" x2="' + (S - pad) + '" y2="' + q + '" stroke="#7b5327" stroke-width=".75"/>';
      s += '<line x1="' + q + '" y1="' + pad + '" x2="' + q + '" y2="' + (S - pad) + '" stroke="#7b5327" stroke-width=".75"/>';
    }
    Object.keys(p.stones).forEach(k => {
      const parts = k.split(',');
      if (!inBoard(parts[0], parts[1], n)) return;
      const b = p.stones[k] === 'B';
      s += '<circle cx="' + (pad + +parts[0] * c) + '" cy="' + (pad + +parts[1] * c) + '" r="' + (c * 0.44) +
        '" fill="' + (b ? '#1b1b1b' : '#faf7f0') + '" stroke="' + (b ? '#000' : '#9c8a6a') + '" stroke-width=".6"/>';
    });
    (p.marks || []).forEach(m => {
      if (inBoard(m.x, m.y, n)) s += '<circle cx="' + (pad + m.x * c) + '" cy="' + (pad + m.y * c) + '" r="' + (c * 0.4) + '" fill="none" stroke="#c2410c" stroke-width="2"/>';
    });
    return s + '</svg>';
  }

  /* ---------------- 编辑操作 ---------------- */
  function editSnapshot() { return { stones: draft.stones, marks: draft.marks, boardSize: draft.boardSize }; }
  function pushUndo() { undoStack.push(clone(editSnapshot())); if (undoStack.length > 60) undoStack.shift(); }
  function afterEdit() {
    const last = undoStack[undoStack.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(editSnapshot())) undoStack.pop();
    renderEditor();
  }
  function undo() {
    const s = undoStack.pop();
    if (!s) { toast('没有可撤销的操作'); return; }
    draft.stones = s.stones; draft.marks = s.marks; draft.boardSize = s.boardSize;
    loadForm(); renderEditor(); toast('已撤销上一步');
  }
  function onBoardClick(hit) {
    const x = +hit.dataset.x, y = +hit.dataset.y, k = key(x, y);
    pushUndo();
    const mi = draft.marks.findIndex(m => m.x === x && m.y === y);
    if (currentTool === 'erase') {
      delete draft.stones[k];
      if (mi >= 0) draft.marks.splice(mi, 1);
    } else if (currentTool === 'B' || currentTool === 'W') {
      if (mi >= 0) draft.marks.splice(mi, 1);
      if (draft.stones[k] === currentTool) delete draft.stones[k];
      else draft.stones[k] = currentTool;
    } else if (currentTool === 'mark') {
      if (mi >= 0) draft.marks.splice(mi, 1);
      else {
        delete draft.stones[k];
        draft.marks.push({ id: uid(), x, y, zi: null, mu: null, type: '', note: '' });
      }
    }
    afterEdit();
  }
  function setTool(t) {
    if (!HINTS[t]) return;
    currentTool = t; settings.tool = t; saveSettings();
    $$('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
    updateHint();
  }
  function updateHint() { $('#board-hint').textContent = HINTS[currentTool] || ''; }
  function changeSize(n) {
    if (!SIZES.includes(n) || n === +draft.boardSize) return;
    const outStones = Object.keys(draft.stones).filter(k => { const a = k.split(','); return !inBoard(a[0], a[1], n); });
    const outMarks = draft.marks.filter(m => !inBoard(m.x, m.y, n));
    if ((outStones.length || outMarks.length) &&
      !confirm('改为 ' + n + ' 路会移除范围外的 ' + outStones.length + ' 颗棋子、' + outMarks.length + ' 个判断点，确定吗？')) {
      $('#pos-size').value = String(draft.boardSize); return;
    }
    pushUndo();
    outStones.forEach(k => delete draft.stones[k]);
    draft.marks = draft.marks.filter(m => inBoard(m.x, m.y, n));
    draft.boardSize = n;
    settings.lastSize = n; saveSettings();
    afterEdit();
  }

  /* ---------------- 渲染：编辑器 / 答案 ---------------- */
  function renderAnswers() {
    const box = $('#answer-list');
    $('#mark-count').textContent = draft.marks.length ? draft.marks.length + ' 个' : '';
    if (!draft.marks.length) {
      box.innerHTML = '<div class="empty small">还没有判断点。<br>选择「价值判断点」工具，在棋盘上点击空点添加。</div>';
      return;
    }
    box.innerHTML = draft.marks.map((m, i) => {
      const opts = [['', '未标注']].concat(TYPES)
        .map(([v, l]) => '<option value="' + v + '"' + ((m.type || '') === v ? ' selected' : '') + '>' + l + '</option>').join('');
      return '<div class="answer-card">' +
        '<div class="answer-head"><span class="mark-badge">' + letter(i) + '</span>' +
        '<span class="coord-text">' + esc(coordText(m.x, m.y)) + '</span>' +
        '<button class="icon-btn" data-action="remove-mark" data-i="' + i + '" title="删除该判断点">×</button></div>' +
        '<div class="field-row">' +
        '<label>数子法（子）<input type="number" step="0.5" min="0" class="input" data-field="zi" data-i="' + i + '" value="' + (m.zi == null ? '' : m.zi) + '" placeholder="如 1"></label>' +
        '<label>数目法（目）<input type="number" step="0.5" min="0" class="input" data-field="mu" data-i="' + i + '" value="' + (m.mu == null ? '' : m.mu) + '" placeholder="如 2"></label>' +
        '</div>' +
        '<label class="field">先手性质<select class="input" data-field="type" data-i="' + i + '">' + opts + '</select></label>' +
        '<input class="input" data-field="note" data-i="' + i + '" value="' + esc(m.note) + '" placeholder="该点备注（可选）">' +
        '</div>';
    }).join('');
  }
  function renderEditor() {
    renderBoard('#board', draft, 'edit', false);
    renderAnswers();
    $('#pos-size').value = String(draft.boardSize);
    updateDirty();
    updateHint();
  }

  /* ---------------- 渲染：局面列表 ---------------- */
  function summaryTags(p) {
    if (!p.marks.length) return '<span class="tag muted">无判断点</span>';
    return p.marks.slice(0, 3).map(m =>
      '<span class="tag ' + typeClass(m.type) + '">' + esc(TYPE_LABEL[m.type || ''] || '未标注') +
      ' · ' + esc(fmt(m.zi)) + '子 / ' + esc(fmt(m.mu)) + '目</span>'
    ).join('') + (p.marks.length > 3 ? '<span class="tag muted">+' + (p.marks.length - 3) + '</span>' : '');
  }
  function renderList() {
    const list = filtered();
    $('#list-count').textContent = list.length + ' / ' + db.positions.length;
    $('#test-count').textContent = list.length ? '（' + list.length + '）' : '';
    const box = $('#position-list');
    if (!db.positions.length) {
      box.innerHTML = '<div class="empty">题库还是空的。<br>点上方「＋ 新建局面」开始录入。</div>';
      return;
    }
    if (!list.length) {
      box.innerHTML = '<div class="empty">没有符合当前筛选条件的局面。<br>可以放宽价值范围或点「重置筛选」。</div>';
      return;
    }
    box.innerHTML = list.map(p =>
      '<div class="pos-item' + (draft && draft.id === p.id ? ' active' : '') + '" data-action="load-position" data-id="' + esc(p.id) + '">' +
      '<div class="thumb">' + thumbnail(p) + '</div>' +
      '<div class="pos-meta">' +
      '<div class="pos-title">' + esc(p.name || '未命名局面') + '</div>' +
      '<div class="pos-sub">' + p.boardSize + ' 路 · ' + p.marks.length + ' 个判断点' + (p.demo ? ' · <span class="badge-demo">演示</span>' : '') + '</div>' +
      '<div class="pos-tags">' + summaryTags(p) + '</div>' +
      '</div>' +
      '<button class="icon-btn del" data-action="delete-position-by-id" data-id="' + esc(p.id) + '" title="删除该局面">×</button>' +
      '</div>'
    ).join('');
  }

  /* ---------------- 保存 / 载入 / 删除 ---------------- */
  function savePosition() {
    const f = draftData();
    if (!f.marks.length) { toast('请先在棋盘上放置至少一个价值判断点'); return; }
    const unfilled = f.marks.filter(m => m.zi == null && m.mu == null).length;
    const noType = f.marks.filter(m => !m.type).length;
    if ((unfilled || noType) && !confirm('有 ' + unfilled + ' 个判断点未填价值、' + noType + ' 个未标注先手性质，仍要保存吗？')) return;
    if (draft.id) {
      const i = db.positions.findIndex(p => p.id === draft.id);
      if (i >= 0) db.positions[i] = Object.assign({}, db.positions[i], f, { updatedAt: Date.now() });
      else { draft.id = uid(); db.positions.push(Object.assign({}, f, { id: draft.id, demo: false, createdAt: Date.now(), updatedAt: Date.now() })); }
    } else {
      draft.id = uid(); draft.createdAt = Date.now(); draft.updatedAt = Date.now();
      db.positions.push(clone(draft));
    }
    settings.lastSize = draft.boardSize;
    saveDB(); saveSettings();
    savedSnapshot = JSON.stringify(draftData());
    renderAll();
    exportDataFile('save'); // 点保存就导出 / 写回同目录 data.json
  }
  function loadPosition(id) {
    if (isDirty() && !confirm('当前编辑尚未保存，确定放弃修改并切换局面吗？')) return;
    const p = db.positions.find(x => x.id === id);
    if (!p) { toast('该局面已不存在'); return; }
    draft = clone(p); undoStack = []; loadForm();
    savedSnapshot = JSON.stringify(draftData());
    renderAll(); switchView('library');
  }
  function deletePosition(id) {
    const p = db.positions.find(x => x.id === id);
    if (!p) return;
    if (!confirm('确定删除「' + (p.name || '未命名局面') + '」吗？此操作不可撤销。')) return;
    db.positions = db.positions.filter(x => x.id !== id);
    saveDB();
    if (session) {
      session.ids = session.ids.filter(x => x !== id);
      session.index = Math.max(0, Math.min(session.index, session.ids.length));
      saveSession();
    }
    if (draft.id === id) newDraft(true);
    renderAll();
    afterChange();
    toast('已删除该局面');
  }

  /* ---------------- 测试训练 ---------------- */
  function startTest() {
    const list = filtered();
    if (!list.length) { toast('当前筛选没有可用局面，请先调整筛选条件'); return; }
    if (session && session.index < session.ids.length &&
      !confirm('已有进行中的测试，重新开始会重置进度，确定吗？')) return;
    session = { ids: shuffle(list.map(p => p.id)), index: 0, revealed: false, label: filterLabel(), startedAt: Date.now() };
    saveSession(); switchView('test'); renderTest();
    toast('已生成 ' + session.ids.length + ' 道题，本轮不会重复');
  }
  function reveal() {
    if (!session || session.index >= session.ids.length) return;
    session.revealed = true; saveSession(); renderTest();
  }
  function nextQuestion() {
    if (!session) return;
    session.index++; session.revealed = false; saveSession(); renderTest();
  }
  function restartTest() {
    if (!session) return;
    if (!confirm('重新洗牌会清空本轮进度，用同一批局面再练一轮，确定吗？')) return;
    session.ids = shuffle(session.ids); session.index = 0; session.revealed = false;
    saveSession(); renderTest(); toast('已重新洗牌');
  }
  function renderTestMarks(p) {
    const box = $('#test-marks');
    if (!p.marks.length) { box.innerHTML = '<div class="empty small">该局面没有标记的判断点。</div>'; return; }
    if (!session.revealed) {
      box.innerHTML = p.marks.map((m, i) =>
        '<div class="quiz-row"><span class="mark-badge">' + letter(i) + '</span>' +
        '<span>' + esc(coordText(m.x, m.y)) + ' 点</span>' +
        '<span class="quiz-q">? 子 / ? 目 · ? 先</span></div>'
      ).join('');
    } else {
      box.innerHTML = p.marks.map((m, i) =>
        '<div class="answer-reveal ' + typeClass(m.type) + '">' +
        '<div class="ar-head"><span class="mark-badge">' + letter(i) + '</span>' +
        '<b>' + esc(coordText(m.x, m.y)) + '</b>' +
        '<span class="tag ' + typeClass(m.type) + '">' + esc(TYPE_LABEL[m.type || ''] || '未标注') + '</span></div>' +
        '<div class="ar-values"><div><span>数子法</span><strong>' + esc(fmt(m.zi)) + ' 子</strong></div>' +
        '<div><span>数目法</span><strong>' + esc(fmt(m.mu)) + ' 目</strong></div></div>' +
        (m.note ? '<div class="ar-note">' + esc(m.note) + '</div>' : '') +
        '</div>'
      ).join('');
    }
  }
  function renderIdle() {
    const n = filtered().length;
    $('#idle-count').textContent = n
      ? '当前筛选命中 ' + n + ' 个局面，可生成 ' + n + ' 道不重复题目。'
      : '当前筛选没有命中局面，请返回局面库调整条件或新建局面。';
    const btn = $('#test-idle [data-action="start-test"]');
    if (btn) btn.disabled = !n;
  }
  function renderTest() {
    const idle = $('#test-idle'), grid = $('#test-grid');
    if (session) {
      let changed = false;
      while (session.index < session.ids.length && !db.positions.some(p => p.id === session.ids[session.index])) { session.index++; changed = true; }
      if (session.index > session.ids.length) { session.index = session.ids.length; changed = true; }
      if (changed) saveSession();
    }
    if (!session || !session.ids.length) {
      idle.classList.remove('hidden'); grid.classList.add('hidden'); renderIdle(); return;
    }
    idle.classList.add('hidden'); grid.classList.remove('hidden');
    const total = session.ids.length, finished = session.index >= total;
    $('#progress-text').textContent = finished ? '已完成 ' + total + ' / ' + total + ' 题' : '第 ' + (session.index + 1) + ' / ' + total + ' 题';
    $('#progress-fill').style.width = (session.index / total * 100) + '%';
    $('#filter-summary').textContent = '题单范围：' + (session.label || '全部局面');
    $('#reveal-btn').classList.add('hidden');
    $('#next-btn').classList.add('hidden');
    if (finished) {
      const last = db.positions.find(x => x.id === session.ids[total - 1]);
      if (last) renderBoard('#test-board', last, 'test', true);
      $('#test-name').textContent = '本轮完成';
      $('#test-note').textContent = '同一批局面已各出现过一次。可以重新洗牌再练一轮。';
      $('#test-marks').innerHTML = '<div class="finish-box"><h3>全部完成</h3><p>共 ' + total + ' 个局面，本轮没有重复出题。<br>可点「重新洗牌一轮」再练，或返回局面库调整筛选范围。</p></div>';
      return;
    }
    const p = db.positions.find(x => x.id === session.ids[session.index]);
    if (!p) return;
    renderBoard('#test-board', p, 'test', session.revealed);
    $('#test-name').textContent = p.name || '未命名局面';
    $('#test-note').textContent = p.note || '';
    renderTestMarks(p);
    $('#reveal-btn').classList.toggle('hidden', !!session.revealed);
    $('#next-btn').classList.toggle('hidden', !session.revealed);
  }

  /* ---------------- 同目录 data.json 同步 ---------------- */
  function resetDraftFromDB() {
    draft = db.positions.length ? clone(db.positions[0]) : emptyPosition();
    undoStack = [];
    loadForm();
    savedSnapshot = JSON.stringify(draftData());
  }
  function updateSyncStatus(mode) {
    if (mode) fileMode = mode;
    const el = $('#sync-status');
    if (el) {
      let s;
      if (fileMode === 'handle') s = '<b class="ok">已连接同目录 data.json</b>：启动自动读取，保存局面静默写回文件。';
      else if (fileMode === 'fetch') s = '<b class="ok">已自动读取同目录 data.json</b>：保存局面会直接导出 data.json；连接一次文件后可静默写回。';
      else if (fileMode === 'download') s = '<b class="warn">已导出 data.json（浏览器下载目录）</b>：把它放回 train.html 同目录即可；或点「连接 data.json」一次，以后保存自动写回。';
      else if (fileMode === 'error') s = '<b class="warn">data.json 解析失败</b>：请检查是否为导出的 JSON 题库文件。';
      else if (fileMode === 'missing') s = '<b class="warn">未能自动读取 data.json</b>：直接双击打开（file://）时浏览器禁止读取本地文件，请点「连接 data.json」一次，或改用静态服务器打开。';
      else s = '正在检查同目录 data.json…';
      if (settings.pendingExport) s += ' <b class="warn">本地有尚未写回文件的改动</b>，可点「立即导出 data.json」。';
      el.innerHTML = s;
    }
    renderTopStat();
  }
  function markPending() {
    settings.pendingExport = true; saveSettings(); updateSyncStatus();
  }
  function afterChange() { // 删除 / 导入 / 清空等改动：已连接则静默写回，否则标记待导出
    if (fileHandle) exportDataFile('auto');
    else markPending();
  }
  function applyDataFile(text, opts) {
    opts = opts || {};
    let payload;
    try { payload = JSON.parse(text); }
    catch (e) { updateSyncStatus('error'); toast('data.json 不是合法 JSON'); return false; }
    const arr = Array.isArray(payload) ? payload : (payload && payload.positions);
    if (!Array.isArray(arr)) { updateSyncStatus('error'); toast('data.json 缺少 positions 数组'); return false; }
    const incoming = arr.map(normalize).filter(p => p.marks.length || Object.keys(p.stones).length);
    const h = contentHash(incoming);
    if (opts.auto && settings.dataFileHash === h && !opts.force) {
      updateSyncStatus(fileHandle ? 'handle' : 'fetch'); // 已连接文件优先，避免启动异步读取回退状态
      return true;
    }
    let positions = incoming, keep = [];
    if (settings.pendingExport) { // 有本地未导出的新增局面时保留，避免覆盖丢失
      const ids = new Set(incoming.map(p => p.id));
      db.positions.forEach(p => { if (!ids.has(p.id)) keep.push(p); });
      if (keep.length) positions = incoming.concat(keep);
    }
    db.positions = positions;
    saveDB();
    settings.dataFileHash = contentHash(incoming);
    settings.pendingExport = keep.length > 0;
    saveSettings();
    if (session) {
      const ids = new Set(positions.map(p => p.id));
      session.ids = session.ids.filter(id => ids.has(id));
      session.index = Math.max(0, Math.min(session.index, session.ids.length));
      saveSession();
    }
    resetDraftFromDB();
    fileMode = (fileHandle || opts.source === 'handle') ? 'handle' : 'fetch';
    renderAll();
    toast('已从 data.json 导入 ' + incoming.length + ' 个局面' + (keep.length ? '（保留 ' + keep.length + ' 个本地新增）' : ''));
    return true;
  }
  async function autoLoadDataFile(opts) {
    opts = opts || {};
    if (!fileHandle) fileHandle = await getHandle();
    let text = null, source = '';
    if (fileHandle) {
      try { text = await readHandle(fileHandle); if (text != null) source = 'handle'; }
      catch (e) { text = null; }
    }
    if (text == null && location.protocol !== 'file:') {
      try {
        const r = await fetch('./' + DATA_FILE, { cache: 'no-store' });
        if (r.ok) { text = await r.text(); source = 'fetch'; }
      } catch (e) { /* 404 或跨域，交给状态面板说明 */ }
    }
    if (text == null) {
      updateSyncStatus('missing');
      if (opts.force) toast('未找到可读取的 data.json');
      return false;
    }
    return applyDataFile(text, { auto: !opts.force, force: !!opts.force, source });
  }
  async function connectDataFile() {
    if (!window.showOpenFilePicker) { toast('当前浏览器不支持文件连接，请用「选择 JSON 文件」手动导入'); return; }
    try {
      const picked = await window.showOpenFilePicker({
        multiple: false,
        types: [{ description: 'JSON 题库', accept: { 'application/json': ['.json'] } }]
      });
      const h = picked && picked[0];
      if (!h) return;
      fileHandle = h;
      await setHandle(h);
      const f = await h.getFile();
      const text = await f.text();
      if (applyDataFile(text, { force: true, source: 'handle' }))
        toast('已连接 ' + f.name + '，之后启动自动读取、保存自动写回');
    } catch (e) {
      if (e && e.name !== 'AbortError') toast('连接失败：' + (e.message || e.name));
    }
  }
  function afterExport(msg, quiet) {
    settings.dataFileHash = contentHash(db.positions);
    settings.pendingExport = false;
    saveSettings();
    fileMode = fileHandle ? 'handle' : (fileMode === 'fetch' ? 'fetch' : 'download');
    updateSyncStatus();
    if (!quiet) toast(msg);
  }
  async function exportDataFile(trigger) { // trigger: user | save | auto
    const text = payloadText();
    if (fileHandle) {
      try {
        await writeHandle(fileHandle, text);
        afterExport(trigger === 'auto' ? '已自动写回 data.json' : '已保存到 data.json', trigger === 'auto');
        return true;
      } catch (e) {
        if (trigger === 'auto') { markPending(); toast('写回 data.json 失败：' + (e.message || e.name) + '；改动仍在本机'); return false; }
      }
    }
    if ((trigger === 'user' || trigger === 'save') && window.showSaveFilePicker) {
      try {
        const h = await window.showSaveFilePicker({
          suggestedName: DATA_FILE,
          types: [{ description: 'JSON 题库', accept: { 'application/json': ['.json'] } }]
        });
        fileHandle = h;
        await setHandle(h);
        await writeHandle(h, text);
        afterExport('已保存到 data.json，之后保存将自动写回');
        return true;
      } catch (e) {
        if (e && e.name === 'AbortError') { toast('已取消导出，局面仍保存在本机'); return false; }
      }
    }
    if (trigger === 'auto') { markPending(); return false; }
    downloadText(text, DATA_FILE);
    afterExport('已导出 data.json（浏览器下载目录），请放回 train.html 同目录');
    return true;
  }

  /* ---------------- 数据管理 ---------------- */
  function exportData() {
    downloadText(payloadText(), '官子训练库_' + dateStr() + '.json');
    toast('已导出备份（' + db.positions.length + ' 个局面）');
  }
  function onImportFile(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const arr = Array.isArray(data) ? data : (data && data.positions);
        if (!Array.isArray(arr)) throw new Error('缺少 positions 数组');
        pendingImport = arr.map(normalize).filter(p => p.marks.length || Object.keys(p.stones).length);
        $('#import-status').textContent = '已读取「' + file.name + '」，解析出 ' + pendingImport.length + ' 个有效局面。请选择「合并导入」或「覆盖导入」。';
        toast('文件解析完成');
      } catch (err) {
        pendingImport = null;
        $('#import-status').textContent = '解析失败：' + err.message;
        toast('JSON 解析失败');
      }
    };
    reader.onerror = () => { pendingImport = null; toast('文件读取失败'); };
    reader.readAsText(file, 'utf-8');
    input.value = '';
  }
  function importData(mode) {
    if (!pendingImport || !pendingImport.length) { toast('请先选择并解析 JSON 备份文件'); return; }
    if (mode === 'replace' && !confirm('覆盖导入会删除现有的 ' + db.positions.length + ' 个局面，确定吗？')) return;
    const incoming = pendingImport.map(p => clone(p));
    if (mode === 'replace') {
      db.positions = incoming.map(p => Object.assign({}, p, { id: uid(), createdAt: Date.now(), updatedAt: Date.now() }));
      session = null; saveSession();
      draft = emptyPosition(); undoStack = []; loadForm(); savedSnapshot = JSON.stringify(draftData());
    } else {
      const ids = new Set(db.positions.map(p => p.id));
      incoming.forEach(p => {
        if (!p.id || ids.has(p.id)) p.id = uid();
        ids.add(p.id); p.updatedAt = Date.now(); p.createdAt = p.createdAt || Date.now();
        db.positions.push(p);
      });
    }
    saveDB(); pendingImport = null;
    $('#import-status').textContent = (mode === 'replace' ? '覆盖' : '合并') + '导入完成，当前共 ' + db.positions.length + ' 个局面。';
    renderAll(); afterChange(); toast('导入完成');
  }
  function renderData() {
    const ps = db.positions;
    const marks = ps.reduce((a, p) => a + p.marks.length, 0);
    const byType = { both: 0, single: 0, gote: 0, '': 0 };
    ps.forEach(p => p.marks.forEach(m => { byType[m.type || ''] = (byType[m.type || ''] || 0) + 1; }));
    const bySize = { 9: 0, 13: 0, 19: 0 };
    ps.forEach(p => { bySize[p.boardSize] = (bySize[p.boardSize] || 0) + 1; });
    const demo = ps.filter(p => p.demo).length;
    $('#stats').innerHTML =
      '<div class="stat-grid">' +
      '<div class="stat-card"><span>局面总数</span><strong>' + ps.length + '</strong></div>' +
      '<div class="stat-card"><span>价值判断点</span><strong>' + marks + '</strong></div>' +
      '<div class="stat-card"><span>双先 / 单先 / 后手</span><strong>' + byType.both + ' / ' + byType.single + ' / ' + byType.gote + '</strong></div>' +
      '<div class="stat-card"><span>未标注性质</span><strong>' + (byType[''] || 0) + '</strong></div>' +
      '<div class="stat-card"><span>9 / 13 / 19 路</span><strong>' + (bySize[9] || 0) + ' / ' + (bySize[13] || 0) + ' / ' + (bySize[19] || 0) + '</strong></div>' +
      '<div class="stat-card"><span>演示局面</span><strong>' + demo + '</strong></div>' +
      '</div>';
    updateSyncStatus();
  }
  function renderTopStat() {
    const n = db.positions.length, m = db.positions.reduce((a, p) => a + p.marks.length, 0);
    let fs = '未连接 data.json';
    if (settings.pendingExport) fs = '有未写回 data.json 的改动';
    else if (fileMode === 'handle') fs = 'data.json 已连接';
    else if (fileMode === 'fetch' || fileMode === 'download') fs = 'data.json 已同步';
    $('#topstat').innerHTML = '共 <b>' + n + '</b> 个局面 · <b>' + m + '</b> 个判断点<br><span>' + fs + ' · 本机浏览器副本</span>';
  }
  function renderAll() {
    renderTopStat(); renderList(); renderEditor(); renderTest(); renderData();
  }
  function switchView(v) {
    if (!['library', 'test', 'data'].includes(v)) return;
    currentView = v;
    ['library', 'test', 'data'].forEach(k => $('#view-' + k).classList.toggle('hidden', k !== v));
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    if (v === 'test') renderTest();
    if (v === 'data') renderData();
  }

  /* ---------------- 事件 ---------------- */
  function onClick(e) {
    const hit = e.target.closest && e.target.closest('.hit');
    if (hit && currentView === 'library') { onBoardClick(hit); return; }
    const el = e.target.closest && e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    switch (a) {
      case 'switch-view': switchView(el.dataset.view); break;
      case 'tool': setTool(el.dataset.tool); break;
      case 'undo': undo(); break;
      case 'clear-board':
        if (!Object.keys(draft.stones).length && !draft.marks.length) { toast('棋盘已经是空的'); break; }
        if (!confirm('清空当前棋盘上所有棋子与判断点？（可用「撤销」恢复）')) break;
        pushUndo(); draft.stones = {}; draft.marks = []; renderEditor(); toast('已清空，可点「撤销」恢复');
        break;
      case 'new-position': if (newDraft(false)) renderAll(); break;
      case 'save-position': savePosition(); break;
      case 'delete-position':
        if (!draft.id) { toast('当前是未保存的新局面，无需删除'); break; }
        deletePosition(draft.id); break;
      case 'delete-position-by-id': deletePosition(el.dataset.id); break;
      case 'load-position': loadPosition(el.dataset.id); break;
      case 'remove-mark':
        pushUndo(); draft.marks.splice(+el.dataset.i, 1); afterEdit(); break;
      case 'reset-filters':
        settings.filters = clone(DEFAULT_FILTERS); saveSettings(); syncFilterUI(); persistFilters(); toast('筛选已重置'); break;
      case 'start-test': startTest(); break;
      case 'reveal': reveal(); break;
      case 'next-question': nextQuestion(); break;
      case 'restart-test': restartTest(); break;
      case 'export': exportData(); break;
      case 'connect-data-file': connectDataFile(); break;
      case 'export-data-file': exportDataFile('user'); break;
      case 'reload-data-file':
        if (isDirty() && !confirm('当前编辑尚未保存，重新导入会覆盖本机题库，确定吗？')) break;
        autoLoadDataFile({ force: true });
        break;
      case 'import-merge': importData('merge'); break;
      case 'import-replace': importData('replace'); break;
      case 'load-demo': {
        const add = demoPositions();
        db.positions = db.positions.concat(add); saveDB(); renderAll(); afterChange();
        toast('已追加 ' + add.length + ' 个演示局面');
        break;
      }
      case 'clear-demo': {
        const n = db.positions.filter(p => p.demo).length;
        if (!n) { toast('没有演示局面'); break; }
        if (!confirm('删除全部 ' + n + ' 个演示局面？')) break;
        const ids = new Set(db.positions.filter(p => p.demo).map(p => p.id));
        db.positions = db.positions.filter(p => !p.demo); saveDB();
        if (session) { session.ids = session.ids.filter(id => !ids.has(id)); session.index = Math.min(session.index, session.ids.length); saveSession(); }
        if (draft.id && ids.has(draft.id)) newDraft(true);
        renderAll(); afterChange(); toast('已删除演示局面');
        break;
      }
      case 'clear-all':
        if (!confirm('确定清空全部 ' + db.positions.length + ' 个局面吗？此操作不可撤销。')) break;
        if (!confirm('再次确认：所有局面与答案都会被删除。建议先导出备份，确定继续吗？')) break;
        db.positions = []; saveDB();
        session = null; saveSession();
        newDraft(true); renderAll(); afterChange(); toast('已清空全部数据');
        break;
    }
  }
  function applyField(t) { // 答案面板输入：input 与 change 都同步一次，兼容不同浏览器
    if (t.dataset.field === undefined || !draft) return false;
    const i = +t.dataset.i, m = draft.marks[i];
    if (!m) return true;
    const f = t.dataset.field;
    if (f === 'zi' || f === 'mu') m[f] = t.value === '' ? null : num(t.value);
    else m[f] = t.value;
    updateDirty();
    return true;
  }
  function onInput(e) {
    const t = e.target;
    if (applyField(t)) return;
    if (t.dataset.bind === 'name' || t.dataset.bind === 'note') {
      draft[t.dataset.bind] = t.value; updateDirty(); return;
    }
    if (t.dataset.filter !== undefined) {
      settings.filters[t.dataset.filter] = t.value; persistFilters();
    }
  }
  function onChange(e) {
    const t = e.target;
    if (t.id === 'import-file') { onImportFile(t); return; }
    if (applyField(t)) return;
    if (t.dataset.filterType !== undefined) {
      settings.filters.types = $$('[data-filter-type]').filter(el => el.checked).map(el => el.dataset.filterType);
      persistFilters(); return;
    }
    if (t.dataset.setting !== undefined) {
      settings[t.dataset.setting] = !!t.checked; saveSettings();
      renderBoard('#board', draft, 'edit', false);
      if (session) renderTest();
      return;
    }
    if (t.dataset.bind === 'boardSize') { changeSize(+t.value); return; }
    if (t.dataset.filter !== undefined) { settings.filters[t.dataset.filter] = t.value; persistFilters(); }
  }
  function onKeydown(e) {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
      e.preventDefault(); if (currentView === 'library') undo(); return;
    }
    if (typing) return;
    if (currentView === 'library' && /^[1-4]$/.test(e.key)) { setTool(['B', 'W', 'mark', 'erase'][+e.key - 1]); return; }
    if (currentView === 'test' && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      if (!session || !session.ids.length || session.index >= session.ids.length) return;
      if (!session.revealed) reveal(); else nextQuestion();
    }
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    settings = Object.assign({ showCoords: true, tool: 'B', lastSize: 9, filters: clone(DEFAULT_FILTERS) }, readJSON(KEY_SETTINGS, {}) || {});
    settings.filters = Object.assign(clone(DEFAULT_FILTERS), settings.filters || {});
    if (!Array.isArray(settings.filters.types)) settings.filters.types = [];
    if (!SIZES.includes(+settings.lastSize)) settings.lastSize = 9;
    settings.dataFileHash = settings.dataFileHash || '';
    settings.pendingExport = !!settings.pendingExport;

    const raw = readJSON(KEY_DB, null);
    db = (raw && Array.isArray(raw.positions))
      ? { version: 1, positions: raw.positions.map(normalize) }
      : { version: 1, positions: demoPositions() };
    saveDB();

    session = readJSON(KEY_SESSION, null);
    if (session && (!Array.isArray(session.ids) || typeof session.index !== 'number')) session = null;
    if (session) { session.index = Math.max(0, Math.min(session.index, session.ids.length)); session.revealed = !!session.revealed; }

    resetDraftFromDB(); // 首屏直接展示一个已录入局面，便于照着学
    syncFilterUI();
    setTool(settings.tool);
    renderAll();
    switchView('library');

    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', onKeydown);

    autoLoadDataFile(); // 异步检查 / 导入同目录 data.json，不阻塞首屏
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
