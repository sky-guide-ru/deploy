import { md } from './md.js';

const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const COLORS = ['green', 'gold', 'blue', 'red', 'purple', 'gray'];
const COLOR_NAMES = { green: 'Зелёный', gold: 'Золотой', blue: 'Голубой', red: 'Красный', purple: 'Фиолетовый', gray: 'Серый' };

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  let data = null;
  try { data = await r.json(); } catch {}
  if (r.status === 401 && path !== '/api/login') { location.reload(); throw new Error('Нужно войти'); }
  if (!r.ok) throw Object.assign(new Error(data?.error || `Ошибка ${r.status}`), { status: r.status, data });
  return data;
}

let toastTimer;
function toast(text, action) {
  const t = $('#toast');
  t.textContent = text; t.hidden = false;
  if (action) {
    const b = el('button', '', action.label); b.type = 'button';
    b.addEventListener('click', () => { t.hidden = true; action.run(); });
    t.append(b);
  }
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, action ? 8000 : 2600);
}

// ---------------------------------------------------------------- вход
const ERRORS = {
  denied: 'Этого Discord-аккаунта нет в списке доступа.',
  'discord-off': 'Вход через Discord ещё не настроен.',
  'discord-state': 'Вход через Discord устарел, попробуйте ещё раз.',
  'discord-cancel': 'Вход через Discord отменён.',
  'discord-fail': 'Discord не ответил, попробуйте ещё раз.',
  'discord-taken': 'Этот Discord уже привязан к другому аккаунту.',
  'too-many': 'Слишком много попыток, подождите 15 минут.',
};

async function boot() {
  const params = new URLSearchParams(location.search);
  const err = params.get('error'), linked = params.get('linked');
  if (err || linked) history.replaceState(null, '', '/');
  const st = await api('/api/state');
  $('#boot').hidden = true;
  if (st.user) return startApp(st.user, linked ? 'Discord привязан' : err ? ERRORS[err] : null);

  $('#auth').hidden = false;
  $('#discord-box').hidden = !st.discord || st.needsSetup;
  if (st.site && !st.needsSetup) {
    $('#login-label').textContent = 'Ник Minecraft';
    $('#pass-label').textContent = 'Пароль от sky-guide.ru';
    $('#auth-sub').textContent = 'Вход — как на sky-guide.ru. Только для своих.';
  }
  const msg = $('#auth-msg');
  if (err) msg.textContent = ERRORS[err] || 'Не удалось войти.';

  const token = location.hash.slice(1);
  if (st.reset && location.pathname === '/setup' && token) {
    $('#login-form').hidden = true;
    $('#discord-box').hidden = true;
    $('#setup-form').hidden = false;
    $('#setup-form [name=name]').closest('label').hidden = true;
    $('#setup-form button').textContent = 'Сохранить новый вход';
    $('#auth-sub').textContent = 'Сброс входа владельца: задайте новый логин и пароль.';
  } else if (st.needsSetup) {
    $('#login-form').hidden = true;
    if (location.pathname === '/setup' && token) {
      $('#setup-form').hidden = false;
      $('#auth-sub').textContent = 'Первая настройка: задайте логин и пароль владельца.';
    } else {
      $('#auth-sub').textContent = 'Пространство ещё не настроено. Откройте ссылку первой настройки.';
    }
  }
  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    msg.textContent = '';
    try { await api('/api/login', { method: 'POST', body: { login: f.get('login'), password: f.get('password') } }); location.replace('/'); }
    catch (x) { msg.textContent = x.message; }
  });
  $('#setup-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    msg.textContent = '';
    try { await api('/api/setup', { method: 'POST', body: { token, name: f.get('name'), login: f.get('login'), password: f.get('password') } }); location.replace('/'); }
    catch (x) { msg.textContent = x.message; }
  });
}

// ---------------------------------------------------------------- холст
const S = {
  me: null,
  notes: new Map(), // id → note
  links: [], // [a, b]
  version: -1,
  view: JSON.parse(localStorage.getItem('notes-view') || 'null') || { x: 0, y: 0, k: 1, fresh: true },
  selected: null,
  editing: null,
  selEdge: null,
};
const board = () => $('#board');

function saveView() { localStorage.setItem('notes-view', JSON.stringify({ x: S.view.x, y: S.view.y, k: S.view.k })); }
function applyView() {
  const { x, y, k } = S.view;
  $('#world').style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  board().style.backgroundPosition = `${x}px ${y}px`;
  board().style.backgroundSize = `${24 * k}px ${24 * k}px`;
}
const toWorld = (cx, cy) => { const r = board().getBoundingClientRect(); return { x: (cx - r.left - S.view.x) / S.view.k, y: (cy - r.top - S.view.y) / S.view.k }; };

function zoomAt(cx, cy, factor) {
  const r = board().getBoundingClientRect();
  const k = Math.min(2.5, Math.max(0.2, S.view.k * factor));
  const px = cx - r.left, py = cy - r.top;
  S.view.x = px - (px - S.view.x) * (k / S.view.k);
  S.view.y = py - (py - S.view.y) * (k / S.view.k);
  S.view.k = k;
  applyView(); saveView();
}

function fitAll() {
  const list = [...S.notes.values()];
  const r = board().getBoundingClientRect();
  if (!list.length) { S.view = { x: r.width / 2, y: r.height / 2, k: 1 }; applyView(); saveView(); return; }
  const xs = list.map(n => n.x), ys = list.map(n => n.y);
  const minX = Math.min(...xs) - 160, maxX = Math.max(...xs) + 160, minY = Math.min(...ys) - 80, maxY = Math.max(...ys) + 80;
  const k = Math.min(1, Math.max(0.2, Math.min(r.width / (maxX - minX), r.height / (maxY - minY))));
  S.view = { k, x: r.width / 2 - ((minX + maxX) / 2) * k, y: r.height / 2 - ((minY + maxY) / 2) * k };
  applyView(); saveView();
}

function centerOn(n) {
  const r = board().getBoundingClientRect();
  const panelW = window.innerWidth > 760 && (!$('#view').hidden || !$('#editor').hidden) ? Math.min(440, r.width / 2) : 0;
  S.view.x = (r.width - panelW) / 2 - n.x * S.view.k;
  S.view.y = r.height / 2 - n.y * S.view.k;
  applyView(); saveView();
}

// Заметка не должна прятаться под открытой панелью: если прячется — холст сдвигается
function ensureVisible(n, panel) {
  const r = board().getBoundingClientRect();
  if (window.innerWidth <= 760) {
    const free = panel.getBoundingClientRect().top - r.top, sy = n.y * S.view.k + S.view.y;
    if (sy > free - 40 || sy < 30) { S.view.y = free / 2 - n.y * S.view.k; applyView(); saveView(); }
    return;
  }
  const pw = panel.getBoundingClientRect().width + 28;
  const free = r.width - pw, sx = n.x * S.view.k + S.view.x;
  if (free < 200) return;
  if (sx > free - 90 || sx < 90) { S.view.x = free / 2 - n.x * S.view.k; applyView(); saveView(); }
}

function renderNode(n) {
  let d = document.querySelector(`.node[data-id="${n.id}"]`);
  if (!d) {
    d = el('div', 'node');
    d.dataset.id = n.id;
    d.append(el('span', 't'), el('span', 'has'), el('span', 'h l'), el('span', 'h r'));
    d.querySelectorAll('.h').forEach(h => { h.title = 'Потяните к другой заметке, чтобы связать'; });
    $('#nodes').append(d);
  }
  d.dataset.c = n.color;
  d.style.left = n.x + 'px';
  d.style.top = n.y + 'px';
  d.querySelector('.t').textContent = n.title || 'Без названия';
  d.querySelector('.has').hidden = !n.body.trim();
  d.classList.toggle('sel', S.selected === n.id || S.editing === n.id);
  d.title = n.title;
  return d;
}

// Связь — плавная кривая от боковой точки одной заметки к боковой точке другой: входит в заметку ровно по центру её края.
const SVG_NS = 'http://www.w3.org/2000/svg';
function nodeHalf(id) {
  const d = document.querySelector(`.node[data-id="${id}"]`);
  return d ? d.offsetWidth / 2 : 60;
}
// s1, s2 — в какую сторону кривая выходит из точки: 1 вправо, -1 влево
function curve(x1, y1, s1, x2, y2, s2) {
  const k = Math.min(160, Math.max(36, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 4));
  return `M${x1},${y1} C${x1 + s1 * k},${y1} ${x2 + s2 * k},${y2} ${x2},${y2}`;
}
function edgePath(A, B) {
  const ha = nodeHalf(A.id), hb = nodeHalf(B.id);
  // заметки одна над другой — дуга сбоку, а не петля вокруг заметки
  if (Math.abs(B.x - A.x) < ha + hb) return curve(A.x + ha, A.y, 1, B.x + hb, B.y, 1);
  const s = B.x >= A.x ? 1 : -1;
  return curve(A.x + s * ha, A.y, s, B.x - s * hb, B.y, -s);
}

function renderEdges() {
  const svg = $('#edges');
  svg.textContent = '';
  for (const [a, b] of S.links) {
    const A = S.notes.get(a), B = S.notes.get(b);
    if (!A || !B) continue;
    const on = [a, b].includes(S.selected) || [a, b].includes(S.editing);
    const sel = S.selEdge && S.selEdge[0] === a && S.selEdge[1] === b;
    const hit = document.createElementNS(SVG_NS, 'path');
    const line = document.createElementNS(SVG_NS, 'path');
    const d = edgePath(A, B);
    hit.setAttribute('d', d); line.setAttribute('d', d);
    hit.classList.add('hit');
    hit.dataset.a = a; hit.dataset.b = b;
    if (on) line.classList.add('on');
    if (sel) line.classList.add('sel');
    svg.append(hit, line);
  }
}

function renderAll() {
  const ids = new Set([...S.notes.keys()].map(String));
  document.querySelectorAll('.node').forEach(d => { if (!ids.has(d.dataset.id)) d.remove(); });
  for (const n of S.notes.values()) renderNode(n);
  renderEdges();
  $('#empty').hidden = S.notes.size > 0;
}

function setGraph(g) {
  const editing = S.editing && S.notes.get(S.editing);
  S.notes = new Map(g.notes.map(n => [n.id, n]));
  // Открытую в редакторе заметку не перетираем тем, что пришло с сервера, пока она не сохранена
  if (editing && S.notes.has(editing.id) && pending.has(editing.id)) S.notes.set(editing.id, { ...S.notes.get(editing.id), title: editing.title, body: editing.body, color: editing.color });
  else if (editing && S.notes.has(editing.id)) {
    // Заметку, открытую в редакторе, поменял другой человек, а здесь ничего не набрано — подтягиваем его версию
    const fresh = S.notes.get(editing.id);
    if (fresh.updated > (S.editBase || 0) && fresh.updatedBy !== S.me?.id && (fresh.body !== $('#ed-body').value || fresh.title !== $('#ed-title').value)) {
      const ta = $('#ed-body'), pos = ta.selectionStart;
      ta.value = fresh.body; $('#ed-title').value = fresh.title;
      ta.setSelectionRange(Math.min(pos, ta.value.length), Math.min(pos, ta.value.length));
      $('#ed-preview').innerHTML = md(fresh.body); markMissing($('#ed-preview'));
      toast(`${fresh.updatedByName || 'Кто-то'} изменил(а) эту заметку — показана свежая версия`);
    }
    S.editBase = Math.max(S.editBase || 0, fresh.updated);
  }
  S.links = g.links;
  S.version = g.version;
  if (S.selected && !S.notes.has(S.selected)) closePanels();
  if (S.editing && !S.notes.has(S.editing)) { closePanels(); toast('Заметку удалили'); }
  renderAll();
  if (!$('#view').hidden && S.selected) fillView(S.notes.get(S.selected));
}

async function reload() {
  try { const g = await api('/api/graph'); if (g.version !== S.version) setGraph(g); } catch {}
}

// ---------------------------------------------------------------- сохранение
const pending = new Map(); // id → таймер
function patch(id, fields, delay = 500) {
  clearTimeout(pending.get(id)?.t);
  const prev = pending.get(id)?.fields || {};
  const all = { ...prev, ...fields };
  setStatus('…');
  const t = setTimeout(async () => {
    pending.delete(id);
    // base — какую версию правили: если её успел поменять другой человек, сервер не затрёт его текст
    const body = ('title' in all || 'body' in all) && S.editing === id ? { ...all, base: S.editBase } : all;
    try {
      const saved = await api(`/api/notes/${id}`, { method: 'PATCH', body });
      if (S.editing === id) S.editBase = Math.max(S.editBase || 0, saved.updated);
      S.version = -1; // следующий опрос заберёт свежую версию
      setStatus('Сохранено');
    } catch (e) {
      setStatus('');
      if (e.status === 409 && e.data?.note) {
        const fresh = e.data.note;
        S.notes.set(id, { ...S.notes.get(id), ...fresh });
        if (S.editing === id) {
          $('#ed-title').value = fresh.title; $('#ed-body').value = fresh.body;
          $('#ed-preview').innerHTML = md(fresh.body); markMissing($('#ed-preview'));
          S.editBase = fresh.updated;
        }
        renderAll();
        toast('Заметку только что изменил другой человек — показана его версия, ваш текст в «Истории»');
      } else toast('Не сохранилось: ' + e.message);
    }
  }, delay);
  pending.set(id, { t, fields: all });
}
function flushAll() {
  for (const [id, p] of pending) {
    clearTimeout(p.t);
    pending.delete(id);
    fetch(`/api/notes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p.fields), keepalive: true });
  }
}
function setStatus(s) { $('#ed-status').textContent = s; }

async function createNote(x, y, edit = true) {
  try {
    const n = await api('/api/notes', { method: 'POST', body: { title: 'Новая заметка', x: Math.round(x), y: Math.round(y) } });
    S.notes.set(n.id, n);
    renderAll();
    if (edit) { openEditor(n.id); $('#ed-title').select(); }
    return n;
  } catch (e) { toast(e.message); }
}

async function deleteNote(id) {
  const n = S.notes.get(id);
  if (!n) return;
  // Несохранённое в редакторе сначала отправляем, чтобы «Вернуть» вернуло последнюю версию
  const p = pending.get(id);
  clearTimeout(p?.t); pending.delete(id);
  try {
    if (p) await api(`/api/notes/${id}`, { method: 'PATCH', body: p.fields });
    const r = await api(`/api/notes/${id}`, { method: 'DELETE' });
    S.notes.delete(id);
    S.links = S.links.filter(l => !l.includes(id));
    closePanels();
    renderAll();
    toast(`Заметка «${n.title || 'Без названия'}» удалена`, { label: 'Вернуть', run: async () => {
      try {
        const back = await api('/api/notes/restore', { method: 'POST', body: { note: r.note, links: r.links } });
        S.notes.set(back.id, back); S.links.push(...r.links.filter(l => S.notes.has(l[0]) && S.notes.has(l[1])));
        renderAll(); openView(back.id);
      } catch (e) { toast(e.message); }
    } });
  } catch (e) { toast(e.message); }
}
// Обычное окно подтверждения браузера: удаление — редкое действие, отдельный диалог здесь лишний
const confirmInline = text => window.confirm(text);

async function link(a, b) {
  if (a === b) return;
  const [x, y] = a < b ? [a, b] : [b, a];
  if (S.links.some(l => l[0] === x && l[1] === y)) return;
  S.links.push([x, y]); renderEdges();
  try { await api('/api/links', { method: 'POST', body: { a: x, b: y } }); } catch (e) { toast(e.message); reload(); }
}
async function unlink(a, b) {
  S.links = S.links.filter(l => !(l[0] === a && l[1] === b)); S.selEdge = null; renderEdges();
  try { await api('/api/links', { method: 'DELETE', body: { a, b } }); } catch (e) { toast(e.message); reload(); }
}

// ---------------------------------------------------------------- панели
function fillView(n) {
  $('#view').dataset.c = n.color;
  $('#view-title').textContent = n.title || 'Без названия';
  $('#view-body').innerHTML = n.body.trim() ? md(n.body) : '<p class="empty-body">Описания пока нет. Правый клик по заметке или «Редактировать» — добавить.</p>';
  const when = n.updated ? new Date(n.updated).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';
  const links = S.links.filter(l => l.includes(n.id)).length;
  fillRel(n);
  markMissing($('#view-body'));
  $('#view-meta').textContent = [when && `Изменено ${when}${n.updatedByName ? ' · ' + n.updatedByName : ''}`, `связей: ${links}`].filter(Boolean).join(' · ');
}
// Связанные заметки и те, что ссылаются на эту через [[Название]] — кнопками внизу описания
function fillRel(n) {
  const box = $('#view-rel');
  box.textContent = '';
  const linked = S.links.filter(l => l.includes(n.id)).map(l => S.notes.get(l[0] === n.id ? l[1] : l[0])).filter(Boolean);
  const t = n.title.trim().toLowerCase();
  const mentions = t ? [...S.notes.values()].filter(x => x.id !== n.id && !linked.includes(x) && x.body.toLowerCase().includes(`[[${t}]]`)) : [];
  const add = (label, list) => {
    if (!list.length) return;
    box.append(el('span', 'lbl', label));
    for (const x of list) {
      const b = el('button', '', x.title || 'Без названия'); b.type = 'button'; b.dataset.c = x.color;
      b.addEventListener('click', () => { openView(x.id); centerOn(x); });
      box.append(b);
    }
  };
  add('Связаны', linked);
  add('Упоминают эту заметку', mentions);
}
function markMissing(root) {
  const titles = new Set([...S.notes.values()].map(x => x.title.trim().toLowerCase()));
  root.querySelectorAll('a.wikilink').forEach(a => { a.classList.toggle('missing', !titles.has(a.dataset.note.trim().toLowerCase())); a.title = a.classList.contains('missing') ? 'Такой заметки нет — нажмите, чтобы создать' : ''; });
}

function openView(id) {
  const n = S.notes.get(id);
  if (!n) return;
  if (S.editing) closeEditor();
  S.selected = id;
  fillView(n);
  $('#view').hidden = false;
  renderAll();
  ensureVisible(n, $('#view'));
}
function openEditor(id) {
  const n = S.notes.get(id);
  if (!n) return;
  $('#view').hidden = true;
  S.selected = null;
  S.editing = id;
  const ed = $('#editor');
  ed.dataset.c = n.color;
  ed.dataset.tab = 'code';
  ed.querySelectorAll('.tabs-mobile button').forEach(b => b.classList.toggle('on', b.dataset.tab === 'code'));
  $('#ed-title').value = n.title;
  $('#ed-body').value = n.body;
  $('#ed-preview').innerHTML = md(n.body);
  markMissing($('#ed-preview'));
  S.editBase = n.updated;
  setStatus('');
  $('#ed-colors').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === n.color));
  ed.hidden = false;
  renderAll();
  ensureVisible(n, ed);
  if (window.innerWidth > 760) $('#ed-body').focus();
}
function closeEditor() { S.editing = null; $('#editor').hidden = true; }
function closePanels() {
  $('#view').hidden = true; closeEditor(); S.selected = null; S.selEdge = null; hideMenu(); renderAll();
}

function openWiki(title) {
  const t = title.trim().toLowerCase();
  const n = [...S.notes.values()].find(x => x.title.trim().toLowerCase() === t);
  if (n) { openView(n.id); centerOn(n); return; }
  // Нет такой — создаём рядом с текущей и сразу связываем
  const from = S.notes.get(S.editing || S.selected);
  const x = (from?.x ?? 0) + 220, y = (from?.y ?? 0) + 90 + Math.random() * 40;
  api('/api/notes', { method: 'POST', body: { title: title.trim().slice(0, 200), x: Math.round(x), y: Math.round(y) } }).then(async c => {
    S.notes.set(c.id, c); renderAll();
    if (from) await link(from.id, c.id);
    toast(`Создана заметка «${c.title}»`);
    if (!S.editing) { openView(c.id); centerOn(c); } else markMissing($('#ed-preview'));
  }).catch(e => toast(e.message));
}

// ---------------------------------------------------------------- меню
function showMenu(x, y, items) {
  const m = $('#menu');
  m.textContent = '';
  for (const it of items) {
    const b = el('button', it.danger ? 'danger' : '', it.label);
    b.type = 'button';
    b.addEventListener('click', () => { hideMenu(); it.run(); });
    m.append(b);
  }
  m.hidden = false;
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.min(x, innerWidth - w - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - h - 8) + 'px';
}
function hideMenu() { $('#menu').hidden = true; }

// ---------------------------------------------------------------- мышь и пальцы
function bindBoard() {
  const b = board();
  const pointers = new Map();
  let act = null; // { kind: 'pan'|'drag'|'link'|'pinch', ... }
  let longPress = null;

  const nodeAt = (cx, cy) => document.elementFromPoint(cx, cy)?.closest?.('.node');

  b.addEventListener('pointerdown', e => {
    if (e.button === 2) return;
    hideMenu();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      clearTimeout(longPress);
      if (act?.kind === 'drag') renderNode(S.notes.get(act.id));
      const [p1, p2] = [...pointers.values()];
      act = { kind: 'pinch', d: Math.hypot(p1.x - p2.x, p1.y - p2.y), cx: (p1.x + p2.x) / 2, cy: (p1.y + p2.y) / 2 };
      return;
    }
    const handle = e.target.closest('.h');
    const node = e.target.closest('.node');
    const hit = e.target.closest('path.hit');
    b.setPointerCapture(e.pointerId);
    if (handle && node) {
      const id = Number(node.dataset.id);
      act = { kind: 'link', id };
      b.classList.add('linking');
      const n = S.notes.get(id);
      act.side = handle.classList.contains('l') ? -1 : 1;
      act.x = n.x + act.side * nodeHalf(id); act.y = n.y;
      act.line = document.createElementNS(SVG_NS, 'path');
      act.line.classList.add('draft');
      const w = toWorld(e.clientX, e.clientY);
      act.line.setAttribute('d', curve(act.x, act.y, act.side, w.x, w.y, -act.side));
      $('#edges').append(act.line);
    } else if (node) {
      const id = Number(node.dataset.id);
      const n = S.notes.get(id);
      const w = toWorld(e.clientX, e.clientY);
      act = { kind: 'drag', id, dx: n.x - w.x, dy: n.y - w.y, sx: e.clientX, sy: e.clientY, moved: false };
      if (e.pointerType !== 'mouse') {
        longPress = setTimeout(() => { if (act && act.kind === 'drag' && !act.moved) { act = null; openEditor(id); navigator.vibrate?.(15); } }, 520);
      }
    } else if (hit) {
      const a = Number(hit.dataset.a), c = Number(hit.dataset.b);
      S.selEdge = [a, c]; renderEdges();
      act = null;
      const A = S.notes.get(a), B = S.notes.get(c);
      showMenu(e.clientX, e.clientY, [{ label: `Удалить связь «${A?.title}» — «${B?.title}»`, danger: true, run: () => unlink(a, c) }]);
    } else {
      act = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: S.view.x, vy: S.view.y, moved: false };
      b.classList.add('panning');
    }
  });

  b.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!act) return;
    if (act.kind === 'pinch' && pointers.size >= 2) {
      const [p1, p2] = [...pointers.values()];
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      const cx = (p1.x + p2.x) / 2, cy = (p1.y + p2.y) / 2;
      S.view.x += cx - act.cx; S.view.y += cy - act.cy;
      zoomAt(cx, cy, d / act.d);
      act.d = d; act.cx = cx; act.cy = cy;
    } else if (act.kind === 'pan') {
      if (Math.hypot(e.clientX - act.sx, e.clientY - act.sy) > 3) act.moved = true;
      S.view.x = act.vx + e.clientX - act.sx; S.view.y = act.vy + e.clientY - act.sy;
      applyView();
    } else if (act.kind === 'drag') {
      if (!act.moved && Math.hypot(e.clientX - act.sx, e.clientY - act.sy) < 5) return;
      act.moved = true; clearTimeout(longPress);
      const w = toWorld(e.clientX, e.clientY);
      const n = S.notes.get(act.id);
      n.x = Math.round(w.x + act.dx); n.y = Math.round(w.y + act.dy);
      renderNode(n); renderEdges();
    } else if (act.kind === 'link') {
      const w = toWorld(e.clientX, e.clientY);
      act.line.setAttribute('d', curve(act.x, act.y, act.side, w.x, w.y, -act.side));
      document.querySelectorAll('.node.target').forEach(d => d.classList.remove('target'));
      const t = nodeAt(e.clientX, e.clientY);
      if (t && Number(t.dataset.id) !== act.id) t.classList.add('target');
      if (!b.contains(act.line)) $('#edges').append(act.line);
    }
  });

  const end = e => {
    pointers.delete(e.pointerId);
    clearTimeout(longPress);
    b.classList.remove('panning');
    if (!act) return;
    const a = act;
    if (a.kind === 'pinch') { if (pointers.size === 0) act = null; saveView(); return; }
    act = null;
    if (e.type === 'pointercancel') { if (a.kind === 'link') { a.line.remove(); b.classList.remove('linking'); renderEdges(); } return; }
    if (a.kind === 'pan') {
      saveView();
      if (!a.moved) { closePanels(); }
    } else if (a.kind === 'drag') {
      const n = S.notes.get(a.id);
      if (a.moved) patch(a.id, { x: n.x, y: n.y }, 0);
      else openView(a.id);
    } else if (a.kind === 'link') {
      b.classList.remove('linking');
      document.querySelectorAll('.node.target').forEach(d => d.classList.remove('target'));
      a.line.remove();
      const t = nodeAt(e.clientX, e.clientY);
      if (t && Number(t.dataset.id) !== a.id) link(a.id, Number(t.dataset.id));
      else renderEdges();
    }
  };
  b.addEventListener('pointerup', end);
  b.addEventListener('pointercancel', end);

  b.addEventListener('wheel', e => {
    e.preventDefault();
    const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    zoomAt(e.clientX, e.clientY, f);
  }, { passive: false });

  b.addEventListener('dblclick', e => {
    // Из-за захвата указателя target здесь — сам холст, поэтому смотрим, что под курсором
    if (nodeAt(e.clientX, e.clientY) || document.elementFromPoint(e.clientX, e.clientY)?.closest?.('line.hit')) return;
    const w = toWorld(e.clientX, e.clientY);
    createNote(w.x, w.y);
  });

  b.addEventListener('contextmenu', e => {
    e.preventDefault();
    const node = e.target.closest('.node');
    if (node) { hideMenu(); openEditor(Number(node.dataset.id)); return; }
    const w = toWorld(e.clientX, e.clientY);
    showMenu(e.clientX, e.clientY, [
      { label: 'Новая заметка здесь', run: () => createNote(w.x, w.y) },
      { label: 'Показать все заметки', run: fitAll },
    ]);
  });
}

// ---------------------------------------------------------------- редактор
function bindEditor() {
  const colors = $('#ed-colors');
  for (const c of COLORS) {
    const b = el('button'); b.type = 'button'; b.dataset.c = c; b.title = COLOR_NAMES[c]; b.setAttribute('aria-label', COLOR_NAMES[c]);
    b.addEventListener('click', () => {
      const n = S.notes.get(S.editing); if (!n) return;
      n.color = c; $('#editor').dataset.c = c;
      colors.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.c === c));
      renderNode(n); patch(n.id, { color: c }, 0);
    });
    colors.append(b);
  }
  $('#ed-title').addEventListener('input', e => {
    const n = S.notes.get(S.editing); if (!n) return;
    n.title = e.target.value; renderNode(n); renderEdges(); patch(n.id, { title: n.title });
  });
  let prevTimer;
  $('#ed-body').addEventListener('input', e => {
    const n = S.notes.get(S.editing); if (!n) return;
    n.body = e.target.value; renderNode(n); patch(n.id, { body: n.body }, 700);
    clearTimeout(prevTimer); prevTimer = setTimeout(() => { $('#ed-preview').innerHTML = md(n.body); markMissing($('#ed-preview')); }, 80);
  });
  $('#ed-body').addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
    const wrap = m => {
      e.preventDefault();
      const ta = e.target, a = ta.selectionStart, b = ta.selectionEnd, sel = ta.value.slice(a, b);
      document.execCommand('insertText', false, m + sel + m);
      if (!sel) ta.setSelectionRange(a + m.length, a + m.length);
    };
    if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'и')) wrap('**');
    if ((e.ctrlKey || e.metaKey) && (e.key === 'i' || e.key === 'ш')) wrap('*');
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'ы')) { e.preventDefault(); const n = S.notes.get(S.editing); if (n) patch(n.id, {}, 0); }
  });
  $('#ed-delete').addEventListener('click', () => deleteNote(S.editing));
  $('#ed-history').addEventListener('click', async e => {
    const id = S.editing; if (!id) return;
    const btn = e.currentTarget.getBoundingClientRect();
    try {
      const list = await api(`/api/notes/${id}/history`);
      if (!list.length) { toast('Прежних версий пока нет'); return; }
      showMenu(btn.left, btn.bottom + 6, list.slice(0, 20).map(v => ({
        label: `${new Date(v.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}${v.byName ? ' · ' + v.byName : ''} — ${(v.body.split('\n').find(l => l.trim()) || v.title || 'пусто').replace(/^#+\s*/, '').slice(0, 50)}`,
        run: () => {
          if (S.editing !== id) return;
          const n = S.notes.get(id);
          $('#ed-title').value = n.title = v.title; $('#ed-body').value = n.body = v.body;
          $('#ed-preview').innerHTML = md(v.body); markMissing($('#ed-preview'));
          renderNode(n); renderEdges(); patch(id, { title: v.title, body: v.body }, 0);
          toast('Версия возвращена, текущая сохранена в истории');
        },
      })));
    } catch (x) { toast(x.message); }
  });
  $('#view-edit').addEventListener('click', () => openEditor(S.selected));
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => {
    if (b.closest('#settings')) $('#settings').hidden = true; else closePanels();
  }));
  $('#editor').querySelectorAll('.tabs-mobile button').forEach(b => b.addEventListener('click', () => {
    $('#editor').dataset.tab = b.dataset.tab;
    $('#editor').querySelectorAll('.tabs-mobile button').forEach(x => x.classList.toggle('on', x === b));
    if (b.dataset.tab === 'preview') $('#ed-preview').innerHTML = md($('#ed-body').value);
  }));
  for (const box of ['#view-body', '#ed-preview']) {
    $(box).addEventListener('click', e => {
      const a = e.target.closest('a.wikilink');
      if (a) { e.preventDefault(); openWiki(a.dataset.note); }
    });
  }
}

// ---------------------------------------------------------------- поиск
function bindSearch() {
  const input = $('#search'), list = $('#search-list');
  let found = [], idx = 0;
  const show = () => {
    const q = input.value.trim().toLowerCase();
    list.textContent = '';
    document.querySelectorAll('.node').forEach(d => d.classList.remove('dim'));
    if (!q) { list.hidden = true; return; }
    found = [...S.notes.values()].filter(n => n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q)).slice(0, 8);
    const ids = new Set(found.map(n => String(n.id)));
    document.querySelectorAll('.node').forEach(d => d.classList.toggle('dim', !ids.has(d.dataset.id)));
    idx = 0;
    if (!found.length) { list.append(el('div', 'muted small', ' Ничего не нашлось')); list.firstChild.style.padding = '8px 12px'; }
    found.forEach((n, i) => {
      const b = el('button', i === idx ? 'on' : '', n.title || 'Без названия'); b.type = 'button';
      b.addEventListener('mousedown', ev => { ev.preventDefault(); pick(n); });
      list.append(b);
    });
    list.hidden = false;
  };
  const pick = n => { input.value = ''; show(); input.blur(); openView(n.id); centerOn(n); };
  input.addEventListener('input', show);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && found[idx]) pick(found[idx]);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % Math.max(1, found.length);
      list.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === idx));
    } else if (e.key === 'Escape') { input.value = ''; show(); input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 100));
}

// ---------------------------------------------------------------- настройки
async function openSettings() {
  const m = $('#settings');
  m.hidden = false;
  const msg = $('#settings-msg'); msg.textContent = ''; msg.className = 'msg';
  const st = await api('/api/state');
  S.me = st.user;
  const me = S.me;
  $('#me-line').textContent = `${me.name}${me.role === 'owner' ? ' · владелец' : ''}${st.site ? '' : ` · логин: ${me.login || 'не задан'}`} · Discord: ${me.discord || 'не привязан'}`;
  const pf = $('#pass-form');
  pf.login.value = me.login || '';
  pf.old.hidden = !me.hasPassword;
  pf.hidden = !!st.site;
  $('#site-line').hidden = !st.site;
  $('#site-line').textContent = me.site
    ? `Вход: ник ${me.site} и пароль от sky-guide.ru. Пароль меняется на сайте.`
    : 'Ник с сайта не привязан: войти можно через Discord. Владелец может вписать ник в «Доступ».';
  pf.old.value = '';
  $('#link-discord').hidden = !st.discord;
  $('#link-discord').textContent = me.discord ? 'Привязать другой Discord' : 'Привязать Discord';
  $('#unlink-discord').hidden = !me.discord;
  $('#owner-only').hidden = me.role !== 'owner';
  if (me.role === 'owner') await loadAccess();
}
async function loadAccess() {
  const a = await api('/api/access');
  const ul = $('#users'); ul.textContent = '';
  for (const u of a.users) {
    const li = el('li');
    li.append(el('span', '', `${u.name}${!a.site && u.login ? ' · ' + u.login : ''}${u.discord ? ' · Discord: ' + u.discord : ''}`));
    if (u.site) li.firstChild.textContent += ` · ник на сайте: ${u.site}`;
    if (u.role === 'owner') li.append(el('span', 'badge', 'владелец'));
    if (a.site) {
      // Ник с сайта: тот же аккаунт, вход ником и паролем от sky-guide.ru
      const pb = el('button', 'btn ghost sm', u.site ? 'Сменить ник' : 'Ник с сайта'); pb.type = 'button';
      li.append(pb);
      const f = el('form', 'row-form sub-form'); f.hidden = true;
      f.innerHTML = '<input name="nick" placeholder="ник Minecraft" maxlength="16" required autocomplete="off"><button class="btn sm" type="submit">Сохранить</button>';
      f.nick.value = u.site || '';
      pb.addEventListener('click', () => { f.hidden = !f.hidden; if (!f.hidden) f.nick.focus(); });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        if (await settingsCall(() => api(`/api/access/users/${u.id}/site`, { method: 'POST', body: { nick: f.nick.value } }))) {
          const nick = f.nick.value.trim();
          await loadAccess();
          const m = $('#settings-msg'); m.className = 'msg ok'; m.textContent = `Готово: «${u.name}» входит ником ${nick} и паролем от sky-guide.ru.`;
        }
      });
      li.append(f);
    }
    if (u.role !== 'owner') {
      const b = el('button', 'btn ghost sm danger', 'Убрать'); b.type = 'button';
      b.addEventListener('click', async () => { if (!confirmInline(`Закрыть доступ для «${u.name}»?`)) return; await settingsCall(() => api(`/api/access/users/${u.id}`, { method: 'DELETE' })); loadAccess(); });
      li.insertBefore(b, li.querySelector('.sub-form'));
    }
    ul.append(li);
  }
  const al = $('#allowed'); al.textContent = '';
  for (const n of a.discordAllowed) {
    const li = el('li');
    li.append(el('span', '', `Discord: ${n} — ещё не входил`));
    const b = el('button', 'btn ghost sm danger', 'Убрать'); b.type = 'button';
    b.addEventListener('click', async () => { await settingsCall(() => api('/api/access/discord', { method: 'DELETE', body: { name: n } })); loadAccess(); });
    li.append(b);
    al.append(li);
  }
  $('#site-allow').hidden = !a.site;
  document.querySelectorAll('.local-only').forEach(x => { x.hidden = !!a.site; });
  const sl = $('#site-allowed'); sl.textContent = '';
  for (const n of a.siteAllowed || []) {
    const li = el('li');
    li.append(el('span', '', `Ник с сайта: ${n} — ещё не входил`));
    const b = el('button', 'btn ghost sm danger', 'Убрать'); b.type = 'button';
    b.addEventListener('click', async () => { await settingsCall(() => api('/api/access/site', { method: 'DELETE', body: { nick: n } })); loadAccess(); });
    li.append(b);
    sl.append(li);
  }
  const d = await api('/api/discord-app');
  $('#redirect-uri').textContent = d.redirect;
  const df = $('#discord-form');
  df.clientId.value = d.clientId || '';
  df.secret.placeholder = d.hasSecret ? 'Client Secret сохранён' : 'Client Secret';
  $('#discord-state').textContent = d.clientId && d.hasSecret
    ? (d.fromSite ? 'Вход через Discord включён (приложение задано здесь).' : 'Вход через Discord включён (приложение Sky Guide с сервера).')
    : 'Вход через Discord выключен: нет Client ID или Secret.';
}
async function settingsCall(fn, okText) {
  const msg = $('#settings-msg');
  try { await fn(); msg.className = 'msg ok'; msg.textContent = okText || ''; return true; }
  catch (e) { msg.className = 'msg'; msg.textContent = e.message; return false; }
}
function bindSettings() {
  $('#settings-btn').addEventListener('click', openSettings);
  $('#settings').addEventListener('click', e => { if (e.target.id === 'settings') $('#settings').hidden = true; });
  $('#pass-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    if (await settingsCall(() => api('/api/me/password', { method: 'POST', body: { login: f.login.value, old: f.old.value, password: f.password.value } }), 'Логин и пароль сохранены')) { f.old.value = ''; f.password.value = ''; openSettings().then(() => { $('#settings-msg').className = 'msg ok'; $('#settings-msg').textContent = 'Логин и пароль сохранены'; }); }
  });
  $('#unlink-discord').addEventListener('click', async () => { if (await settingsCall(() => api('/api/me/discord', { method: 'DELETE' }))) openSettings(); });
  $('#logout').addEventListener('click', async () => { flushAll(); await api('/api/logout', { method: 'POST', body: {} }); location.replace('/'); });
  $('#allow-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    if (await settingsCall(() => api('/api/access/discord', { method: 'POST', body: { name: f.name.value } }), 'Добавлено. Пусть войдёт через «Войти через Discord».')) { f.reset(); loadAccess(); }
  });
  $('#site-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    if (await settingsCall(() => api('/api/access/site', { method: 'POST', body: { nick: f.nick.value } }), 'Добавлено. Пусть войдёт ником и паролем от sky-guide.ru.')) { f.reset(); loadAccess(); }
  });
  $('#user-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    if (await settingsCall(() => api('/api/access/users', { method: 'POST', body: { name: f.name.value, login: f.login.value, password: f.password.value } }), 'Аккаунт создан. Передайте логин и пароль лично.')) { f.reset(); loadAccess(); }
  });
  $('#discord-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    if (await settingsCall(() => api('/api/discord-app', { method: 'POST', body: { clientId: f.clientId.value, secret: f.secret.value } }), 'Сохранено')) { f.secret.value = ''; loadAccess(); }
  });
}

// ---------------------------------------------------------------- запуск
async function startApp(user, note) {
  S.me = user;
  $('#app').hidden = false;
  bindBoard(); bindEditor(); bindSearch(); bindSettings();
  $('#add-btn').addEventListener('click', () => {
    const r = board().getBoundingClientRect();
    const w = toWorld(r.left + r.width / 2 + (Math.random() - .5) * 120, r.top + r.height / 2 + (Math.random() - .5) * 80);
    createNote(w.x, w.y);
  });
  $('#fit-btn').addEventListener('click', fitAll);
  document.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
    if (e.key === 'Escape') { if (!$('#settings').hidden) $('#settings').hidden = true; else closePanels(); }
    else if (!typing && (e.key === 'n' || e.key === 'т') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $('#add-btn').click(); }
    else if (!typing && e.key === 'f' && !e.ctrlKey && !e.metaKey) fitAll();
  });
  window.addEventListener('beforeunload', flushAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); else reload(); });
  const g = await api('/api/graph');
  setGraph(g);
  if (S.view.fresh) fitAll(); else applyView();
  setInterval(() => { if (!document.hidden) reload(); }, 8000);
  if (note) toast(note);
}

boot().catch(e => { $('#boot').hidden = true; document.body.append(el('p', 'msg', 'Не удалось открыть: ' + e.message)); });
