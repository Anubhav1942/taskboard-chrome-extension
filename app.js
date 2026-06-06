/* ═══════════════════════════════════════════════
   TaskBoard v3  |  app.js
   Features: undo/redo, categories, 24hr timeline,
   global search, bucket reorder, history restore,
   carry-forward preserves bucket, constant always-on
═══════════════════════════════════════════════ */

// ── Local date ─────────────────────────────────
function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
let TODAY = localDate();

// ── Storage ────────────────────────────────────
function bgSend(msg) {
  return new Promise(resolve => {
    try { chrome.runtime.sendMessage(msg, r => resolve(chrome.runtime.lastError ? null : r)); }
    catch { resolve(null); }
  });
}
function directGet(key, fb) {
  return new Promise(resolve => {
    try { chrome.storage.local.get(key, r => resolve(chrome.runtime.lastError ? fb : (r[key] ?? fb))); }
    catch { resolve(fb); }
  });
}
function directSet(data) {
  return new Promise(resolve => {
    try { chrome.storage.local.set(data, resolve); } catch { resolve(); }
  });
}
function directGetAll() {
  return new Promise(resolve => {
    try { chrome.storage.local.get(null, r => resolve(chrome.runtime.lastError ? {} : (r||{}))); }
    catch { resolve({}); }
  });
}
async function storeGet(key, fb) {
  const r = await bgSend({ type:'GET', key, fallback:fb });
  return r !== null ? (r ?? fb) : await directGet(key, fb);
}
async function storeSet(data) {
  const r = await bgSend({ type:'SET', data });
  if (r === null) await directSet(data);
}
async function storeGetAll() {
  const r = await bgSend({ type:'GET_ALL' });
  return r !== null ? r : await directGetAll();
}

// ── Task storage ───────────────────────────────
async function getTasks() {
  const v = await storeGet('tb_tasks_' + TODAY, []);
  return Array.isArray(v) ? v : [];
}

// Undo/redo state
let undoStack  = [];
let redoStack  = [];
let lastSnapshot = '[]';
const MAX_UNDO = 50;

async function saveTasks(t) {
  // Push old snapshot onto undo stack
  undoStack.push(lastSnapshot);
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack = [];                        // new action clears redo
  lastSnapshot = JSON.stringify(t);
  await storeSet({ ['tb_tasks_' + TODAY]: t });
  flashSaved();
}

async function applySnapshot(snap) {
  tasks = JSON.parse(snap);
  lastSnapshot = snap;
  await storeSet({ ['tb_tasks_' + TODAY]: tasks }); // use storeSet to keep cache in sync
  flashSaved();
  render();
  renderTimeline();
}

async function undoAction() {
  if (!undoStack.length) { showToast('Nothing to undo'); return; }
  redoStack.push(lastSnapshot);
  await applySnapshot(undoStack.pop());
  showToast('Undone ⌘Z');
}

async function redoAction() {
  if (!redoStack.length) { showToast('Nothing to redo'); return; }
  undoStack.push(lastSnapshot);
  await applySnapshot(redoStack.pop());
  showToast('Redone ⌘⇧Z');
}

function flashSaved() {
  const el = document.getElementById('save-flash');
  if (!el) return;
  el.style.opacity = '1';
  clearTimeout(el._t);
  el._t = setTimeout(() => el.style.opacity = '0', 1500);
}

// ── Toast ──────────────────────────────────────
let toastTimer;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 1800);
}

// ── Categories ─────────────────────────────────
let categories = [];

const CAT_COLORS = ['#6366f1','#f59e0b','#22c55e','#ef4444','#06b6d4','#8b5cf6','#f97316','#ec4899'];

async function loadCategories() {
  const v = await storeGet('tb_categories', []);
  categories = Array.isArray(v) ? v : [];
}

async function saveCategories() {
  await storeSet({ tb_categories: categories });
}

function getCat(id) { return categories.find(c => c.id === id) || null; }

// ── Buckets ────────────────────────────────────
const DEFAULT_BUCKETS = [
  { id:'todo',       label:'To Do',       color:'#6366f1', isBuiltin:true, order:0 },
  { id:'inprogress', label:'In Progress', color:'#f59e0b', isBuiltin:true, order:1 },
  { id:'done',       label:'Done',        color:'#22c55e', isBuiltin:true, order:2 },
];
let buckets = [...DEFAULT_BUCKETS];

async function loadBuckets() {
  const custom = await storeGet('tb_custom_buckets', []);
  const customArr = Array.isArray(custom) ? custom : [];
  // Merge: builtin first, then custom, sorted by order
  const all = [...DEFAULT_BUCKETS, ...customArr];
  // Restore saved order (stored in tb_bucket_order)
  const savedOrder = await storeGet('tb_bucket_order', null);
  if (savedOrder && Array.isArray(savedOrder)) {
    all.sort((a, b) => {
      const ai = savedOrder.indexOf(a.id), bi = savedOrder.indexOf(b.id);
      if (ai === -1 && bi === -1) return a.order - b.order;
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
    all.forEach((b, i) => b.order = i);
  } else {
    all.sort((a, b) => a.order - b.order);
  }
  buckets = all;
}

async function saveCustomBuckets() {
  const custom = buckets.filter(b => !b.isBuiltin);
  await storeSet({ tb_custom_buckets: custom });
  await saveBucketOrder();
}

async function saveBucketOrder() {
  await storeSet({ tb_bucket_order: buckets.map(b => b.id) });
}

// ── Column sort state ──────────────────────────
let colSorts = {};

async function loadPrefs() {
  const v = await directGet('tb_prefs', {});
  if (v && typeof v === 'object') {
    if (v.colSorts)                      colSorts        = v.colSorts;
    if (v.tlVisible !== undefined)       tlVisible       = v.tlVisible;
    if (v.tlShowRecurring !== undefined) tlShowRecurring = v.tlShowRecurring;
    if (Array.isArray(v.tlHiddenRecIds)) tlHiddenRecIds  = new Set(v.tlHiddenRecIds);
  }
}

async function savePrefs() {
  await directSet({ tb_prefs: {
    colSorts,
    tlVisible,
    tlShowRecurring,
    tlHiddenRecIds: [...tlHiddenRecIds],
  }});
}

// ── Helpers ────────────────────────────────────
function uuid() { return Date.now().toString(36) + Math.random().toString(36).slice(2,7); }

function fmtTime(mins) {
  if (!mins) return null;
  mins = Number(mins);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins/60), m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function parseTimeStr(str) {
  if (!str) return '';
  if (/^\d+$/.test(str)) return str;
  let m = 0;
  const h  = str.match(/(\d+)h/);  if (h)  m += parseInt(h[1]) * 60;
  const mn = str.match(/(\d+)m/);  if (mn) m += parseInt(mn[1]);
  return m ? String(m) : '';
}

function parseCSVLine(line) {
  const r = []; let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (inQ && line[i+1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
    else if (ch === ',' && !inQ) { r.push(cur); cur = ''; }
    else cur += ch;
  }
  r.push(cur); return r;
}

function deadlineLabel(dl) {
  if (!dl) return null;
  const today = new Date(); today.setHours(0,0,0,0);
  const d = new Date(dl + 'T00:00:00');
  const diff = Math.round((d - today) / 86400000);
  if (diff < 0) return { text:`Overdue (${dl})`, cls:'overdue' };
  if (diff === 0) return { text:'Due today', cls:'today' };
  if (diff === 1) return { text:'Due tomorrow', cls:'' };
  return { text:`Due ${dl}`, cls:'' };
}

function escHTML(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function nextOrder(status) {
  const col = tasks.filter(t => t.status === status);
  return col.length ? Math.max(...col.map(t => t.order ?? 0)) + 1 : 0;
}

const IMPACT_ORDER   = { critical:0, high:1, medium:2, low:3, '':4 };
const PRIORITY_ORDER = { high:0, medium:1, low:2 };

function sortedForColumn(list, bucketId) {
  const sort     = colSorts[bucketId] || 'manual';
  const pinned   = list.filter(t => t.pinned);
  const unpinned = list.filter(t => !t.pinned);
  const doSort = arr => {
    if (sort === 'priority') return [...arr].sort((a,b) => (PRIORITY_ORDER[a.priority]??3) - (PRIORITY_ORDER[b.priority]??3));
    if (sort === 'impact')   return [...arr].sort((a,b) => (IMPACT_ORDER[a.impact??'']??4) - (IMPACT_ORDER[b.impact??'']??4));
    if (sort === 'deadline') return [...arr].sort((a,b) => {
      if (!a.deadline && !b.deadline) return 0;
      if (!a.deadline) return 1; if (!b.deadline) return -1;
      return a.deadline.localeCompare(b.deadline);
    });
    if (sort === 'time') return [...arr].sort((a,b) => (Number(b.timeEstimate)||0) - (Number(a.timeEstimate)||0));
    return [...arr].sort((a,b) => (a.order??0) - (b.order??0));
  };
  return [...doSort(pinned), ...doSort(unpinned)];
}

// ── State ──────────────────────────────────────
let tasks          = [];
let recurringTasks = [];
let dragSrcId      = null;
let recDragSrc     = null;    // module-scoped fix
let editingId      = null;
let selectedCat    = null;    // for modal category selector
let selectedRecCat = null;
let activeFilterCat = null;   // null = show all

// ── App Settings ───────────────────────────────
let appSettings = { resetHour: 5, resetMinute: 30 };

async function loadSettings() {
  const v = await storeGet('tb_settings', null);
  if (v && typeof v === 'object') appSettings = { resetHour: 5, resetMinute: 30, ...v };
}

async function saveSettings() {
  await storeSet({ tb_settings: appSettings });
}

// Returns the "board date" — if current time is before the reset hour, the board
// still belongs to yesterday (so late-night workers keep the same board).
function getEffectiveDate() {
  const now = new Date();
  const resetMins = appSettings.resetHour * 60 + appSettings.resetMinute;
  const nowMins   = now.getHours() * 60 + now.getMinutes();
  if (nowMins < resetMins) {
    const prev = new Date(now);
    prev.setDate(prev.getDate() - 1);
    return localDate(prev);
  }
  return localDate(now);
}

// ── Date display (fast init; corrected to effective date after boot) ──
(function() {
  document.getElementById('date-display').textContent =
    new Date().toLocaleDateString('en-US', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
})();

// ── Auto reset check (every minute) ───────────
setInterval(() => {
  const current = getEffectiveDate();
  if (current !== TODAY) { TODAY = current; boot(); }
}, 60000);

// ── Cross-tab sync ─────────────────────────────
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  let nr = false, nrr = false;
  if (changes['tb_tasks_'+TODAY])    { const v = changes['tb_tasks_'+TODAY].newValue;    if (Array.isArray(v)) { tasks = v; nr = true; } }
  if (changes['tb_recurring'])       { const v = changes['tb_recurring'].newValue;       if (Array.isArray(v)) { recurringTasks = v; nrr = true; } }
  if (changes['tb_rec_log_'+TODAY])  nrr = true;
  if (changes['tb_custom_buckets'])  { loadBuckets().then(() => renderBoard()); return; }
  if (changes['tb_categories'])      { loadCategories().then(() => render()); return; }
  // Sync schedule lock state — keeps UI correct if storage is written from another tab
  // or after a service-worker restart re-persists the value.
  if (changes['tb_sched_locked_'+TODAY]) {
    const v = changes['tb_sched_locked_'+TODAY].newValue;
    tlLocked = !!v;
    setTlLockUI(tlLocked);
  }
  if (nr)  try { render(); renderTimelineDebounced(); } catch {}
  if (nrr) try { renderRecurring(); } catch {}
});

// ── Keyboard shortcuts ─────────────────────────
document.addEventListener('keydown', e => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === 'z') {
    // Don't intercept when focus is inside a text field — let the browser
    // handle native text undo/redo for inputs, textareas, and contenteditable.
    const tag = document.activeElement?.tagName;
    const isTextField = tag === 'INPUT' || tag === 'TEXTAREA' ||
                        document.activeElement?.isContentEditable;
    if (!isTextField) {
      e.preventDefault();
      e.shiftKey ? redoAction() : undoAction();
      return;
    }
  }
  if (mod && e.key === 'k') { e.preventDefault(); document.getElementById('header-search-input').focus(); return; }
  if (e.key === 'Escape') {
    closeAllModals();
    closeSearch();
  }
});

function closeAllModals() {
  document.querySelectorAll('.modal-overlay.open').forEach(el => el.classList.remove('open'));
}

// ── Carry-forward (preserves bucket) ──────────
async function initDay() {
  const lastDate = await storeGet('tb_last_date', null);
  await storeSet({ tb_last_date: TODAY });
  if (!lastDate || lastDate === TODAY) return;

  const lastTasks = await storeGet('tb_tasks_' + lastDate, []);
  const existing  = await storeGet('tb_tasks_' + TODAY,    []);

  // Always inject missing constant tasks (they're "always there")
  // Also carry add-on tasks that haven't been done if carryForward is set
  const carried = [];

  if (Array.isArray(lastTasks)) {
    lastTasks.forEach(t => {
      // Deduplicate: skip if this task (by id OR sourceId) already exists today
      const sourceId = t.sourceId || t.id;
      if (existing.find(e => e.id === t.id || e.sourceId === sourceId)) return;

      if (t.type === 'constant' && !t.archived) {
        // Constant: always carry, preserve bucket (reset done→todo)
        // Clear scheduledStart — yesterday's time slots are stale
        const status = t.status === 'done' ? 'todo' : t.status;
        carried.push({
          ...t,
          id: uuid(),
          sourceId,
          status,
          scheduledStart: null,   // clear stale time
          createdDate: TODAY,
          carriedFrom: lastDate,
          carryCount: (t.carryCount || 0) + 1,
          order: existing.length + carried.length,
          pinned: false,
        });
      } else if (t.type === 'addon' && t.carryForward && t.status !== 'done' && !t.archived) {
        // Add-on: carry with original bucket preserved, clear stale time
        carried.push({
          ...t,
          id: uuid(),
          sourceId,
          scheduledStart: null,   // clear stale time
          createdDate: TODAY,
          carriedFrom: lastDate,
          carryCount: (t.carryCount || 0) + 1,
          order: existing.length + carried.length,
          pinned: false,
        });
      }
    });
  }

  if (carried.length) {
    const merged = [...existing, ...carried];
    await storeSet({ ['tb_tasks_' + TODAY]: merged });
  }
}

// ── Board render (with bucket reorder) ────────
let bucketDragSrc = null;

function renderBoard() {
  const board    = document.getElementById('board');
  const recurring = document.getElementById('col-recurring');
  const addBtn    = document.getElementById('btn-add-bucket');

  board.querySelectorAll('.column:not(#col-recurring)').forEach(c => c.remove());

  const sorted = [...buckets].sort((a,b) => a.order - b.order);

  sorted.forEach(b => {
    const col = document.createElement('div');
    col.className = 'column';
    col.id = 'col-' + b.id;
    col.draggable = true;
    col.innerHTML = `
      <div class="column-header" data-bucket="${b.id}">
        <div class="column-title">
          <span class="col-drag-handle" title="Drag to reorder">⠿</span>
          <span class="col-dot" style="background:${b.color}"></span>
          <span class="column-title-text">${escHTML(b.label)}</span>
        </div>
        <div class="col-header-right">
          <select class="sort-select" data-bucket="${b.id}" title="Sort">
            <option value="manual">⇅ Manual</option>
            <option value="priority">Priority</option>
            <option value="impact">Impact</option>
            <option value="deadline">Deadline</option>
            <option value="time">Time</option>
          </select>
          <span class="col-count" id="count-${b.id}">0</span>
          ${!b.isBuiltin ? `<button class="col-delete-btn" data-bucket="${b.id}" title="Delete column">✕</button>` : ''}
        </div>
      </div>
      <div class="cards-wrap" id="cards-${b.id}"></div>
    `;
    board.insertBefore(col, recurring);

    // Restore sort selection
    const sel = col.querySelector('.sort-select');
    if (colSorts[b.id]) sel.value = colSorts[b.id];
    sel.addEventListener('change', e => { colSorts[b.id] = e.target.value; render(); savePrefs(); });

    col.querySelector('.col-delete-btn')?.addEventListener('click', async () => {
      if (!confirm(`Delete column "${b.label}"? Tasks in it will move to To Do.`)) return;
      tasks.forEach(t => { if (t.status === b.id) t.status = 'todo'; });
      buckets = buckets.filter(x => x.id !== b.id);
      await saveCustomBuckets();
      await saveTasks(tasks);
      renderBoard(); render();
    });

    // ── Column drag-to-reorder ──
    col.addEventListener('dragstart', e => {
      // Only start column drag if dragging from the handle
      if (!e.target.closest('.col-drag-handle') && !e.target.closest('.column-header')) return;
      bucketDragSrc = b.id;
      e.dataTransfer.effectAllowed = 'move';
      setTimeout(() => col.classList.add('col-dragging'), 0);
    });

    col.addEventListener('dragend', () => {
      col.classList.remove('col-dragging');
      document.querySelectorAll('.column').forEach(c => c.classList.remove('col-drag-over'));
      bucketDragSrc = null;
    });

    col.addEventListener('dragover', e => {
      if (!bucketDragSrc || bucketDragSrc === b.id) return;
      e.preventDefault();
      document.querySelectorAll('.column').forEach(c => c.classList.remove('col-drag-over'));
      col.classList.add('col-drag-over');
    });

    col.addEventListener('dragleave', () => col.classList.remove('col-drag-over'));

    col.addEventListener('drop', async e => {
      col.classList.remove('col-drag-over');
      if (!bucketDragSrc || bucketDragSrc === b.id) return;
      e.preventDefault(); e.stopPropagation();

      const srcIdx = buckets.findIndex(x => x.id === bucketDragSrc);
      const tgtIdx = buckets.findIndex(x => x.id === b.id);
      if (srcIdx === -1 || tgtIdx === -1) return;

      const [moved] = buckets.splice(srcIdx, 1);
      buckets.splice(tgtIdx, 0, moved);
      buckets.forEach((x, i) => x.order = i);
      await saveBucketOrder();
      renderBoard(); render();
      bucketDragSrc = null;
    });

    // ── Task drop zone ──
    const wrap = col.querySelector('.cards-wrap');
    wrap.addEventListener('dragover', e => {
      if (bucketDragSrc) return; // column drag takes priority
      e.preventDefault(); wrap.classList.add('drag-over'); e.dataTransfer.dropEffect = 'move';
    });
    wrap.addEventListener('dragleave', e => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('drag-over'); });
    wrap.addEventListener('drop', e => {
      e.preventDefault(); wrap.classList.remove('drag-over');
      if (bucketDragSrc || !dragSrcId) return;
      if (e.target !== wrap && e.target.closest?.('.task-card')) return;
      const src = tasks.find(x => x.id === dragSrcId);
      if (!src) return;
      src.status = b.id; src.order = nextOrder(b.id);
      saveTasks(tasks); render(); renderTimeline(); dragSrcId = null;
    });
  });
}

// ── Main render ────────────────────────────────
function render() {
  const real = tasks.filter(t => !t.archived);

  buckets.forEach(b => {
    const wrap  = document.getElementById('cards-' + b.id);
    const count = document.getElementById('count-' + b.id);
    if (!wrap) return;
    wrap.innerHTML = '';
    let list = sortedForColumn(real.filter(t => t.status === b.id), b.id);
    // Apply active category filter
    if (activeFilterCat) list = list.filter(t => t.category === activeFilterCat);
    if (count) count.textContent = list.length;
    if (!list.length) {
      wrap.innerHTML = `<div class="empty-col"><div class="empty-icon">📭</div><span>Empty</span></div>`;
    } else {
      list.forEach(t => wrap.appendChild(makeCard(t)));
    }
  });

  updateProgress(real);
  updateChart(real);
  updateStats(real);
}

function makeCard(t) {
  const card = document.createElement('div');
  const pinClass   = t.pinned  ? ' is-pinned' : '';
  const breakClass = t.isBreak ? ' is-break'  : '';
  card.className = `task-card priority-${t.priority||'medium'}${pinClass}${breakClass}`;
  card.dataset.id = t.id;
  card.draggable  = true;

  const dl   = deadlineLabel(t.deadline);
  const time = fmtTime(t.timeEstimate);
  const titleClass = t.status === 'done' ? 'card-title done-text' : 'card-title';

  // Build meta
  let meta = '';
  if (t.isBreak) {
    meta += `<span class="badge badge-break">⏱ Break</span>`;
  } else {
    meta += `<span class="badge badge-${t.type||'addon'}">${t.type==='constant'?'🔁 Const':'➕ Add-on'}</span>`;
    meta += `<span class="priority-pip ${t.priority}">${t.priority}</span>`;
    if (t.impact) meta += `<span class="impact-badge ${t.impact}">${{critical:'🚨',high:'⬆',medium:'➡',low:'⬇'}[t.impact]||''} ${t.impact}</span>`;
  }
  if (dl)            meta += `<span class="deadline-chip ${dl.cls}">📅 ${dl.text}</span>`;
  if (t.carriedFrom) {
    const days = t.carryCount || 1;
    const cls  = days >= 5 ? 'carry-badge carry-badge-warn' : 'carry-badge';
    meta += `<span class="${cls}">↩ ${days}d</span>`;
  }
  if (t.pinned)      meta += `<span class="pin-badge">📌</span>`;
  if (t.carryForward && t.status !== 'done' && t.type === 'addon') meta += `<span class="carry-badge">→ Carry</span>`;

  // Category chip
  const cat = getCat(t.category);
  const catHTML = cat
    ? `<span class="cat-chip" data-cat="${cat.id}" style="background:${cat.color}22;color:${cat.color};border:1px solid ${cat.color}55">🏷 ${escHTML(cat.label)}</span>`
    : '';

  const timeHTML = time ? `<span class="time-chip">⏱ ${time}</span>` : '';
  // description may be HTML (rich text) or plain text — render as HTML safely
  const descHTML = t.description ? `<div class="card-desc">${t.description}</div>` : '';

  const bIdx = buckets.findIndex(b => b.id === t.status);
  const nextB = bIdx >= 0 && bIdx < buckets.length - 1 ? buckets[bIdx+1] : null;

  card.innerHTML = `
    ${catHTML ? `<div class="card-cat-row">${catHTML}</div>` : ''}
    <div class="card-top">
      <span class="${titleClass}">${escHTML(t.title)}</span>
    </div>
    <div class="card-meta">${timeHTML}${meta}</div>
    ${descHTML}
    <div class="card-actions">
      ${nextB ? `<button class="card-action-btn btn-ghost" data-act="advance" title="Move to ${nextB.label}">›</button>` : ''}
      <button class="card-action-btn btn-ghost" data-act="pin"     title="${t.pinned?'Unpin':'Pin'}">📌</button>
      <button class="card-action-btn btn-ghost" data-act="archive" title="Archive">📦</button>
      <button class="card-action-btn btn-danger" data-act="delete" title="Delete">✕</button>
    </div>
  `;

  // Category filter on click
  card.querySelector('[data-cat]')?.addEventListener('click', e => {
    e.stopPropagation();
    const catId = e.currentTarget.dataset.cat;
    activeFilterCat = activeFilterCat === catId ? null : catId;
    render();
    showToast(activeFilterCat ? `Filtering by: ${getCat(activeFilterCat)?.label}` : 'Filter cleared');
  });

  card.addEventListener('click', e => { if (!e.target.closest('[data-act]') && !e.target.closest('[data-cat]')) openModal(t.id); });

  // Drag
  card.addEventListener('dragstart', e => {
    dragSrcId = t.id; e.dataTransfer.effectAllowed = 'move';
    setTimeout(() => card.classList.add('dragging'), 0);
  });
  card.addEventListener('dragend', () => {
    card.classList.remove('dragging');
    document.querySelectorAll('.task-card').forEach(c => c.classList.remove('drag-over-top','drag-over-bottom'));
  });
  card.addEventListener('dragover', e => {
    e.preventDefault(); e.stopPropagation();
    if (!dragSrcId || dragSrcId === t.id) return;
    document.querySelectorAll('.task-card').forEach(c => c.classList.remove('drag-over-top','drag-over-bottom'));
    const mid = card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2;
    card.classList.add(e.clientY < mid ? 'drag-over-top' : 'drag-over-bottom');
    e.dataTransfer.dropEffect = 'move';
  });
  card.addEventListener('dragleave', () => card.classList.remove('drag-over-top','drag-over-bottom'));
  card.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation();
    if (!dragSrcId || dragSrcId === t.id) return;
    const src    = tasks.find(x => x.id === dragSrcId);
    const target = tasks.find(x => x.id === t.id);
    if (!src || !target) return;
    const before = e.clientY < card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2;
    card.classList.remove('drag-over-top','drag-over-bottom');
    src.status = target.status;
    const col  = tasks.filter(x => x.status === target.status && x.id !== src.id).sort((a,b) => (a.order??0)-(b.order??0));
    const idx  = col.findIndex(x => x.id === target.id);
    col.splice(before ? idx : idx + 1, 0, src);
    col.forEach((x, i) => x.order = i);
    saveTasks(tasks); render(); renderTimeline(); dragSrcId = null;
  });

  // Action buttons
  card.querySelector('[data-act="advance"]')?.addEventListener('click', async e => {
    e.stopPropagation();
    const task = tasks.find(x => x.id === t.id); if (!task) return;
    const bIdx2 = buckets.findIndex(b => b.id === task.status);
    if (bIdx2 >= 0 && bIdx2 < buckets.length - 1) {
      task.status = buckets[bIdx2+1].id; task.order = nextOrder(task.status);
      await saveTasks(tasks); render(); renderTimeline();
    }
  });
  card.querySelector('[data-act="pin"]')?.addEventListener('click', async e => {
    e.stopPropagation();
    const task = tasks.find(x => x.id === t.id); if (!task) return;
    task.pinned = !task.pinned;
    await saveTasks(tasks); render();
  });
  card.querySelector('[data-act="archive"]')?.addEventListener('click', async e => {
    e.stopPropagation();
    const task = tasks.find(x => x.id === t.id); if (!task) return;
    task.archived = true;
    task.scheduledStart = null; // clear stale slot so it doesn't reappear if unarchived
    await saveTasks(tasks); render(); renderTimeline();
  });
  card.querySelector('[data-act="delete"]')?.addEventListener('click', async e => {
    e.stopPropagation();
    tasks = tasks.filter(x => x.id !== t.id);
    await saveTasks(tasks); render(); renderTimeline();
  });

  return card;
}

// ── Progress / Chart / Stats ───────────────────
function updateProgress(real) {
  real = real || tasks.filter(t => !t.archived);
  const total = real.filter(t => !t.isBreak).length;
  const done  = real.filter(t => !t.isBreak && t.status === 'done').length;
  const pct   = total ? Math.round((done / total) * 100) : 0;
  document.getElementById('progress-bar').style.width = pct + '%';
  document.getElementById('progress-summary').textContent = `${done}/${total} done`;
  const rem = real.filter(t => !t.isBreak && t.status !== 'done' && t.timeEstimate).reduce((s,t) => s + Number(t.timeEstimate), 0);
  document.getElementById('time-summary').textContent = rem ? `· ${fmtTime(rem)} left` : '';
}

function updateChart(real) {
  real = real || tasks.filter(t => !t.archived);
  const nonBreak = real.filter(t => !t.isBreak);
  const counts = { todo:0, inprogress:0, done:0 };
  nonBreak.forEach(t => { if (counts[t.status] !== undefined) counts[t.status]++; });
  buckets.filter(b => !b.isBuiltin).forEach(b => { counts[b.id] = nonBreak.filter(t => t.status === b.id).length; });

  document.getElementById('legend-todo').textContent       = counts.todo;
  document.getElementById('legend-inprogress').textContent = counts.inprogress;
  document.getElementById('legend-done').textContent       = counts.done;

  const canvas = document.getElementById('progress-chart');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const SIZE = 160;
  canvas.width = canvas.height = SIZE;
  const cx = SIZE/2, cy = SIZE/2, outer = SIZE/2-3, inner = outer * 0.72;
  ctx.clearRect(0, 0, SIZE, SIZE);

  const segs = [
    { val: counts.todo,       color: '#6366f1' },
    { val: counts.inprogress, color: '#f59e0b' },
    { val: counts.done,       color: '#22c55e' },
    ...buckets.filter(b => !b.isBuiltin).map(b => ({ val: counts[b.id]||0, color: b.color })),
  ];
  const total2 = segs.reduce((s,x) => s + x.val, 0);
  const drawSegs = total2 ? segs.filter(s => s.val > 0) : [{ val:1, color:'#2e3349' }];

  let start = -Math.PI / 2;
  drawSegs.forEach(s => {
    const sweep = (s.val / (total2||1)) * 2 * Math.PI;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, outer, start, start + sweep); ctx.closePath();
    ctx.fillStyle = s.color; ctx.fill(); start += sweep;
  });
  ctx.beginPath(); ctx.arc(cx, cy, inner, 0, 2*Math.PI);
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#1a1d27';
  ctx.fill();
  if (total2) {
    const pct = Math.round((counts.done / total2) * 100);
    ctx.fillStyle = '#e8eaf0'; ctx.font = `bold ${Math.round(inner*.38)}px Inter,system-ui,sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`${pct}%`, cx, cy);
  }
}

function updateStats(real) {
  real = real || tasks.filter(t => !t.archived);
  const nonBreak = real.filter(t => !t.isBreak);
  document.getElementById('stat-total').textContent = nonBreak.length;
  document.getElementById('stat-high').textContent  = nonBreak.filter(t => t.priority === 'high').length;
  document.getElementById('stat-done').textContent  = nonBreak.filter(t => t.status === 'done').length;
  const mins = nonBreak.reduce((s,t) => s + (Number(t.timeEstimate)||0), 0);
  document.getElementById('stat-time').textContent  = mins ? fmtTime(mins) : '—';
}

// ── 24hr Timeline ──────────────────────────────
const PX_PER_MIN   = 1.8;          // pixels per minute
const TL_TASK_TOP  = 24;           // px from track top for task blocks
const TL_TASK_H    = 54;           // height of one lane's task block
const TL_LANE_GAP  = 4;            // vertical gap between lanes
const DEFAULT_DUR  = 30;           // default duration for breaks without estimate
const MAX_MINS     = 1440;         // cap at midnight (24 × 60)
let   tlVisible    = true;
let   tlLocked     = false;        // true = times are frozen / confirmed
let   tlScrolledToNow = false;     // only auto-scroll to "now" once per session

// Cached recurring-task completion log for today (populated by renderRecurring)
let todayRecLogIds = new Set();

// Timeline UI state
let tlShowRecurring  = true;
let tlHiddenRecIds   = new Set(); // recurring task IDs individually hidden from timeline
let tlInsertMins     = null; // pending insert time from gap click

function minsToTimeStr(mins) {
  const h  = Math.floor(Math.abs(mins) / 60) % 24;
  const m  = Math.abs(mins) % 60;
  const ap = h < 12 ? 'am' : 'pm';
  const hr = h % 12 || 12;
  return `${hr}:${String(m).padStart(2,'0')}${ap}`;
}

// Returns "HH:MM" suitable for <input type="time"> and scheduledStart field
function minsToHHMM(totalMins) {
  const h = Math.floor(Math.abs(totalMins) / 60) % 24;
  const m = Math.abs(totalMins) % 60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
}

function timeStrToMins(str) {
  if (!str) return null;
  const parts = str.split(':');
  return parseInt(parts[0]) * 60 + parseInt(parts[1] || '0');
}

// Find the first gap >= duration starting from `from`, avoiding fixedBlocks.
function findGap(from, duration, fixedBlocks) {
  let start = Math.min(from, MAX_MINS);
  while (start + duration <= MAX_MINS) {
    const end = start + duration;
    const clash = fixedBlocks.find(b => b.startMin < end && b.endMin > start);
    if (!clash) return start;
    start = clash.endMin;
  }
  return Math.min(start, MAX_MINS); // overflow — callers cap at MAX_MINS
}

// Assign non-overlapping vertical lanes to scheduled blocks.
function assignLanes(scheduled) {
  const lanes = []; // each entry is the endMin of the last block in that lane
  return scheduled.map(item => {
    let lane = lanes.findIndex(endMin => endMin <= item.startMin);
    if (lane === -1) { lane = lanes.length; }
    lanes[lane] = item.endMin;
    return { ...item, lane };
  });
}

function scheduleTasks(nowMins) {
  if (nowMins === undefined) {
    const now = new Date();
    nowMins = now.getHours() * 60 + now.getMinutes();
  }

  const boardTasks = tasks.filter(t => !t.archived);

  // Include recurring tasks only when the global toggle is on,
  // and skip any individually hidden ones
  const recAsTasks = tlShowRecurring
    ? recurringTasks
        .filter(t => t.timeEstimate && !tlHiddenRecIds.has(t.id))
        .map(t => ({
          ...t,
          status:      todayRecLogIds.has(t.id) ? 'done' : 'todo',
          isRecurring: true,
          type:        'addon',
          priority:    'medium',
        }))
    : [];

  // Sort all together: explicit tlOrder first, then bucket+card order for the rest
  const all = [...boardTasks, ...recAsTasks].sort((a, b) => {
    if (a.tlOrder !== undefined && b.tlOrder !== undefined) return a.tlOrder - b.tlOrder;
    if (a.tlOrder !== undefined) return -1;
    if (b.tlOrder !== undefined) return  1;
    const ai = buckets.findIndex(bk => bk.id === a.status);
    const bi = buckets.findIndex(bk => bk.id === b.status);
    if (ai !== bi) return ai - bi;
    return (a.order ?? 0) - (b.order ?? 0);
  });

  const withStart    = all.filter(t => t.scheduledStart);
  const withoutStart = all.filter(t => !t.scheduledStart);

  const result = [];
  const queued = [];

  // --- Fixed-time tasks (have scheduledStart) ---
  withStart.forEach(task => {
    const duration = Number(task.timeEstimate) || (task.isBreak ? DEFAULT_DUR : DEFAULT_DUR);
    const startMin = Math.min(timeStrToMins(task.scheduledStart), MAX_MINS);
    const endMin   = Math.min(startMin + duration, MAX_MINS);
    result.push({ task, startMin, endMin });
  });

  if (!tlLocked) {
    // --- Auto-pack: find gaps between fixed blocks, starting from now ---
    // Done tasks keep their scheduledStart (shown as green) but don't consume cursor
    let cursor = nowMins;

    withoutStart.forEach(task => {
      // Skip done tasks — they've already been completed, don't re-schedule them
      if (task.status === 'done') return;

      const duration = Number(task.timeEstimate) || (task.isBreak ? DEFAULT_DUR : 0);
      if (!duration) { queued.push(task); return; }
      if (cursor >= MAX_MINS) { queued.push(task); return; }

      // Find the next free slot (gaps around fixed blocks)
      const start = findGap(cursor, duration, result);
      const end   = Math.min(start + duration, MAX_MINS);
      result.push({ task, startMin: start, endMin: end });
      cursor = end;
    });
  } else {
    // Locked: tasks without scheduledStart go to queue (they're new — not yet confirmed)
    withoutStart.forEach(task => {
      if (task.status !== 'done') queued.push(task);
    });
  }

  result.sort((a, b) => a.startMin - b.startMin);
  return { scheduled: result, queued };
}

// Debounce guard — prevents double render when both explicit call + onChanged fire together
let _tlRenderTimer = null;
function renderTimelineDebounced() {
  clearTimeout(_tlRenderTimer);
  _tlRenderTimer = setTimeout(() => renderTimeline(), 60);
}

function renderTimeline() {
  if (!tlVisible) return;

  const track   = document.getElementById('timeline-track');
  const queueEl = document.getElementById('tl-queue-tasks');
  if (!track || !queueEl) return;

  // Share a single nowMins for both scheduling and the "now" line — prevents 1-min drift
  const now     = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();

  track.innerHTML  = '';
  queueEl.innerHTML = '';

  const totalWidth = MAX_MINS * PX_PER_MIN;

  // Hour grid + labels
  for (let h = 0; h < 24; h++) {
    const x    = h * 60 * PX_PER_MIN;
    const line = document.createElement('div');
    line.className = 'tl-grid-line' + (h % 6 === 0 ? ' major' : '');
    line.style.left = x + 'px';
    track.appendChild(line);

    const label = document.createElement('div');
    label.className = 'tl-hour-label';
    label.style.left = x + 'px';
    label.textContent = h === 0 ? '12am' : h < 12 ? `${h}am` : h === 12 ? '12pm' : `${h-12}pm`;
    track.appendChild(label);
  }

  // Current-time line
  const nowLine = document.createElement('div');
  nowLine.className = 'tl-now-line';
  nowLine.style.left = (nowMins * PX_PER_MIN) + 'px';
  track.appendChild(nowLine);

  // Schedule (pass shared nowMins)
  const { scheduled, queued } = scheduleTasks(nowMins);

  // Queue panel
  if (queued.length === 0) {
    const msg = tlLocked
      ? 'Add estimate to new tasks to include them'
      : 'All scheduled tasks have estimates';
    queueEl.innerHTML = `<div style="font-size:10px;color:var(--text-muted);text-align:center;padding-top:8px">${msg}</div>`;
  }
  queued.forEach(task => {
    const b   = buckets.find(x => x.id === task.status);
    const dot = document.createElement('div');
    dot.className = 'tl-queue-task';
    const hint = task.isRecurring ? '(recurring — add estimate to schedule)' : '(no time estimate)';
    dot.title   = `${task.title}\n${hint}`;
    dot.innerHTML = `<span class="tl-queue-dot" style="background:${b?.color||'#6366f1'}"></span>${escHTML(task.title)}`;
    dot.addEventListener('click', () => task.isRecurring ? openRecModal(task.id) : openModal(task.id));
    queueEl.appendChild(dot);
  });

  // Total = only pending non-break time (matches header "time left")
  const pendingMins = scheduled
    .filter(x => !x.task.isBreak && x.task.status !== 'done')
    .reduce((s, x) => s + (x.endMin - x.startMin), 0);
  document.getElementById('tl-total-time').textContent = pendingMins
    ? `${fmtTime(pendingMins)} left`
    : '';

  // Assign vertical lanes to handle overlapping blocks
  const laned = assignLanes(scheduled);
  const maxLane = laned.length ? Math.max(...laned.map(x => x.lane)) : 0;
  const trackH  = TL_TASK_TOP + (maxLane + 1) * (TL_TASK_H + TL_LANE_GAP) + 4;
  track.style.width  = totalWidth + 'px';
  track.style.height = trackH + 'px';

  // Draw task blocks
  laned.forEach(({ task, startMin, endMin, lane }) => {
    const bucket = buckets.find(b => b.id === task.status);

    let color;
    if (task.isBreak)              color = '#7f1d1d';
    else if (task.isRecurring && task.status === 'done') color = '#15803d';
    else if (task.isRecurring)     color = '#c2410c';
    else if (task.status === 'done')      color = '#16a34a';
    else if (task.status === 'inprogress') color = '#d97706';
    else if (endMin < nowMins)     color = '#b91c1c';
    else                           color = bucket?.color || '#6366f1';

    const pxWidth = Math.max((endMin - startMin) * PX_PER_MIN - 2, 4);
    const topPx   = TL_TASK_TOP + lane * (TL_TASK_H + TL_LANE_GAP);
    const isDone  = task.status === 'done';

    const block = document.createElement('div');
    block.className = `tl-task-block${isDone ? ' is-done' : ''}`;
    block.style.cssText = `left:${startMin*PX_PER_MIN}px;width:${pxWidth}px;top:${topPx}px;height:${TL_TASK_H}px;background:${color};`;
    block.title = `${task.title}${task.isRecurring ? ' (recurring)' : ''}\n${minsToTimeStr(startMin)} → ${minsToTimeStr(endMin)} (${fmtTime(endMin-startMin)})`;

    block.innerHTML = `
      <span class="tl-block-title">${escHTML(task.title)}</span>
      <span class="tl-block-time">${minsToTimeStr(startMin)}–${minsToTimeStr(endMin)}</span>
    `;

    block.addEventListener('click', e => {
      e.stopPropagation(); // prevent track gap-click from firing
      document.querySelectorAll('.task-card').forEach(c => c.classList.remove('highlighted'));
      if (task.isRecurring) {
        openRecModal(task.id);
      } else {
        const cardEl = document.querySelector(`.task-card[data-id="${task.id}"]`);
        if (cardEl) { cardEl.classList.add('highlighted'); cardEl.scrollIntoView({ behavior:'smooth', block:'nearest' }); }
        openModal(task.id);
      }
    });

    // ── Reorder arrows (unlocked, non-done tasks only) ──
    if (!tlLocked && task.status !== 'done') {
      const lBtn = document.createElement('button');
      lBtn.className = 'tl-reorder-btn tl-reorder-left';
      lBtn.textContent = '‹';
      lBtn.title = 'Move earlier';
      lBtn.addEventListener('click', async e => {
        e.stopPropagation();
        await moveTaskInTimeline(task.id, -1);
      });
      const rBtn = document.createElement('button');
      rBtn.className = 'tl-reorder-btn tl-reorder-right';
      rBtn.textContent = '›';
      rBtn.title = 'Move later';
      rBtn.addEventListener('click', async e => {
        e.stopPropagation();
        await moveTaskInTimeline(task.id, +1);
      });
      block.appendChild(lBtn);
      block.appendChild(rBtn);
    }

    track.appendChild(block);

    // Deadline marker: only for non-done tasks due today
    if (task.deadline && task.status !== 'done') {
      const dlDate = new Date(task.deadline + 'T00:00:00');
      if (localDate(dlDate) === TODAY) {
        // Pin marker at task's scheduled end (shows the constraint visually near the block)
        const dlLine = document.createElement('div');
        dlLine.className = 'tl-deadline-line';
        dlLine.style.left  = (endMin * PX_PER_MIN) + 'px';
        dlLine.style.top   = topPx + 'px';
        dlLine.style.height = (TL_TASK_H + 4) + 'px';
        dlLine.title = `Deadline today: ${task.title}`;
        track.appendChild(dlLine);
      }
    }
  });

  // ── Click empty track space to insert ───────
  track.addEventListener('click', e => {
    if (e.target.closest('.tl-task-block')) return; // handled by block
    const xPx    = e.clientX - track.getBoundingClientRect().left;
    const atMins = Math.round(Math.max(0, xPx / PX_PER_MIN) / 15) * 15;
    showTlInsertPopup(e.clientX, e.clientY, atMins);
  });

  // Auto-scroll to "now" only on first render per session; preserve user scroll after that
  const scrollEl = document.getElementById('timeline-scroll');
  if (scrollEl && !tlScrolledToNow) {
    scrollEl.scrollLeft = Math.max(0, nowMins * PX_PER_MIN - scrollEl.clientWidth / 3);
    tlScrolledToNow = true;
  }
}

// ── Timeline reorder (‹ › buttons) ─────────────
async function moveTaskInTimeline(taskId, direction) {
  const { scheduled } = scheduleTasks();
  // Only reorder pending (non-done) tasks
  const moveable = scheduled.filter(s => s.task.status !== 'done');
  const idx = moveable.findIndex(s => s.task.id === taskId);
  if (idx === -1) return;

  const newIdx = idx + direction;
  if (newIdx < 0 || newIdx >= moveable.length) {
    showToast(direction < 0 ? 'Already first' : 'Already last');
    return;
  }

  const reordered = moveable.map(s => s.task);
  const [moved]   = reordered.splice(idx, 1);
  reordered.splice(newIdx, 0, moved);

  // Stamp tlOrder on original objects in both arrays.
  // Also clear scheduledStart on non-done tasks so the auto-packer
  // respects tlOrder — tasks with scheduledStart sort purely by time
  // and would ignore tlOrder entirely.
  let recChanged = false;
  reordered.forEach((t, i) => {
    const orig = tasks.find(x => x.id === t.id);
    const rec  = recurringTasks.find(x => x.id === t.id);
    if (orig) { orig.tlOrder = i; orig.scheduledStart = null; }
    if (rec)  { rec.tlOrder = i; rec.scheduledStart = null; recChanged = true; }
  });

  await saveTasks(tasks);
  if (recChanged) await saveRecurring(recurringTasks);
  renderTimeline();
}

// ── Timeline gap click — insert popup ──────────
function showTlInsertPopup(clientX, clientY, atMins) {
  tlInsertMins = atMins;
  const popup = document.getElementById('tl-insert-popup');
  document.getElementById('tl-insert-time-label').textContent = `at ${minsToTimeStr(atMins)}`;
  // Position near click, keep inside viewport
  const vw = window.innerWidth, vh = window.innerHeight;
  popup.style.display = 'flex';
  const pw = 140, ph = 110;
  popup.style.left = Math.min(clientX, vw - pw - 10) + 'px';
  popup.style.top  = Math.min(clientY + 8, vh - ph - 10) + 'px';
}

function hideTlInsertPopup() {
  document.getElementById('tl-insert-popup').style.display = 'none';
  tlInsertMins = null;
}

document.getElementById('tl-ins-task').addEventListener('click', () => {
  if (tlInsertMins === null) return;
  const t = minsToHHMM(tlInsertMins);
  hideTlInsertPopup();
  openModal();
  // Pre-fill scheduled start after modal opens
  requestAnimationFrame(() => {
    document.getElementById('f-scheduled-start').value = t;
  });
});

document.getElementById('tl-ins-rec').addEventListener('click', () => {
  hideTlInsertPopup();
  openRecModal();
});

document.getElementById('tl-ins-break').addEventListener('click', () => {
  if (tlInsertMins === null) return;
  const t = minsToHHMM(tlInsertMins);
  hideTlInsertPopup();
  openModal();
  requestAnimationFrame(() => {
    const isBreakEl = document.getElementById('f-isbreak');
    isBreakEl.checked = true; isBreakEl.dispatchEvent(new Event('change'));
    document.getElementById('f-title').value = '⏱ Break';
    document.getElementById('f-scheduled-start').value = t;
  });
});

// Close popup on outside click or Escape
document.addEventListener('click', e => {
  const popup = document.getElementById('tl-insert-popup');
  if (popup.style.display !== 'none' && !popup.contains(e.target)) hideTlInsertPopup();
});

// ── Recurring toggle ────────────────────────────
document.getElementById('btn-tl-toggle-recurring').addEventListener('click', () => {
  tlShowRecurring = !tlShowRecurring;
  const btn = document.getElementById('btn-tl-toggle-recurring');
  btn.style.opacity = tlShowRecurring ? '1' : '0.4';
  btn.title = tlShowRecurring ? 'Hide recurring tasks from timeline' : 'Show recurring tasks on timeline';
  renderTimeline();
  savePrefs();
});

function setTlLockUI(locked) {
  document.getElementById('tl-lock-badge').style.display       = locked ? '' : 'none';
  document.getElementById('btn-confirm-schedule').style.display = locked ? 'none' : '';
  document.getElementById('btn-unlock-schedule').style.display  = locked ? '' : 'none';
  document.getElementById('btn-auto-schedule').disabled         = locked;
}

// Auto-schedule: clears scheduledStart on non-done tasks only and repacks from now
document.getElementById('btn-auto-schedule').addEventListener('click', async () => {
  if (tlLocked) return;
  tasks.forEach(t => { if (t.status !== 'done') { t.scheduledStart = null; delete t.tlOrder; } });
  recurringTasks.forEach(t => { t.scheduledStart = null; delete t.tlOrder; });
  await saveTasks(tasks);
  await saveRecurring(recurringTasks);
  renderTimeline();
  showToast('Auto-scheduled from now');
});

// Confirm: stamp computed scheduledStart onto every task and freeze
document.getElementById('btn-confirm-schedule').addEventListener('click', async () => {
  const { scheduled } = scheduleTasks();
  if (!scheduled.length) { showToast('No tasks to schedule'); return; }
  let recChanged = false;
  scheduled.forEach(({ task, startMin }) => {
    const startStr = minsToHHMM(startMin);
    if (task.isRecurring) {
      // task is a copy — find and stamp the original recurring task object
      const orig = recurringTasks.find(r => r.id === task.id);
      if (orig) { orig.scheduledStart = startStr; recChanged = true; }
    } else {
      task.scheduledStart = startStr;
    }
  });
  await saveTasks(tasks);
  if (recChanged) await saveRecurring(recurringTasks);
  tlLocked = true;
  await directSet({ ['tb_sched_locked_' + TODAY]: true });
  setTlLockUI(true);
  renderTimeline();
  showToast(`🔒 Schedule locked — ${scheduled.length} task${scheduled.length !== 1 ? 's' : ''} confirmed`);
});

// Unlock: clear scheduledStart from board tasks AND recurring tasks, resume live scheduling
document.getElementById('btn-unlock-schedule').addEventListener('click', async () => {
  tasks.forEach(t => { t.scheduledStart = null; });
  recurringTasks.forEach(t => { t.scheduledStart = null; });
  await saveTasks(tasks);
  await saveRecurring(recurringTasks);
  tlLocked = false;
  await directSet({ ['tb_sched_locked_' + TODAY]: false });
  setTlLockUI(false);
  renderTimeline();
  showToast('🔓 Schedule unlocked — live auto-scheduling resumed');
});

// Timeline toggle
document.getElementById('btn-timeline-toggle').addEventListener('click', () => {
  tlVisible = !tlVisible;
  const sec = document.getElementById('timeline-section');
  const btn = document.getElementById('btn-timeline-toggle');
  sec.classList.toggle('collapsed', !tlVisible);
  btn.textContent = tlVisible ? '▲ Hide' : '▼ Show';
  if (tlVisible) { tlScrolledToNow = false; renderTimeline(); }
  savePrefs();
});

// Refresh timeline every minute — only when unlocked and visible
setInterval(() => { if (tlVisible && !tlLocked) renderTimeline(); }, 60000);

// ── More Menu ──────────────────────────────────
const moreMenu = document.getElementById('more-menu');
document.getElementById('btn-more').addEventListener('click', e => {
  e.stopPropagation();
  moreMenu.style.display = moreMenu.style.display === 'none' ? '' : 'none';
});
document.addEventListener('click', e => {
  if (!document.getElementById('more-menu-wrap').contains(e.target))
    moreMenu.style.display = 'none';
});

// ── Global Search (inline header bar + overlay results) ────
const searchOverlay  = document.getElementById('search-overlay');
const searchInput    = document.getElementById('search-input');      // overlay input (kept for ⌘K)
const headerSearchEl = document.getElementById('header-search-input');

function openSearch(q = '') {
  searchOverlay.classList.add('open');
  searchInput.value = q;
  document.getElementById('search-results').innerHTML = '';
  if (q) renderSearchResults(q.toLowerCase());
  searchInput.focus();
}

function closeSearch() {
  searchOverlay.classList.remove('open');
  headerSearchEl.value = '';
}

searchOverlay.addEventListener('click', e => { if (e.target === searchOverlay) closeSearch(); });

// Header inline bar — open overlay on type
headerSearchEl.addEventListener('input', () => {
  const q = headerSearchEl.value.trim();
  if (!q) { searchOverlay.classList.remove('open'); return; }
  openSearch(q);
});
headerSearchEl.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeSearch(); headerSearchEl.blur(); }
  if (e.key === 'Enter') {
    const f = document.querySelector('.search-result.focused');
    if (f) { f.click(); return; }
    // nothing focused — fall through to Google
    const q = headerSearchEl.value.trim();
    if (q) window.open(`https://www.google.com/search?q=${encodeURIComponent(q)}`, '_blank');
  }
  if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(1); }
  if (e.key === 'ArrowUp')   { e.preventDefault(); moveFocus(-1); }
});

// Overlay input (⌘K path)
searchInput.addEventListener('input', () => {
  const q = searchInput.value.trim().toLowerCase();
  if (!q) { document.getElementById('search-results').innerHTML = ''; return; }
  renderSearchResults(q);
});

searchInput.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeSearch(); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(1); return; }
  if (e.key === 'ArrowUp')   { e.preventDefault(); moveFocus(-1); return; }
  if (e.key === 'Enter') {
    const f = document.querySelector('.search-result.focused');
    if (f) { f.click(); return; }
    const q = searchInput.value.trim();
    if (q) window.open(`https://www.google.com/search?q=${encodeURIComponent(q)}`, '_blank');
  }
});

function moveFocus(dir) {
  const results = document.querySelectorAll('.search-result');
  if (!results.length) return;
  const focused = document.querySelector('.search-result.focused');
  const idx = [...results].indexOf(focused);
  const next = results[((idx + dir) + results.length) % results.length];
  results.forEach(r => r.classList.remove('focused'));
  next.classList.add('focused');
  next.scrollIntoView({ block:'nearest' });
}

function highlight(str, q) {
  const idx = str.toLowerCase().indexOf(q);
  if (idx === -1) return escHTML(str);
  return escHTML(str.slice(0, idx)) + `<mark>${escHTML(str.slice(idx, idx+q.length))}</mark>` + escHTML(str.slice(idx+q.length));
}

function renderSearchResults(q) {
  const container = document.getElementById('search-results');
  const results   = [];

  // Today's tasks
  tasks.filter(t => !t.archived).forEach(t => {
    const cat  = getCat(t.category);
    const hits = [t.title, t.description||'', cat?.label||''].some(s => s.toLowerCase().includes(q));
    if (hits) {
      const bucket = buckets.find(b => b.id === t.status);
      results.push({
        type: 'task', icon: t.isBreak ? '⏱' : '📋',
        title: t.title, desc: `Today · ${bucket?.label||t.status}${cat?' · '+cat.label:''}`,
        action: () => { closeSearch(); openModal(t.id); },
      });
    }
  });

  // Recurring tasks
  recurringTasks.forEach(t => {
    const cat  = getCat(t.category);
    const hits = [t.title, t.description||'', cat?.label||''].some(s => s.toLowerCase().includes(q));
    if (hits) results.push({
      type: 'recurring', icon: '🔁',
      title: t.title, desc: 'Recurring' + (cat ? ' · ' + cat.label : ''),
      action: () => { closeSearch(); openRecModal(t.id); },
    });
  });

  // Categories
  categories.forEach(c => {
    if (c.label.toLowerCase().includes(q)) results.push({
      type: 'category', icon: '🏷',
      title: c.label, desc: 'Category — click to filter',
      action: () => { closeSearch(); activeFilterCat = c.id; render(); showToast(`Filtering: ${c.label}`); },
    });
  });

  container.innerHTML = '';

  if (results.length) {
    results.forEach((r, i) => {
      const el = document.createElement('div');
      el.className = 'search-result' + (i === 0 ? ' focused' : '');
      el.innerHTML = `
        <span class="sr-icon">${r.icon}</span>
        <div class="sr-body">
          <div class="sr-title">${highlight(r.title, q)}</div>
          <div class="sr-meta">${escHTML(r.desc)}</div>
        </div>
        <span class="sr-tag">${r.type}</span>
      `;
      el.addEventListener('click', r.action);
      container.appendChild(el);
    });
  } else {
    const noMatch = document.createElement('div');
    noMatch.className = 'search-empty';
    noMatch.innerHTML = `Nothing on today's board for "<strong>${escHTML(q)}</strong>"`;
    container.appendChild(noMatch);
  }

  // Cross-day history search (last 14 days, async — appended when ready)
  if (q.length >= 2) {
    searchHistory(q).then(histResults => {
      if (!histResults.length) return;
      const hdr = document.createElement('div');
      hdr.style.cssText = 'font-size:10px;color:var(--text-muted);padding:6px 16px 2px;text-transform:uppercase;letter-spacing:.4px;font-weight:700';
      hdr.textContent = 'From history';
      container.insertBefore(hdr, container.lastChild); // before Google row
      histResults.forEach(r => {
        const el = document.createElement('div');
        el.className = 'search-result';
        el.innerHTML = `
          <span class="sr-icon">🕓</span>
          <div class="sr-body">
            <div class="sr-title">${highlight(r.title, q)}</div>
            <div class="sr-meta">${escHTML(r.desc)}</div>
          </div>
          <span class="sr-tag">history</span>
        `;
        el.addEventListener('click', r.action);
        container.insertBefore(el, container.lastChild);
      });
    });
  }

  // Google fallback always at the bottom
  const googleRow = document.createElement('div');
  googleRow.className = 'search-result search-google-row';
  googleRow.innerHTML = `
    <span class="sr-icon">🔍</span>
    <div class="sr-body">
      <div class="sr-title">Search Google for "<strong>${escHTML(q)}</strong>"</div>
      <div class="sr-meta">Opens in new tab</div>
    </div>
    <span class="sr-tag">web</span>
  `;
  googleRow.addEventListener('click', () => {
    window.open(`https://www.google.com/search?q=${encodeURIComponent(q)}`, '_blank');
    closeSearch();
  });
  container.appendChild(googleRow);
}

// Search tasks across the last 14 days (excluding today which is already searched above)
async function searchHistory(q) {
  const results = [];
  const seen    = new Set(tasks.map(t => t.title.toLowerCase())); // avoid re-showing today's results
  const [yr, mo, da] = TODAY.split('-').map(Number);
  const base = new Date(yr, mo - 1, da);

  for (let i = 1; i <= 14; i++) {
    const d = new Date(base); d.setDate(d.getDate() - i);
    const key = localDate(d);
    const dayTasks = await storeGet('tb_tasks_' + key, []);
    if (!Array.isArray(dayTasks)) continue;
    dayTasks.forEach(t => {
      const titleLower = t.title.toLowerCase();
      if (seen.has(titleLower)) return; // already shown today
      const cat  = getCat(t.category);
      const hits = [t.title, t.description||'', cat?.label||''].some(s => s.toLowerCase().includes(q));
      if (hits) {
        seen.add(titleLower);
        results.push({
          title: t.title,
          desc: `${key} · ${t.status}${cat?' · '+cat.label:''}`,
          action: () => {
            closeSearch();
            // Open history to that date
            historyInput.value = key;
            openHistory().then(() => renderHistoryForDate(key));
          },
        });
      }
    });
    if (results.length >= 8) break; // cap at 8 history results
  }
  return results;
}

// ── Categories Manager ─────────────────────────
const catColors = ['#6366f1','#f59e0b','#22c55e','#ef4444','#06b6d4','#8b5cf6','#f97316','#ec4899'];
let newCatColor = catColors[0];

// Build new-cat color picker
const newCatPicker = document.getElementById('new-cat-color-picker');
catColors.forEach((c, i) => {
  const sw = document.createElement('div');
  sw.className = 'color-swatch' + (i === 0 ? ' active' : '');
  sw.style.background = c; sw.dataset.color = c;
  sw.style.width = '16px'; sw.style.height = '16px';
  sw.addEventListener('click', () => {
    newCatColor = c;
    newCatPicker.querySelectorAll('.color-swatch').forEach(x => x.classList.remove('active'));
    sw.classList.add('active');
  });
  newCatPicker.appendChild(sw);
});

function renderCategoriesList() {
  const list = document.getElementById('categories-list');
  if (!categories.length) { list.innerHTML = '<div style="font-size:12px;color:var(--text-muted);text-align:center;padding:12px 0">No categories yet.</div>'; return; }
  list.innerHTML = categories.map(c => `
    <div class="cat-item">
      <div class="cat-item-dot" style="background:${c.color}"></div>
      <span class="cat-item-name">${escHTML(c.label)}</span>
      <button class="cat-del-btn" data-cat-id="${c.id}">✕</button>
    </div>
  `).join('');
  list.querySelectorAll('.cat-del-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.catId;
      categories = categories.filter(c => c.id !== id);
      // Remove from tasks
      tasks.forEach(t => { if (t.category === id) t.category = null; });
      recurringTasks.forEach(t => { if (t.category === id) t.category = null; });
      await saveCategories(); await saveTasks(tasks); await saveRecurring(recurringTasks);
      renderCategoriesList(); render();
    });
  });
}

document.getElementById('btn-categories').addEventListener('click', () => {
  renderCategoriesList();
  document.getElementById('categories-overlay').classList.add('open');
});
document.getElementById('categories-close').addEventListener('click', () => {
  document.getElementById('categories-overlay').classList.remove('open');
});
document.getElementById('categories-overlay').addEventListener('click', e => {
  if (e.target === document.getElementById('categories-overlay'))
    document.getElementById('categories-overlay').classList.remove('open');
});

document.getElementById('btn-add-category').addEventListener('click', async () => {
  const name = document.getElementById('new-cat-name').value.trim();
  if (!name) return;
  categories.push({ id: uuid(), label: name, color: newCatColor });
  await saveCategories();
  document.getElementById('new-cat-name').value = '';
  renderCategoriesList();
  showToast('Category added');
});

document.getElementById('new-cat-name').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('btn-add-category').click();
});

// ── Category Picker Widget ─────────────────────
function buildCategoryPicker(containerId, currentCatId, onSelect) {
  const wrap = document.getElementById(containerId);
  if (!wrap) return;
  wrap.innerHTML = '';

  // pick() calls the external callback then rebuilds so selection is visually instant
  const pick = (id) => {
    onSelect(id);
    buildCategoryPicker(containerId, id, onSelect);
  };

  const noneBtn = document.createElement('button');
  noneBtn.className = 'cat-pick-btn none-btn' + (!currentCatId ? ' selected' : '');
  noneBtn.textContent = 'None';
  noneBtn.addEventListener('click', () => pick(null));
  wrap.appendChild(noneBtn);

  categories.forEach(cat => {
    const btn = document.createElement('button');
    const sel = currentCatId === cat.id;
    btn.className = 'cat-pick-btn' + (sel ? ' selected' : '');
    if (sel) {
      // Selected: solid color background, white text
      btn.style.backgroundColor = cat.color;
      btn.style.borderColor     = cat.color;
      btn.style.color           = '#fff';
    } else {
      // Unselected: faint tinted background + colored left border so color is always visible
      btn.style.backgroundColor = cat.color + '22';
      btn.style.borderColor     = cat.color + '88';
      btn.style.color           = cat.color;
    }
    btn.textContent = cat.label;
    btn.addEventListener('click', () => pick(cat.id));
    wrap.appendChild(btn);
  });
}

// ── Export / Import ────────────────────────────
// Full JSON backup — every data point, exact values, no lossy CSV conversion.

async function buildBackup() {
  const all = await storeGetAll();

  // All dated task lists
  const tasksByDate = {};
  Object.keys(all).forEach(k => {
    if (k.startsWith('tb_tasks_')) {
      const d = k.replace('tb_tasks_', '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) tasksByDate[d] = all[k];
    }
  });

  // All recurring completion logs
  const recurringLogs = {};
  Object.keys(all).forEach(k => {
    if (k.startsWith('tb_rec_log_')) {
      const d = k.replace('tb_rec_log_', '');
      if (Array.isArray(all[k]) && all[k].length) recurringLogs[d] = all[k];
    }
  });

  return {
    _meta: {
      version:    3,
      exportedAt: new Date().toISOString(),
      exportDate: TODAY,
      app:        'TaskBoard',
    },
    // Schema / config
    categories:    categories,
    customBuckets: buckets.filter(b => !b.isBuiltin),
    bucketOrder:   buckets.map(b => b.id),
    settings:      appSettings,
    // Data
    tasks:          tasksByDate,     // { "YYYY-MM-DD": [...tasks] }
    recurringTasks: recurringTasks,
    recurringLogs:  recurringLogs,   // { "YYYY-MM-DD": [...log entries] }
  };
}

async function restoreBackup(data) {
  if (!data?._meta?.app === 'TaskBoard' && !data?.tasks) {
    throw new Error('Not a valid TaskBoard backup file.');
  }

  const summary = { dates:0, taskTotal:0, recurring:0, logs:0, categories:0, buckets:0 };

  // 1. Categories — restore exactly, replacing current set
  if (Array.isArray(data.categories)) {
    categories = data.categories;
    await saveCategories();
    summary.categories = categories.length;
  }

  // 2. Custom buckets — restore, then re-apply order
  if (Array.isArray(data.customBuckets) && data.customBuckets.length) {
    await storeSet({ tb_custom_buckets: data.customBuckets });
    summary.buckets = data.customBuckets.length;
  }
  if (Array.isArray(data.bucketOrder) && data.bucketOrder.length) {
    await storeSet({ tb_bucket_order: data.bucketOrder });
  }

  // 3. All dated task lists — write every date verbatim
  if (data.tasks && typeof data.tasks === 'object') {
    for (const [date, dayTasks] of Object.entries(data.tasks)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Array.isArray(dayTasks)) {
        await storeSet({ ['tb_tasks_' + date]: dayTasks });
        summary.dates++;
        summary.taskTotal += dayTasks.length;
      }
    }
  }

  // 4. Recurring tasks — restore exactly
  if (Array.isArray(data.recurringTasks)) {
    recurringTasks = data.recurringTasks;
    await saveRecurring(recurringTasks);
    summary.recurring = recurringTasks.length;
  }

  // 5. Recurring logs — restore all dates exactly
  if (data.recurringLogs && typeof data.recurringLogs === 'object') {
    for (const [date, log] of Object.entries(data.recurringLogs)) {
      if (Array.isArray(log)) {
        await storeSet({ ['tb_rec_log_' + date]: log });
        summary.logs++;
      }
    }
  }

  // 6. Settings — restore if present
  if (data.settings && typeof data.settings === 'object') {
    appSettings = { resetHour: 5, resetMinute: 30, ...data.settings };
    await saveSettings();
  }

  // Reload today's tasks and buckets into memory
  tasks        = await getTasks();
  lastSnapshot = JSON.stringify(tasks);
  await loadBuckets();

  return summary;
}

document.getElementById('btn-export').addEventListener('click', async () => {
  const backup = await buildBackup();
  const json   = JSON.stringify(backup, null, 2);
  const blob   = new Blob([json], { type: 'application/json' });
  const url    = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), {
    href:     url,
    download: `taskboard-backup-${TODAY}.json`,
  }).click();
  URL.revokeObjectURL(url);
  showToast(`Backup saved — ${Object.keys(backup.tasks).length} day(s) of tasks`);
});

const importInput = document.getElementById('import-file-input');
document.getElementById('btn-import').addEventListener('click', () => importInput.click());
importInput.addEventListener('change', () => {
  const file = importInput.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = async e => {
    importInput.value = '';
    let data;
    try { data = JSON.parse(e.target.result); }
    catch { alert('Could not read file — make sure it is a .json TaskBoard backup.'); return; }

    try {
      const s = await restoreBackup(data);
      renderBoard(); render(); await renderRecurring(); renderTimeline();
      alert([
        `✓ Restore complete`,
        `  ${s.dates} day(s) of tasks (${s.taskTotal} total tasks)`,
        `  ${s.recurring} recurring task(s)`,
        `  ${s.logs} recurring log day(s)`,
        `  ${s.categories} categor${s.categories===1?'y':'ies'}`,
        s.buckets ? `  ${s.buckets} custom column(s)` : '',
      ].filter(Boolean).join('\n'));
    } catch(err) {
      alert('Import failed: ' + err.message);
    }
  };
  reader.readAsText(file);
});

// ── Task Modal ─────────────────────────────────
const overlay      = document.getElementById('modal-overlay');
const fTitle       = document.getElementById('f-title');
const fDescEl      = document.getElementById('f-desc');   // contenteditable div
const fType        = document.getElementById('f-type');
const fPriority    = document.getElementById('f-priority');
const fImpact      = document.getElementById('f-impact');
const fDeadline    = document.getElementById('f-deadline');
const fTime        = document.getElementById('f-time');
const fCarry       = document.getElementById('f-carry');
const fPinned      = document.getElementById('f-pinned');
const fIsBreak     = document.getElementById('f-isbreak');
const fBreakFields = document.getElementById('break-toggle-fields');
const fBreakTime   = document.getElementById('f-break-time');
const breakWrap    = document.getElementById('break-time-field');
const fSchedStart  = document.getElementById('f-scheduled-start');
const fBucket      = document.getElementById('f-bucket');
const fBucketRow   = document.getElementById('f-bucket-row');

// ── Rich-text description toolbar ──────────────
let inlineCatColor = CAT_COLORS[0];

document.getElementById('f-desc-toolbar').addEventListener('click', e => {
  const btn = e.target.closest('[data-cmd]'); if (!btn) return;
  const cmd = btn.dataset.cmd;
  fDescEl.focus();
  if (cmd === 'bold')   { document.execCommand('bold'); }
  else if (cmd === 'italic') { document.execCommand('italic'); }
  else if (cmd === 'ul') { document.execCommand('insertUnorderedList'); }
  else if (cmd === 'ol') { document.execCommand('insertOrderedList'); }
  else if (cmd === 'link') {
    const url = prompt('Enter URL:');
    if (url) document.execCommand('createLink', false, url);
  }
});

// Prevent toolbar clicks from blurring editor
document.getElementById('f-desc-toolbar').addEventListener('mousedown', e => e.preventDefault());

// ── Inline category add ────────────────────────
const inlineCatColors = CAT_COLORS;
(function buildInlineCatColors() {
  const picker = document.getElementById('f-new-cat-colors');
  if (!picker) return;
  inlineCatColors.forEach((c, i) => {
    const sw = document.createElement('div');
    sw.className = 'color-swatch' + (i === 0 ? ' active' : '');
    sw.style.cssText = `background:${c};width:14px;height:14px`;
    sw.dataset.color = c;
    sw.addEventListener('click', () => {
      inlineCatColor = c;
      picker.querySelectorAll('.color-swatch').forEach(x => x.classList.remove('active'));
      sw.classList.add('active');
    });
    picker.appendChild(sw);
  });
})();

document.getElementById('f-cat-add-inline')?.addEventListener('click', () => {
  document.getElementById('f-cat-new-row').style.display = '';
  document.getElementById('f-new-cat-name').focus();
});
document.getElementById('f-btn-cancel-cat')?.addEventListener('click', () => {
  document.getElementById('f-cat-new-row').style.display = 'none';
  document.getElementById('f-new-cat-name').value = '';
});
document.getElementById('f-btn-add-cat')?.addEventListener('click', async () => {
  const name = document.getElementById('f-new-cat-name').value.trim(); if (!name) return;
  const newCat = { id: uuid(), label: name, color: inlineCatColor };
  categories.push(newCat);
  await saveCategories();
  selectedCat = newCat.id;
  document.getElementById('f-new-cat-name').value = '';
  document.getElementById('f-cat-new-row').style.display = 'none';
  buildCategoryPicker('f-category-wrap', selectedCat, id2 => { selectedCat = id2; });
  showToast(`Category "${name}" added`);
});

fIsBreak.addEventListener('change', () => {
  const b = fIsBreak.checked;
  fBreakFields.style.display = b ? 'none' : '';
  breakWrap.style.display    = b ? '' : 'none';
});

function populateBucketSelect() {
  fBucket.innerHTML = '';
  buckets.forEach(b => {
    const opt = document.createElement('option');
    opt.value = b.id; opt.textContent = b.label;
    fBucket.appendChild(opt);
  });
}

function openModal(id = null, preselectedBucket = null) {
  editingId   = id;
  selectedCat = null;
  fIsBreak.checked = false; fBreakFields.style.display = ''; breakWrap.style.display = 'none';
  document.getElementById('modal-delete').style.display = id ? '' : 'none';
  document.getElementById('f-cat-new-row').style.display = 'none';

  // Bucket selector: show only for new tasks
  fBucketRow.style.display = id ? 'none' : '';
  populateBucketSelect();
  if (preselectedBucket) fBucket.value = preselectedBucket;

  if (id) {
    const t = tasks.find(x => x.id === id); if (!t) return;
    document.getElementById('modal-title').textContent = 'Edit Task';
    fTitle.value = t.title;
    fDescEl.innerHTML = t.description || '';
    fType.value = t.type||'addon';
    fPriority.value = t.priority||'medium'; fImpact.value = t.impact||'';
    fDeadline.value = t.deadline||''; fTime.value = t.timeEstimate||'';
    fCarry.checked = t.carryForward; fPinned.checked = t.pinned||false;
    fSchedStart.value = t.scheduledStart||'';
    fIsBreak.checked = t.isBreak||false;
    if (t.isBreak) { fBreakFields.style.display='none'; breakWrap.style.display=''; fBreakTime.value=t.timeEstimate||'60'; }
    selectedCat = t.category||null;
  } else {
    document.getElementById('modal-title').textContent = 'Add Task';
    fTitle.value=''; fDescEl.innerHTML=''; fType.value='addon'; fPriority.value='medium';
    fImpact.value=''; fDeadline.value=''; fTime.value=''; fCarry.checked=false; fPinned.checked=false; fSchedStart.value='';
  }

  buildCategoryPicker('f-category-wrap', selectedCat, id2 => { selectedCat = id2; });
  overlay.classList.add('open'); fTitle.focus();
}

function closeModal() { overlay.classList.remove('open'); editingId = null; }
overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });
document.getElementById('modal-cancel').addEventListener('click', closeModal);
document.getElementById('modal-delete').addEventListener('click', async () => {
  if (!editingId) return;
  tasks = tasks.filter(x => x.id !== editingId);
  await saveTasks(tasks);
  closeModal(); render(); renderTimeline();
  showToast('Task deleted');
});

document.getElementById('modal-save').addEventListener('click', async () => {
  const title = fTitle.value.trim(); if (!title) { fTitle.focus(); return; }
  const isBreak = fIsBreak.checked;
  const description = fDescEl.innerHTML.trim() === '<br>' ? '' : fDescEl.innerHTML.trim();
  const timeEstimate = isBreak ? (fBreakTime.value||'60') : (fTime.value||'');
  const scheduledStart = fSchedStart.value || null;
  const targetBucket = fBucket.value || 'todo';

  if (editingId) {
    const t = tasks.find(x => x.id === editingId);
    if (t) Object.assign(t, {
      title, description,
      type: isBreak ? 'addon' : fType.value, priority: isBreak ? 'low' : fPriority.value,
      impact: isBreak ? '' : fImpact.value, deadline: isBreak ? null : (fDeadline.value||null),
      timeEstimate, scheduledStart, carryForward: fCarry.checked, pinned: fPinned.checked, isBreak,
      category: selectedCat,
    });
  } else {
    tasks.push({
      id: uuid(), title, description,
      type: isBreak ? 'addon' : fType.value, status: targetBucket,
      priority: isBreak ? 'low' : fPriority.value, impact: isBreak ? '' : fImpact.value,
      deadline: isBreak ? null : (fDeadline.value||null), timeEstimate, scheduledStart,
      carryForward: fCarry.checked, pinned: fPinned.checked, isBreak,
      createdDate: TODAY, carriedFrom: null, order: nextOrder(targetBucket), archived: false,
      category: selectedCat,
    });
  }
  await saveTasks(tasks); closeModal(); render(); renderTimeline();
});

fTitle.addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('modal-save').click(); });
document.getElementById('btn-add-task').addEventListener('click', () => openModal());

// ── Add Bucket ─────────────────────────────────
const bkOverlay = document.getElementById('bucket-modal-overlay');
let bkColor = '#6366f1';

document.querySelectorAll('.color-swatch').forEach(sw => {
  sw.addEventListener('click', () => {
    document.querySelectorAll('#bk-color-picker .color-swatch').forEach(x => x.classList.remove('active'));
    sw.classList.add('active'); bkColor = sw.dataset.color;
  });
});

document.getElementById('btn-add-bucket').addEventListener('click', () => {
  document.getElementById('bk-label').value = '';
  bkColor = '#6366f1';
  document.querySelectorAll('#bk-color-picker .color-swatch').forEach((sw, i) => sw.classList.toggle('active', i===0));
  bkOverlay.classList.add('open');
  document.getElementById('bk-label').focus();
});
document.getElementById('bucket-modal-cancel').addEventListener('click', () => bkOverlay.classList.remove('open'));
bkOverlay.addEventListener('click', e => { if (e.target === bkOverlay) bkOverlay.classList.remove('open'); });
document.getElementById('bucket-modal-save').addEventListener('click', async () => {
  const label = document.getElementById('bk-label').value.trim(); if (!label) return;
  const newB  = { id:'b_'+uuid(), label, color:bkColor, isBuiltin:false, order:buckets.length };
  buckets.push(newB);
  await saveCustomBuckets();
  bkOverlay.classList.remove('open');
  renderBoard(); render();
});

// ── Archive ────────────────────────────────────
const archiveOverlay = document.getElementById('archive-overlay');
document.getElementById('btn-archive').addEventListener('click', () => { renderArchive(); archiveOverlay.classList.add('open'); });
document.getElementById('archive-close').addEventListener('click', () => archiveOverlay.classList.remove('open'));
archiveOverlay.addEventListener('click', e => { if (e.target === archiveOverlay) archiveOverlay.classList.remove('open'); });

function renderArchive() {
  const list = document.getElementById('archive-list');
  const archived = tasks.filter(t => t.archived);
  if (!archived.length) { list.innerHTML = `<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:24px">No archived tasks.</p>`; return; }
  list.innerHTML = archived.map(t => `
    <div class="archive-item">
      <div>
        <div class="archive-item-title">${escHTML(t.title)}</div>
        <div class="archive-item-meta">${t.status} · ${t.priority}${t.impact?' · '+t.impact:''}</div>
      </div>
      <button class="archive-restore-btn" data-id="${t.id}">Restore</button>
    </div>
  `).join('');
  list.querySelectorAll('.archive-restore-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const task = tasks.find(x => x.id === btn.dataset.id);
      if (task) { task.archived = false; task.scheduledStart = null; await saveTasks(tasks); render(); renderArchive(); renderTimeline(); }
    });
  });
}

// ── Recurring ──────────────────────────────────
async function getRecurring()    { const v = await storeGet('tb_recurring',[]); return Array.isArray(v) ? v : []; }
async function saveRecurring(r)  { await storeSet({ tb_recurring: r }); flashSaved(); }
async function getRecLog(date)   { const v = await storeGet('tb_rec_log_'+date,[]); return Array.isArray(v) ? v : []; }
async function saveRecLog(d, l)  { await storeSet({ ['tb_rec_log_'+d]: l }); }

async function renderRecurring() {
  const wrap  = document.getElementById('cards-recurring');
  const cnt   = document.getElementById('count-recurring');
  if (!wrap) return;
  const todayLog = await getRecLog(TODAY);
  const doneIds  = new Set(todayLog.map(e => e.id));
  // Cache for use by scheduleTasks (synchronous timeline render needs this)
  todayRecLogIds = doneIds;
  wrap.innerHTML = ''; cnt.textContent = recurringTasks.length;

  if (!recurringTasks.length) {
    wrap.innerHTML = `<div class="empty-col"><div class="empty-icon">🔁</div><span>No recurring tasks</span></div>`;
    return;
  }

  const sorted = [...recurringTasks].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return (a.order??0) - (b.order??0);
  });

  sorted.forEach(t => {
    const done    = doneIds.has(t.id);
    const hidden  = tlHiddenRecIds.has(t.id);
    const card = document.createElement('div');
    const cat  = getCat(t.category);
    card.className = `rec-card${done?' done-today':''}${t.pinned?' is-pinned':''}${hidden?' tl-hidden':''}`;
    card.draggable  = true;
    const time = fmtTime(t.timeEstimate);
    const impactHTML = t.impact ? `<span class="impact-badge ${t.impact}">${{critical:'🚨',high:'⬆',medium:'➡',low:'⬇'}[t.impact]} ${t.impact}</span>` : '';
    const catHTML    = cat ? `<span class="cat-chip" style="background:${cat.color}22;color:${cat.color};border:1px solid ${cat.color}55">🏷 ${escHTML(cat.label)}</span>` : '';

    card.innerHTML = `
      <div class="rec-check"></div>
      <div class="rec-body">
        <div class="rec-title">${escHTML(t.title)}${t.pinned?` <span class="pin-badge">📌</span>`:''}</div>
        <div class="rec-meta">
          ${time ? `<span class="time-chip">⏱ ${time}</span>` : ''}
          ${impactHTML}
          ${catHTML}
          ${t.description ? `<span style="font-size:10px;color:var(--text-muted)">${escHTML(t.description.slice(0,40))}${t.description.length>40?'…':''}</span>` : ''}
          <div class="rec-actions">
            <button class="card-action-btn btn-ghost" data-act="tl-hide" title="${hidden ? 'Show on timeline' : 'Hide from timeline'}">
              ${hidden ? '◎' : '◉'}
            </button>
            <button class="card-action-btn btn-ghost" data-act="pin"  title="${t.pinned?'Unpin':'Pin'}">📌</button>
            <button class="card-action-btn btn-ghost" data-act="edit">✎</button>
            <button class="card-action-btn btn-danger" data-act="del">✕</button>
          </div>
        </div>
      </div>`;

    // Tick done/undone
    card.addEventListener('click', async e => {
      if (e.target.closest('[data-act]')) return;
      const log = await getRecLog(TODAY);
      if (done) {
        await saveRecLog(TODAY, log.filter(x => x.id !== t.id));
      } else {
        log.push({ id:t.id, title:t.title, timeEstimate:t.timeEstimate, completedAt:Date.now() });
        await saveRecLog(TODAY, log);
      }
      await renderRecurring(); await updateRecAnalytics();
      renderTimeline(); // recurring done-state changed — update timeline colors
    });

    card.querySelector('[data-act="tl-hide"]')?.addEventListener('click', async e => {
      e.stopPropagation();
      if (tlHiddenRecIds.has(t.id)) {
        tlHiddenRecIds.delete(t.id);
      } else {
        tlHiddenRecIds.add(t.id);
      }
      await savePrefs();
      await renderRecurring();
      renderTimeline();
    });
    card.querySelector('[data-act="pin"]')?.addEventListener('click', async e => {
      e.stopPropagation(); t.pinned = !t.pinned;
      await saveRecurring(recurringTasks); await renderRecurring();
    });
    card.querySelector('[data-act="edit"]')?.addEventListener('click', e => { e.stopPropagation(); openRecModal(t.id); });
    card.querySelector('[data-act="del"]')?.addEventListener('click', async e => {
      e.stopPropagation(); recurringTasks = recurringTasks.filter(x => x.id !== t.id);
      // Also clean up any hidden state for this task
      tlHiddenRecIds.delete(t.id);
      await savePrefs();
      await saveRecurring(recurringTasks); await renderRecurring();
    });

    // ── Recurring drag-to-reorder (module-scoped recDragSrc) ──
    card.addEventListener('dragstart', e => {
      recDragSrc = t.id; e.dataTransfer.effectAllowed = 'move';
      setTimeout(() => card.classList.add('dragging'), 0);
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      wrap.querySelectorAll('.rec-card').forEach(c => c.classList.remove('drag-over-top','drag-over-bottom'));
      recDragSrc = null;
    });
    card.addEventListener('dragover', e => {
      e.preventDefault(); e.stopPropagation();
      if (!recDragSrc || recDragSrc === t.id) return;
      wrap.querySelectorAll('.rec-card').forEach(c => c.classList.remove('drag-over-top','drag-over-bottom'));
      const mid = card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2;
      card.classList.add(e.clientY < mid ? 'drag-over-top' : 'drag-over-bottom');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over-top','drag-over-bottom'));
    card.addEventListener('drop', async e => {
      e.preventDefault(); e.stopPropagation();
      if (!recDragSrc || recDragSrc === t.id) return;
      const srcIdx = recurringTasks.findIndex(x => x.id === recDragSrc);
      const tgtIdx = recurringTasks.findIndex(x => x.id === t.id);
      if (srcIdx === -1 || tgtIdx === -1) return;
      const before = e.clientY < card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2;
      card.classList.remove('drag-over-top','drag-over-bottom');
      const [moved] = recurringTasks.splice(srcIdx, 1);
      const newIdx  = recurringTasks.findIndex(x => x.id === t.id);
      recurringTasks.splice(before ? newIdx : newIdx + 1, 0, moved);
      recurringTasks.forEach((x, i) => x.order = i);
      recDragSrc = null;
      await saveRecurring(recurringTasks); await renderRecurring();
    });

    wrap.appendChild(card);
  });
}

async function updateRecAnalytics() {
  const el = document.getElementById('rec-analytics'); if (!el) return;
  const days = [];
  for (let i = 0; i < 30; i++) { const d = new Date(); d.setDate(d.getDate()-i); days.push(localDate(d)); }
  const entries = [];
  for (const day of days) { const log = await getRecLog(day); if (log.length) entries.push({ date:day, log }); }

  drawRecChart(days.slice(0, 14));

  if (!entries.length) { el.innerHTML = `<p style="font-size:11px;color:var(--text-muted)">Complete recurring tasks to see your log here.</p>`; return; }
  el.innerHTML = entries.map(({ date, log }) => {
    const mins = log.reduce((s,e) => s + (Number(e.timeEstimate)||0), 0);
    return `<div class="rec-log-day">
      <div class="rec-log-header"><span class="rec-log-date">${date}</span><span class="rec-log-meta"><span>✓ ${log.length}</span>${mins?`<span>⏱ ${fmtTime(mins)}</span>`:''}</span></div>
      <div class="rec-log-tasks">${log.map(e => `<div class="rec-log-task">${escHTML(e.title)}${e.timeEstimate?` <span style="color:var(--accent);font-weight:600">(${fmtTime(e.timeEstimate)})</span>`:''}</div>`).join('')}</div>
    </div>`;
  }).join('');
}

async function drawRecChart(days) {
  const canvas = document.getElementById('rec-chart'); if (!canvas || !canvas.getContext) return;
  const counts = [];
  for (const day of days) { const log = await getRecLog(day); counts.push(log.length); }
  const ctx = canvas.getContext('2d');
  const w = canvas.width = canvas.offsetWidth || 220, h = canvas.height = 80;
  ctx.clearRect(0, 0, w, h);
  const max = Math.max(...counts, 1);
  const bw  = Math.floor((w-16) / days.length) - 3;
  counts.forEach((c, i) => {
    const bh = Math.round((c/max) * (h-20));
    const x  = 8 + i*(bw+3), y = h - bh - 14;
    ctx.fillStyle = c > 0 ? '#f97316' : '#2e3349';
    ctx.beginPath(); ctx.roundRect(x, y, bw, bh, 3); ctx.fill();
    const d = new Date(days[i]+'T00:00:00');
    ctx.fillStyle='#6b7280'; ctx.font='9px Inter,system-ui,sans-serif';
    ctx.textAlign='center'; ctx.fillText(d.getDate(), x+bw/2, h-2);
  });
}

// ── Recurring Modal ────────────────────────────
const recOverlay = document.getElementById('rec-modal-overlay');
let recEditingId = null;

function openRecModal(id = null) {
  recEditingId    = id;
  selectedRecCat  = null;
  if (id) {
    const t = recurringTasks.find(x => x.id === id); if (!t) return;
    document.getElementById('rec-modal-title').textContent = 'Edit Recurring';
    document.getElementById('rf-title').value = t.title;
    document.getElementById('rf-desc').value  = t.description||'';
    document.getElementById('rf-time').value  = t.timeEstimate||'';
    document.getElementById('rf-impact').value = t.impact||'';
    selectedRecCat = t.category||null;
  } else {
    document.getElementById('rec-modal-title').textContent = 'Add Recurring Task';
    document.getElementById('rf-title').value = '';
    document.getElementById('rf-desc').value  = '';
    document.getElementById('rf-time').value  = '';
    document.getElementById('rf-impact').value = '';
  }
  buildCategoryPicker('rf-category-wrap', selectedRecCat, id2 => { selectedRecCat = id2; });
  recOverlay.classList.add('open'); document.getElementById('rf-title').focus();
}

function closeRecModal() { recOverlay.classList.remove('open'); recEditingId = null; }
recOverlay.addEventListener('click', e => { if (e.target === recOverlay) closeRecModal(); });
document.getElementById('rec-modal-cancel').addEventListener('click', closeRecModal);
document.getElementById('rec-modal-save').addEventListener('click', async () => {
  const title = document.getElementById('rf-title').value.trim(); if (!title) return;
  const impact = document.getElementById('rf-impact').value;
  if (recEditingId) {
    const t = recurringTasks.find(x => x.id === recEditingId);
    if (t) Object.assign(t, { title, description:document.getElementById('rf-desc').value.trim(), timeEstimate:document.getElementById('rf-time').value||'', impact, category:selectedRecCat });
  } else {
    recurringTasks.push({ id:uuid(), title, description:document.getElementById('rf-desc').value.trim(), timeEstimate:document.getElementById('rf-time').value||'', impact, category:selectedRecCat, order:recurringTasks.length });
  }
  await saveRecurring(recurringTasks); closeRecModal(); await renderRecurring();
});
document.getElementById('rf-title').addEventListener('keydown', e => { if (e.key==='Enter') document.getElementById('rec-modal-save').click(); });
document.getElementById('btn-add-recurring').addEventListener('click', () => openRecModal());

// ── Analytics ──────────────────────────────────
let analyticsPeriod = 7; // days

const IMPACT_SCORE = { critical: 4, high: 3, medium: 2, low: 1 };

async function loadAnalytics(days) {
  const body = document.getElementById('analytics-body'); if (!body) return;
  // Anchor to TODAY (effective board date, not wall-clock) so pre-reset-time readings are correct
  const [yr, mo, da] = TODAY.split('-').map(Number);
  const todayDate = new Date(yr, mo - 1, da);

  // Collect done tasks across the period
  const allDone = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(todayDate); d.setDate(d.getDate() - i);
    const key = localDate(d);
    const dayTasks = await storeGet('tb_tasks_' + key, []);
    if (!Array.isArray(dayTasks)) continue;
    dayTasks.forEach(t => {
      if (!t.isBreak && t.status === 'done' && t.timeEstimate) allDone.push(t);
    });
  }

  if (!allDone.length) {
    body.innerHTML = `<div class="analytic-empty">No completed tasks with time estimates in this period.</div>`;
    return;
  }

  // Group by impact level, compute ratio = impact score / hours spent
  const groups = {};
  allDone.forEach(t => {
    const impact = t.impact || 'none';
    if (!groups[impact]) groups[impact] = { tasks: [], totalMins: 0, score: 0 };
    groups[impact].tasks.push(t);
    groups[impact].totalMins += Number(t.timeEstimate) || 0;
    groups[impact].score     += IMPACT_SCORE[impact] || 0;
  });

  const impactOrder = ['critical', 'high', 'medium', 'low', 'none'];
  const impactIcon  = { critical:'🚨', high:'⬆', medium:'➡', low:'⬇', none:'—' };

  // Build summary rows (impact level → total hours → efficiency score)
  let html = `<div style="font-size:10px;color:var(--text-muted);margin-bottom:8px">${days}-day window · ${allDone.length} tasks done</div>`;

  impactOrder.forEach(impact => {
    const g = groups[impact]; if (!g) return;
    const hrs = (g.totalMins / 60).toFixed(1);
    const ratio = g.totalMins ? (g.score / (g.totalMins / 60)).toFixed(2) : '—';
    html += `
      <div class="analytic-row">
        <span class="analytic-impact">${impactIcon[impact]}</span>
        <span class="analytic-label">${impact === 'none' ? 'No impact set' : impact.charAt(0).toUpperCase()+impact.slice(1)}</span>
        <span class="analytic-time">${hrs}h</span>
        <span class="analytic-ratio">${ratio !== '—' ? ratio+'/hr' : '—'}</span>
      </div>`;
  });

  // Top 3 highest-ratio individual tasks
  const ranked = allDone
    .filter(t => t.impact)
    .map(t => ({ ...t, ratio: (IMPACT_SCORE[t.impact]||0) / ((Number(t.timeEstimate)||60)/60) }))
    .sort((a,b) => b.ratio - a.ratio)
    .slice(0, 3);

  if (ranked.length) {
    html += `<div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.3px;color:var(--text-muted);margin:10px 0 4px">Top tasks by efficiency</div>`;
    ranked.forEach(t => {
      html += `
        <div class="analytic-row">
          <span class="analytic-impact">${impactIcon[t.impact]}</span>
          <span class="analytic-label" title="${escHTML(t.title)}">${escHTML(t.title)}</span>
          <span class="analytic-time">${fmtTime(t.timeEstimate)}</span>
          <span class="analytic-ratio">${t.ratio.toFixed(1)}/hr</span>
        </div>`;
    });
  }

  body.innerHTML = html;
}

// Period picker buttons
document.querySelectorAll('.period-btn').forEach(btn => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('.period-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    analyticsPeriod = parseInt(btn.dataset.period, 10);
    await loadAnalytics(analyticsPeriod);
  });
});

// ── Sidebar tabs ───────────────────────────────
document.querySelectorAll('.sidebar-tab').forEach(btn => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('.sidebar-tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.dataset.tab;
    document.getElementById('tab-today').style.display     = tab === 'today'     ? '' : 'none';
    document.getElementById('tab-analytics').style.display = tab === 'analytics' ? '' : 'none';
    document.getElementById('tab-recurring').style.display = tab === 'recurring' ? '' : 'none';
    if (tab === 'recurring') await updateRecAnalytics();
    if (tab === 'analytics') await loadAnalytics(analyticsPeriod);
  });
});

// ── History ────────────────────────────────────
const historyOverlay = document.getElementById('history-overlay');
const historyInput   = document.getElementById('history-date-input');
let   historyCurrentDate = null;

async function getAllStoredDates() {
  const all = await storeGetAll();
  return Object.keys(all)
    .filter(k => k.startsWith('tb_tasks_'))
    .map(k => k.replace('tb_tasks_',''))
    .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))  // include TODAY so user can review current board
    .sort().reverse();
}

function renderHistoryDots(dates, selected) {
  const el = document.getElementById('history-date-dots'); el.innerHTML = '';
  if (!dates.length) { el.innerHTML = '<span style="font-size:11px;color:var(--text-muted)">No past data</span>'; return; }
  dates.forEach(d => {
    const isToday = d === TODAY;
    const dot = document.createElement('div');
    dot.className = 'date-dot' + (d === selected ? ' active' : '') + (isToday ? ' date-dot-today' : '');
    dot.title = isToday ? `${d} (Today)` : d;
    dot.addEventListener('click', () => {
      historyInput.value = d; renderHistoryForDate(d);
      document.querySelectorAll('.date-dot').forEach(x => x.classList.remove('active')); dot.classList.add('active');
    });
    el.appendChild(dot);
  });
}

async function renderHistoryForDate(date) {
  historyCurrentDate = date;
  const dayTasks = await storeGet('tb_tasks_'+date, []);
  const hBoard   = document.getElementById('history-board');
  const hSum     = document.getElementById('history-summary');
  const hNo      = document.getElementById('history-no-data');
  hBoard.innerHTML = ''; hSum.innerHTML = '';
  if (!dayTasks.length) { hNo.style.display = ''; return; }
  hNo.style.display = 'none';

  const statuses = [...new Set(['todo','inprogress','done',...dayTasks.map(t=>t.status)])];
  statuses.forEach(status => {
    const bk   = buckets.find(b => b.id === status) || { label:status, color:'#6b7280' };
    const list = dayTasks.filter(t => t.status === status).sort((a,b) => (a.order??0)-(b.order??0));
    const col  = document.createElement('div'); col.className = 'history-col';
    col.innerHTML = `<div class="history-col-title"><span style="width:7px;height:7px;border-radius:50%;background:${bk.color};display:inline-block"></span>${escHTML(bk.label)} (${list.length})</div>`;
    if (!list.length) {
      col.innerHTML += `<div style="font-size:11px;color:var(--text-muted);text-align:center;padding:12px 0">None</div>`;
    } else {
      list.forEach(t => {
        const time = fmtTime(t.timeEstimate);
        let meta = '';
        if (t.isBreak) meta += `<span class="badge badge-break">⏱ Wasted</span>`;
        else { meta += `<span class="badge badge-${t.type}">${t.type==='constant'?'🔁':'➕'} ${t.type}</span>`; meta += `<span class="priority-pip ${t.priority}">${t.priority}</span>`; }
        if (t.impact) meta += `<span class="impact-badge ${t.impact}">${t.impact}</span>`;
        if (time)     meta += `<span class="time-chip">⏱ ${time}</span>`;
        const cat = getCat(t.category);
        if (cat) meta += `<span class="cat-chip" style="background:${cat.color}22;color:${cat.color};border:1px solid ${cat.color}55">🏷 ${escHTML(cat.label)}</span>`;

        const card = document.createElement('div');
        card.className = `history-card priority-${t.priority||'medium'}`;
        card.innerHTML = `
          <div class="${status==='done'?'history-card-title done-text':'history-card-title'}">${escHTML(t.title)}</div>
          <div class="history-card-meta">${meta}</div>
          ${t.description ? `<div class="history-card-desc">${escHTML(t.description)}</div>` : ''}
          ${status !== 'done' && !t.archived && date !== TODAY ? `<button class="history-restore-task-btn" data-id="${t.id}" data-date="${date}">↩ Restore to today</button>` : ''}
        `;
        card.querySelector('.history-restore-task-btn')?.addEventListener('click', async e => {
          e.stopPropagation();
          // Dedup: skip if an equivalent task (same sourceId chain) already exists today
          const srcId = t.sourceId || t.id;
          const alreadyHere = tasks.find(x => x.id === t.id || x.sourceId === srcId || (x.sourceId && x.sourceId === t.id));
          if (alreadyHere) { showToast('Already on today\'s board'); e.target.textContent = '✓ Already here'; e.target.disabled = true; return; }
          const newTask = { ...t, id:uuid(), sourceId:srcId, scheduledStart:null, createdDate:TODAY, carriedFrom:date, order:nextOrder(t.status), pinned:false, archived:false };
          tasks.push(newTask);
          await saveTasks(tasks); render(); renderTimeline();
          e.target.textContent = '✓ Restored'; e.target.disabled = true;
          showToast(`"${t.title}" restored to today`);
        });
        card.addEventListener('click', e => {
          if (!e.target.closest('.history-restore-task-btn')) openHistoryDetail(t, date);
        });
        col.appendChild(card);
      });
    }
    hBoard.appendChild(col);
  });

  const real = dayTasks.filter(t => !t.isBreak);
  const done = real.filter(t => t.status === 'done').length;
  const mins = real.reduce((s,t) => s + (Number(t.timeEstimate)||0), 0);
  hSum.innerHTML = `<span>📅 ${date}</span><span>✅ ${done}/${real.length} done (${real.length?Math.round(done/real.length*100):0}%)</span>${mins?`<span>⏱ ${fmtTime(mins)}</span>`:''}<span>⏱ Wasted: ${dayTasks.filter(t=>t.isBreak).length}</span>`;
}

// Restore entire day
document.getElementById('btn-restore-day').addEventListener('click', async () => {
  if (!historyCurrentDate || historyCurrentDate === TODAY) {
    showToast('Already viewing today\'s board'); return;
  }
  const dayTasks = await storeGet('tb_tasks_'+historyCurrentDate, []);
  const toRestore = dayTasks.filter(t => t.status !== 'done' && !t.archived);
  if (!toRestore.length) { showToast('Nothing to restore from this day'); return; }
  let added = 0;
  toRestore.forEach(t => {
    const srcId = t.sourceId || t.id;
    // Dedup: skip if same task (by id or sourceId chain) already on today's board
    const alreadyHere = tasks.find(x => x.id === t.id || x.sourceId === srcId || (x.sourceId && x.sourceId === t.id));
    if (!alreadyHere) {
      tasks.push({ ...t, id:uuid(), sourceId:srcId, scheduledStart:null, createdDate:TODAY, carriedFrom:historyCurrentDate, order:nextOrder(t.status), pinned:false });
      added++;
    }
  });
  await saveTasks(tasks); render(); renderTimeline();
  showToast(added ? `${added} task${added!==1?'s':''} restored from ${historyCurrentDate}` : 'All tasks already on today\'s board');
});

async function openHistory() {
  const dates  = await getAllStoredDates();
  const latest = dates[0] || '';
  historyInput.value = latest;
  historyInput.max   = localDate(new Date(Date.now()-86400000));
  renderHistoryDots(dates, latest);
  if (latest) await renderHistoryForDate(latest);
  else {
    document.getElementById('history-no-data').style.display = '';
    document.getElementById('history-board').innerHTML = '';
    document.getElementById('history-summary').innerHTML = '';
  }
  historyOverlay.classList.add('open');
}

historyInput.addEventListener('change', async () => {
  const d = historyInput.value; if (!d) return;
  await renderHistoryForDate(d);
  document.querySelectorAll('.date-dot').forEach(x => x.classList.toggle('active', x.title===d));
});
document.getElementById('history-close').addEventListener('click', () => historyOverlay.classList.remove('open'));
historyOverlay.addEventListener('click', e => { if (e.target === historyOverlay) historyOverlay.classList.remove('open'); });
document.getElementById('btn-history').addEventListener('click', openHistory);

// ── Help Modal ─────────────────────────────────
document.getElementById('btn-help').addEventListener('click', () => {
  document.getElementById('help-overlay').classList.add('open');
});
document.getElementById('help-close').addEventListener('click', () => {
  document.getElementById('help-overlay').classList.remove('open');
});
document.getElementById('help-overlay').addEventListener('click', e => {
  if (e.target === document.getElementById('help-overlay'))
    document.getElementById('help-overlay').classList.remove('open');
});

// ── Settings Modal ─────────────────────────────
document.getElementById('btn-settings').addEventListener('click', () => {
  const pad = n => String(n).padStart(2, '0');
  document.getElementById('settings-reset-time').value = `${pad(appSettings.resetHour)}:${pad(appSettings.resetMinute)}`;
  document.getElementById('settings-overlay').classList.add('open');
});

function closeSettings() { document.getElementById('settings-overlay').classList.remove('open'); }
document.getElementById('settings-close').addEventListener('click', closeSettings);
document.getElementById('settings-cancel').addEventListener('click', closeSettings);
document.getElementById('settings-overlay').addEventListener('click', e => {
  if (e.target === document.getElementById('settings-overlay')) closeSettings();
});

document.getElementById('settings-save').addEventListener('click', async () => {
  const val = document.getElementById('settings-reset-time').value;
  if (!val) { closeSettings(); return; }
  const [h, m] = val.split(':').map(Number);
  appSettings.resetHour   = h;
  appSettings.resetMinute = m;
  await saveSettings();
  closeSettings();
  // If the new reset time changes what "today" is, re-boot immediately
  const newEffective = getEffectiveDate();
  if (newEffective !== TODAY) { TODAY = newEffective; boot(); }
  showToast(`Reset time set to ${val}`);
});

// ── History Detail Modal ────────────────────────
function openHistoryDetail(task, date) {
  const el  = document.getElementById('hist-detail-overlay');
  document.getElementById('hist-detail-title').textContent = task.title;

  const cat    = getCat(task.category);
  const bucket = buckets.find(b => b.id === task.status) || { label: task.status };

  const rows = [
    ['Column',    bucket.label],
    !task.isBreak && ['Type',     task.type === 'constant' ? 'Constant' : 'Add-on'],
    !task.isBreak && ['Priority', task.priority || 'medium'],
    task.impact      && ['Impact',     task.impact],
    task.deadline    && ['Deadline',   task.deadline],
    task.timeEstimate && ['Time est.', fmtTime(task.timeEstimate)],
    cat              && ['Category',   cat.label],
    task.description && ['Notes',      task.description],
    task.carriedFrom && ['Carried from', task.carriedFrom],
    ['Date', date],
  ].filter(Boolean);

  document.getElementById('hist-detail-body').innerHTML = rows.map(([label, value]) => `
    <div style="display:flex;gap:12px;padding:7px 0;border-bottom:1px solid var(--border)">
      <div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.3px;color:var(--text-muted);width:84px;flex-shrink:0;padding-top:2px">${escHTML(label)}</div>
      <div style="font-size:12px;color:var(--text);flex:1;word-break:break-word">${escHTML(String(value))}</div>
    </div>
  `).join('');

  const restoreBtn = document.getElementById('hist-detail-restore');
  const canRestore = task.status !== 'done' && !task.archived;
  restoreBtn.style.display = canRestore ? '' : 'none';
  restoreBtn.onclick = canRestore ? async () => {
    const newTask = { ...task, id:uuid(), createdDate:TODAY, carriedFrom:date, order:nextOrder(task.status), pinned:false, archived:false };
    tasks.push(newTask);
    await saveTasks(tasks); render(); renderTimeline();
    el.classList.remove('open');
    showToast(`"${task.title}" restored to today`);
  } : null;

  el.classList.add('open');
}

const histDetailOverlay = document.getElementById('hist-detail-overlay');
document.getElementById('hist-detail-close').addEventListener('click', () => histDetailOverlay.classList.remove('open'));
document.getElementById('hist-detail-done').addEventListener('click',  () => histDetailOverlay.classList.remove('open'));
histDetailOverlay.addEventListener('click', e => { if (e.target === histDetailOverlay) histDetailOverlay.classList.remove('open'); });

// ── Boot ────────────────────────────────────────
async function boot() {
  try { await loadSettings();   } catch(e) { console.error('loadSettings:', e); }
  try { await loadPrefs();      } catch(e) { console.error('loadPrefs:', e); }
  TODAY = getEffectiveDate();
  tlScrolledToNow = false; // reset scroll-to-now on each boot
  // Update date display to the effective board date (may differ from wall-clock date before reset time)
  const [yr, mo, da] = TODAY.split('-').map(Number);
  document.getElementById('date-display').textContent =
    new Date(yr, mo - 1, da).toLocaleDateString('en-US', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
  try { await loadBuckets();    } catch(e) { console.error('loadBuckets:', e); }
  try { await loadCategories(); } catch(e) { console.error('loadCategories:', e); }
  try { await initDay();        } catch(e) { console.error('initDay:', e); }
  try { tasks = await getTasks(); lastSnapshot = JSON.stringify(tasks); } catch(e) { tasks = []; }
  try { recurringTasks = await getRecurring(); } catch(e) { recurringTasks = []; }
  // Restore schedule lock state — use directGet to bypass service-worker cache,
  // which can return false if the worker restarted since the lock was set.
  try {
    const locked = await directGet('tb_sched_locked_' + TODAY, false);
    tlLocked = !!locked;
    setTlLockUI(tlLocked);
  } catch(e) { tlLocked = false; setTlLockUI(false); }
  // Apply persisted timeline visibility + recurring toggle state
  try {
    const sec = document.getElementById('timeline-section');
    const btn = document.getElementById('btn-timeline-toggle');
    if (sec && btn) {
      sec.classList.toggle('collapsed', !tlVisible);
      btn.textContent = tlVisible ? '▲ Hide' : '▼ Show';
    }
    const recBtn = document.getElementById('btn-tl-toggle-recurring');
    if (recBtn) recBtn.style.opacity = tlShowRecurring ? '1' : '0.4';
  } catch(e) {}
  try { renderBoard(); }       catch(e) { console.error('renderBoard:', e); }
  try { render(); }             catch(e) { console.error('render:', e); }
  try { await renderRecurring(); } catch(e) {}
  try { renderTimeline(); }    catch(e) { console.error('renderTimeline:', e); }
}

boot();
