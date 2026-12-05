// Заметки (notes.ДОМЕН): холст с заметками-узлами и связями между ними.
// Отдельный маленький сервер без зависимостей: Node + встроенный SQLite, база — один файл в DATA_DIR.
// Вход — ник и пароль от сайта Sky Guide (его аккаунты читаются только для чтения) или Discord. Заходят только те, кого владелец добавил на странице «Доступ»:
// чужой Discord-аккаунт получает отказ, регистрации нет.
// Первая настройка: при пустой базе сервер пишет в журнал (docker compose logs notes) одноразовую ссылку
// https://ДОМЕН/setup#КОД — по ней владелец сам задаёт логин и пароль.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, 'public');

export function createApp(opts = {}) {
  const env = opts.env || process.env;
  const dataDir = opts.dataDir || env.DATA_DIR || path.join(here, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(opts.dbFile || path.join(dataDir, 'notes.db'));
  const log = opts.log || ((...a) => console.log('[notes]', ...a));
  const fetchFn = opts.fetch || globalThis.fetch;

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      login TEXT UNIQUE COLLATE NOCASE,
      pass TEXT,
      discord_id TEXT UNIQUE,
      discord_name TEXT,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS allow_discord (name TEXT PRIMARY KEY COLLATE NOCASE, added INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS allow_site (nick TEXT PRIMARY KEY COLLATE NOCASE, added INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      x REAL NOT NULL DEFAULT 0,
      y REAL NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT 'green',
      updated INTEGER NOT NULL,
      updated_by INTEGER
    );
    CREATE TABLE IF NOT EXISTS links (
      a INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      b INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      PRIMARY KEY (a, b)
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS versions (
      id INTEGER PRIMARY KEY,
      note_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      at INTEGER NOT NULL,
      by INTEGER
    );
    CREATE INDEX IF NOT EXISTS versions_note ON versions (note_id, at);
  `);

  // Ник аккаунта на сайте Sky Guide (вход по его паролю). Отдельно от своего логина «Заметок»
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'site_nick')) db.exec('ALTER TABLE users ADD COLUMN site_nick TEXT COLLATE NOCASE');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_site_nick ON users (site_nick)');

  const getSetting = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null;
  const setSetting = (k, v) => v == null
    ? db.prepare('DELETE FROM settings WHERE key = ?').run(k)
    : db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  const bump = () => setSetting('version', Number(getSetting('version') || 0) + 1);
  const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

  // Одноразовый код первой настройки: только пока в базе нет ни одного пользователя
  // Сброс входа владельца (забыл пароль): node server.js reset-owner → одноразовая ссылка на час
  function resetToken() {
    const v = getSetting('reset_token');
    if (!v) return null;
    const [t, until] = v.split(':');
    if (Date.now() > Number(until)) { setSetting('reset_token', null); return null; }
    return t;
  }
  function newResetToken() {
    const t = crypto.randomBytes(18).toString('base64url');
    setSetting('reset_token', `${t}:${Date.now() + 3600e3}`);
    return t;
  }
  function setupToken() {
    if (userCount() > 0) { setSetting('setup_token', null); return null; }
    let t = getSetting('setup_token');
    if (!t) { t = crypto.randomBytes(18).toString('base64url'); setSetting('setup_token', t); }
    return t;
  }
  const startToken = setupToken();
  if (startToken) {
    const host = env.NOTES_DOMAIN ? `https://${String(env.NOTES_DOMAIN).split(/[\s,]+/)[0]}` : 'http://localhost:' + (env.PORT || 3100);
    log(`первая настройка: откройте ${host}/setup#${startToken} и задайте логин и пароль владельца`);
  }

  // --- пароли ---
  const hashPass = p => {
    const salt = crypto.randomBytes(16);
    const h = crypto.scryptSync(p, salt, 64, { N: 16384, r: 8, p: 1 });
    return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
  };
  const checkPass = (p, stored) => {
    if (!stored) return false;
    const [, salt, h] = stored.split('$');
    const want = Buffer.from(h, 'base64');
    const got = crypto.scryptSync(p, Buffer.from(salt, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(want, got);
  };
  const DUMMY_SITE = `scrypt$16384$8$1$${crypto.randomBytes(16).toString('base64')}$${crypto.randomBytes(32).toString('base64')}`;
  const DUMMY = hashPass(crypto.randomBytes(8).toString('hex'));

  // --- аккаунты сайта: вход по нику и паролю от sky-guide.ru ---
  // Папка данных сайта подключена только для чтения (NOTES_SITE_DIR, в docker compose — /site).
  // Отсюда читаются users.json (ник + хеш пароля scrypt) и связки Discord → ник, сам сайт «Заметки» ничего там не меняют.
  // Пускает по-прежнему только список «Доступ»: аккаунт сайта без места в списке получает отказ.
  // Если файла аккаунтов нет (локальный запуск, сбой), работают свои пароли «Заметок» — запасной вход владельца.
  const siteDir = opts.siteDir ?? env.NOTES_SITE_DIR ?? null;
  const readSite = f => { try { return JSON.parse(fs.readFileSync(path.join(siteDir, f), 'utf8')); } catch { return null; } };
  const siteUsers = () => { const d = siteDir ? readSite('users.json') : null; return Array.isArray(d?.users) ? d.users : null; };
  const siteOn = () => !!siteUsers();
  const checkSitePass = (p, stored) => {
    const [alg, N, r, pp, salt, key] = String(stored || '').split('$');
    if (alg !== 'scrypt' || !key) return false;
    const want = Buffer.from(key, 'base64');
    try {
      const got = crypto.scryptSync(String(p).normalize('NFC'), Buffer.from(salt, 'base64'), want.length, { N: +N, r: +r, p: +pp, maxmem: 256 * 1024 * 1024 });
      return crypto.timingSafeEqual(want, got);
    } catch { return false; }
  };
  // Discord ID человека с этим ником на сайте: привязка на /discord или вход через Discord на сайте
  function siteDiscordIds(nick) {
    const n = nick.toLowerCase(), ids = new Set();
    for (const [id, l] of Object.entries(readSite('discord-links.json') || {})) if (String(l?.name || '').toLowerCase() === n) ids.add(String(id));
    for (const [id, a] of Object.entries(readSite('public-accounts.json')?.accounts || {})) if (String(a?.name || '').toLowerCase() === n) ids.add(String(id));
    return [...ids];
  }
  const NICK = /^[A-Za-z0-9_]{1,16}$/;
  // Ник на сайте для Discord ID: привязка на /discord или вход через Discord на сайте
  const siteNickForDiscord = id => {
    const n = readSite('discord-links.json')?.[id]?.name || readSite('public-accounts.json')?.accounts?.[id]?.name || '';
    return NICK.test(n) ? n : null;
  };
  // Аккаунт «Заметок» для ника с сайта: по нику; иначе по привязке Discord (ник запоминается);
  // иначе ник из списка «Пустить по нику с сайта» — тогда аккаунт создаётся
  function notesUserForNick(nick) {
    let u = db.prepare('SELECT * FROM users WHERE site_nick = ?').get(nick);
    if (u) return u;
    for (const id of siteDiscordIds(nick)) {
      u = db.prepare('SELECT * FROM users WHERE discord_id = ?').get(id);
      if (u && !u.site_nick) { db.prepare('UPDATE users SET site_nick = ? WHERE id = ?').run(nick, u.id); return { ...u, site_nick: nick }; }
    }
    // Привязки Discord на сайте нет: тот же ник у ровно одного человека из списка (логин, ник Discord или имя).
    // Аккаунты сайта с паролем заводит только владелец, так что совпадение ника — это тот же человек
    const same = db.prepare('SELECT * FROM users WHERE site_nick IS NULL AND (login = ? COLLATE NOCASE OR discord_name = ? COLLATE NOCASE OR name = ? COLLATE NOCASE)').all(nick, nick, nick);
    if (same.length === 1) { db.prepare('UPDATE users SET site_nick = ? WHERE id = ?').run(nick, same[0].id); return { ...same[0], site_nick: nick }; }
    // Ещё не входил через Discord, но он в списке «Пустить по Discord»: ник Discord совпадает с ником сайта
    // или Discord этого человека привязан к его нику на сайте
    const discordNames = Object.values(readSite('public-accounts.json')?.accounts || {})
      .filter(a => String(a?.name || '').toLowerCase() === nick.toLowerCase()).map(a => String(a.username || '').toLowerCase());
    if (db.prepare('SELECT 1 FROM allow_discord WHERE name = ?').get(nick) || discordNames.some(n => db.prepare('SELECT 1 FROM allow_discord WHERE name = ?').get(n))) db.prepare('INSERT OR IGNORE INTO allow_site (nick, added) VALUES (?, ?)').run(nick, Date.now());
    if (db.prepare('SELECT 1 FROM allow_site WHERE nick = ?').get(nick)) {
      const r = db.prepare('INSERT INTO users (site_nick, name, role, created) VALUES (?, ?, ?, ?)').run(nick, nick, 'member', Date.now());
      db.prepare('DELETE FROM allow_site WHERE nick = ?').run(nick);
      db.prepare('DELETE FROM allow_discord WHERE name = ?').run(nick);
      log('новый участник вошёл с аккаунтом сайта');
      return db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
    }
    return null;
  }

  // --- сессии: в cookie случайный токен, в базе только его хэш ---
  const sha = s => crypto.createHash('sha256').update(s).digest('hex');
  const SESSION_DAYS = 30;
  function newSession(userId) {
    const t = crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)').run(sha(t), userId, Date.now() + SESSION_DAYS * 864e5);
    db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    return t;
  }
  const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
  function currentUser(req) {
    const t = cookies(req).nsid;
    if (!t) return null;
    const row = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?').get(sha(t), Date.now());
    return row || null;
  }
  const secure = req => (req.headers['x-forwarded-proto'] || '').includes('https') || env.NOTES_SECURE_COOKIE === '1';
  const sessionCookie = (req, t, maxAge = SESSION_DAYS * 86400) =>
    `nsid=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(req) ? '; Secure' : ''}`;

  // --- защита от подбора: после 8 неудачных попыток за 15 минут вход с этого адреса или для этого логина закрыт.
  // Адреса хранятся только в памяти и только как хэш, в журнал не пишутся
  const fails = new Map();
  const WINDOW = 15 * 60e3, MAX_FAILS = 8;
  const clientKey = req => sha(String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim());
  const blocked = key => { const f = fails.get(key); return !!f && f.n >= MAX_FAILS && Date.now() - f.at < WINDOW; };
  const fail = key => {
    if (fails.size > 5000) for (const [k, v] of fails) if (Date.now() - v.at > WINDOW) fails.delete(k);
    const f = fails.get(key); const now = Date.now(); fails.set(key, f && now - f.at < WINDOW ? { n: f.n + 1, at: f.at } : { n: 1, at: now });
  };

  // --- Discord ---
  const discordConf = () => ({
    id: getSetting('discord_client_id') || env.NOTES_DISCORD_CLIENT_ID || env.DISCORD_CLIENT_ID || '',
    secret: getSetting('discord_client_secret') || env.NOTES_DISCORD_CLIENT_SECRET || env.DISCORD_CLIENT_SECRET || '',
  });
  const origin = req => `${secure(req) ? 'https' : 'http'}://${req.headers.host}`;
  const redirectUri = req => `${origin(req)}/auth/discord/callback`;
  const oauthStates = new Map(); // state → { at, link: userId | null }

  // --- заметки ---
  const COLORS = ['green', 'gold', 'blue', 'red', 'purple', 'gray'];
  const cleanNote = n => ({ id: n.id, title: n.title, body: n.body, x: n.x, y: n.y, color: n.color, updated: n.updated, updatedBy: n.updated_by });
  function graph() {
    const names = Object.fromEntries(db.prepare('SELECT id, name FROM users').all().map(u => [u.id, u.name]));
    return {
      version: Number(getSetting('version') || 0),
      notes: db.prepare('SELECT * FROM notes ORDER BY id').all().map(n => ({ ...cleanNote(n), updatedByName: names[n.updated_by] || null })),
      links: db.prepare('SELECT a, b FROM links').all().map(l => [l.a, l.b]),
    };
  }
  const num = (v, d) => (Number.isFinite(Number(v)) ? Math.max(-1e6, Math.min(1e6, Number(v))) : d);
  const str = (v, max) => String(v ?? '').slice(0, max);

  // --- ответы ---
  const SEC = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  };
  const send = (res, code, body, headers = {}) => {
    const buf = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(code, { ...SEC, 'Cache-Control': 'no-store', ...(typeof body === 'object' && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers });
    res.end(buf);
  };
  const redirect = (res, to, headers = {}) => { res.writeHead(302, { ...SEC, Location: to, 'Cache-Control': 'no-store', ...headers }); res.end(); };
  const readJson = req => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1e6) { reject(Object.assign(new Error('too big'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('bad json'), { code: 400 })); } });
    req.on('error', reject);
  });

  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
  function serveStatic(res, file) {
    const p = path.join(PUBLIC, file);
    if (!p.startsWith(PUBLIC + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return false;
    send(res, 200, fs.readFileSync(p), { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    return true;
  }

  const publicUser = u => ({ id: u.id, name: u.name, login: u.login, site: u.site_nick || null, hasPassword: !!u.pass, discord: u.discord_name, role: u.role });

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const method = req.method;

    if (p === '/healthz') return send(res, 200, { ok: true });

    // Изменения — только JSON с этого же сайта: форму или запрос с чужой страницы сервер не примет
    if (method !== 'GET' && method !== 'HEAD' && p.startsWith('/api/')) {
      const o = req.headers.origin;
      if (o && o !== origin(req)) return send(res, 403, { error: 'Чужой источник запроса' });
      const hasBody = method !== 'DELETE' || Number(req.headers['content-length'] || 0) > 0 || !!req.headers['transfer-encoding'];
      if (hasBody && !String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'Нужен JSON' });
    }

    // --- вход и настройка ---
    if (p === '/api/state' && method === 'GET') {
      const u = currentUser(req);
      return send(res, 200, { user: u ? publicUser(u) : null, needsSetup: userCount() === 0, site: siteOn(), reset: userCount() > 0 && !!resetToken(), discord: !!discordConf().id && !!discordConf().secret });
    }
    if (p === '/api/setup' && method === 'POST') {
      const b = await readJson(req);
      const reset = userCount() > 0 ? resetToken() : null;
      const t = reset || setupToken();
      if (!t) return send(res, 409, { error: 'Владелец уже создан' });
      const key = clientKey(req);
      if (blocked(key)) return send(res, 429, { error: 'Слишком много попыток, подождите 15 минут' });
      const given = Buffer.from(str(b.token, 100)), want = Buffer.from(t);
      if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) { fail(key); return send(res, 403, { error: 'Ссылка устарела или неверна' }); }
      const login = str(b.login, 40).trim(), pass = str(b.password, 200);
      if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(login)) return send(res, 400, { error: 'Логин: 3–40 букв, цифр или _ . -' });
      if (pass.length < 10) return send(res, 400, { error: 'Пароль — не короче 10 знаков' });
      if (reset) {
        const owner = db.prepare("SELECT * FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
        if (db.prepare('SELECT 1 FROM users WHERE login = ? AND id != ?').get(login, owner.id)) return send(res, 409, { error: 'Такой логин уже занят' });
        db.prepare('UPDATE users SET login = ?, pass = ? WHERE id = ?').run(login, hashPass(pass), owner.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(owner.id);
        setSetting('reset_token', null);
        log('вход владельца сброшен');
        return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, newSession(owner.id)) });
      }
      const r = db.prepare('INSERT INTO users (login, pass, name, role, created) VALUES (?, ?, ?, ?, ?)').run(login, hashPass(pass), str(b.name, 40).trim() || login, 'owner', Date.now());
      setSetting('setup_token', null);
      log('владелец создан');
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, newSession(Number(r.lastInsertRowid))) });
    }
    if (p === '/api/login' && method === 'POST') {
      const b = await readJson(req);
      const login = str(b.login, 40).trim(), pass = str(b.password, 200);
      const key = clientKey(req), lkey = 'login:' + login.toLowerCase();
      if (blocked(key) || blocked(lkey)) return send(res, 429, { error: 'Слишком много попыток, подождите 15 минут' });
      let u;
      const site = siteUsers();
      if (site) {
        const nick = login.replace(/^@+/, '');
        const su = NICK.test(nick) ? site.find(x => String(x.name).toLowerCase() === nick.toLowerCase()) : null;
        if (!checkSitePass(pass, su?.hash || DUMMY_SITE) || !su?.hash) { fail(key); fail(lkey); return send(res, 401, { error: 'Неверный ник или пароль от sky-guide.ru' }); }
        if (su.mustChange) return send(res, 403, { error: 'Пароль временный: сначала войдите на sky-guide.ru и задайте свой' });
        u = notesUserForNick(su.name);
        // Владелец сайта — владелец «Заметок», без настроек
        if (!u && su.role === 'admin') {
          const o = db.prepare("SELECT * FROM users WHERE role = 'owner' AND site_nick IS NULL ORDER BY id LIMIT 1").get();
          if (o) { db.prepare('UPDATE users SET site_nick = ? WHERE id = ?').run(su.name, o.id); u = { ...o, site_nick: su.name }; }
        }
        if (!u) { fail(key); return send(res, 403, { error: 'Этого аккаунта нет в списке доступа «Заметок»' }); }
      } else {
        u = login ? db.prepare('SELECT * FROM users WHERE login = ?').get(login) : null;
        const ok = checkPass(pass, u?.pass || DUMMY) && !!u?.pass;
        if (!ok) { fail(key); fail(lkey); return send(res, 401, { error: 'Неверный логин или пароль' }); }
      }
      return send(res, 200, { ok: true, user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, newSession(u.id)) });
    }
    if (p === '/api/logout' && method === 'POST') {
      const t = cookies(req).nsid;
      if (t) db.prepare('DELETE FROM sessions WHERE token = ?').run(sha(t));
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
    }

    // --- Discord ---
    if (p === '/auth/discord' && method === 'GET') {
      const conf = discordConf();
      if (!conf.id || !conf.secret) return redirect(res, '/?error=discord-off');
      const me = currentUser(req);
      const state = crypto.randomBytes(16).toString('base64url');
      for (const [k, v] of oauthStates) if (Date.now() - v.at > 10 * 60e3) oauthStates.delete(k);
      oauthStates.set(state, { at: Date.now(), link: url.searchParams.get('link') === '1' && me ? me.id : null });
      const q = new URLSearchParams({ client_id: conf.id, response_type: 'code', scope: 'identify', redirect_uri: redirectUri(req), state, prompt: 'none' });
      return redirect(res, 'https://discord.com/oauth2/authorize?' + q, { 'Set-Cookie': `nstate=${state}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${secure(req) ? '; Secure' : ''}` });
    }
    if (p === '/auth/discord/callback' && method === 'GET') {
      const state = url.searchParams.get('state') || '';
      const st = oauthStates.get(state);
      oauthStates.delete(state);
      const clear = `nstate=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0${secure(req) ? '; Secure' : ''}`;
      if (!st || cookies(req).nstate !== state || Date.now() - st.at > 10 * 60e3) return redirect(res, '/?error=discord-state', { 'Set-Cookie': clear });
      const code = url.searchParams.get('code');
      if (!code) return redirect(res, '/?error=discord-cancel', { 'Set-Cookie': clear });
      const key = clientKey(req);
      if (blocked(key)) return redirect(res, '/?error=too-many', { 'Set-Cookie': clear });
      let du;
      try {
        const conf = discordConf();
        const tr = await fetchFn('https://discord.com/api/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: conf.id, client_secret: conf.secret, grant_type: 'authorization_code', code, redirect_uri: redirectUri(req) }),
        });
        if (!tr.ok) throw new Error('token ' + tr.status);
        const tok = await tr.json();
        const ur = await fetchFn('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tok.access_token}` } });
        if (!ur.ok) throw new Error('me ' + ur.status);
        du = await ur.json();
      } catch (e) {
        log('Discord не ответил:', e.message);
        return redirect(res, '/?error=discord-fail', { 'Set-Cookie': clear });
      }
      const did = String(du.id), dname = String(du.username || '');
      const holder = db.prepare('SELECT * FROM users WHERE discord_id = ?').get(did);
      if (st.link) {
        if (holder && holder.id !== st.link) return redirect(res, '/?error=discord-taken', { 'Set-Cookie': clear });
        db.prepare('UPDATE users SET discord_id = ?, discord_name = ? WHERE id = ?').run(did, dname, st.link);
        return redirect(res, '/?linked=1', { 'Set-Cookie': clear });
      }
      let u = holder;
      // Тот же человек уже входил ником с сайта (или его ник в списке «Пустить по нику с сайта»):
      // Discord привязывается к этому же аккаунту по связке Discord → ник на sky-guide.ru
      if (!u && siteOn()) {
        const nick = siteNickForDiscord(did);
        const bySite = nick ? db.prepare('SELECT * FROM users WHERE site_nick = ? AND discord_id IS NULL').get(nick) : null;
        if (bySite) {
          db.prepare('UPDATE users SET discord_id = ?, discord_name = ? WHERE id = ?').run(did, dname, bySite.id);
          db.prepare('DELETE FROM allow_discord WHERE name = ?').run(dname);
          u = { ...bySite, discord_id: did, discord_name: dname };
        } else if (nick && db.prepare('SELECT 1 FROM allow_site WHERE nick = ?').get(nick)) {
          const r = db.prepare('INSERT INTO users (discord_id, discord_name, site_nick, name, role, created) VALUES (?, ?, ?, ?, ?, ?)').run(did, dname, nick, nick, 'member', Date.now());
          db.prepare('DELETE FROM allow_site WHERE nick = ?').run(nick);
          db.prepare('DELETE FROM allow_discord WHERE name = ?').run(dname);
          u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
        }
      }
      if (u) {
        if (u.discord_name !== dname) db.prepare('UPDATE users SET discord_name = ? WHERE id = ?').run(dname, u.id);
      } else if (dname && db.prepare('SELECT 1 FROM allow_discord WHERE name = ?').get(dname)) {
        // Ник из списка «Доступ»: при первом входе аккаунт привязывается к его Discord ID, ник из списка убирается
        const r = db.prepare('INSERT INTO users (discord_id, discord_name, name, role, created) VALUES (?, ?, ?, ?, ?)').run(did, dname, str(du.global_name || dname, 40), 'member', Date.now());
        db.prepare('DELETE FROM allow_discord WHERE name = ?').run(dname);
        u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
        log('новый участник вошёл через Discord');
      } else {
        fail(key);
        return redirect(res, '/?error=denied', { 'Set-Cookie': clear });
      }
      return redirect(res, '/', { 'Set-Cookie': [clear, sessionCookie(req, newSession(u.id))] });
    }

    // --- дальше всё только после входа ---
    if (p.startsWith('/api/')) {
      const me = currentUser(req);
      if (!me) return send(res, 401, { error: 'Нужно войти' });
      const owner = me.role === 'owner';

      if (p === '/api/graph' && method === 'GET') return send(res, 200, graph());

      if (p === '/api/notes' && method === 'POST') {
        const b = await readJson(req);
        if (db.prepare('SELECT COUNT(*) AS n FROM notes').get().n >= 5000) return send(res, 400, { error: 'Слишком много заметок' });
        const r = db.prepare('INSERT INTO notes (title, body, x, y, color, updated, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(str(b.title, 200) || 'Новая заметка', str(b.body, 200000), num(b.x, 0), num(b.y, 0), COLORS.includes(b.color) ? b.color : 'green', Date.now(), me.id);
        bump();
        return send(res, 200, cleanNote(db.prepare('SELECT * FROM notes WHERE id = ?').get(Number(r.lastInsertRowid))));
      }
      if (p === '/api/notes/restore' && method === 'POST') {
        const b = await readJson(req);
        const n = b.note || {};
        const id = Number(n.id);
        if (!Number.isInteger(id) || id <= 0) return send(res, 400, { error: 'Неверная заметка' });
        if (db.prepare('SELECT 1 FROM notes WHERE id = ?').get(id)) return send(res, 409, { error: 'Заметка уже есть' });
        db.prepare('INSERT INTO notes (id, title, body, x, y, color, updated, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, str(n.title, 200), str(n.body, 200000), num(n.x, 0), num(n.y, 0), COLORS.includes(n.color) ? n.color : 'green', Date.now(), me.id);
        for (const l of Array.isArray(b.links) ? b.links.slice(0, 500) : []) {
          const [a, c] = [Number(l?.[0]), Number(l?.[1])].sort((x, y) => x - y);
          if (a !== c && db.prepare('SELECT COUNT(*) AS k FROM notes WHERE id IN (?, ?)').get(a, c).k === 2) db.prepare('INSERT OR IGNORE INTO links (a, b) VALUES (?, ?)').run(a, c);
        }
        bump();
        return send(res, 200, cleanNote(db.prepare('SELECT * FROM notes WHERE id = ?').get(id)));
      }
      if (p === '/api/export' && method === 'GET') {
        const g = graph();
        const day = new Date().toISOString().slice(0, 10);
        return send(res, 200, JSON.stringify({ exported: new Date().toISOString(), notes: g.notes.map(({ updatedByName, updatedBy, ...n }) => n), links: g.links }, null, 2),
          { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="notes-${day}.json"` });
      }
      let m;
      if ((m = /^\/api\/notes\/(\d+)\/history$/.exec(p)) && method === 'GET') {
        const names = Object.fromEntries(db.prepare('SELECT id, name FROM users').all().map(u => [u.id, u.name]));
        return send(res, 200, db.prepare('SELECT id, title, body, at, by FROM versions WHERE note_id = ? ORDER BY at DESC LIMIT 50').all(Number(m[1]))
          .map(v => ({ id: v.id, title: v.title, body: v.body, at: v.at, byName: names[v.by] || null })));
      }
      if ((m = /^\/api\/notes\/(\d+)$/.exec(p))) {
        const id = Number(m[1]);
        const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
        if (!n) return send(res, 404, { error: 'Заметка не найдена' });
        if (method === 'PATCH') {
          const b = await readJson(req);
          const next = {
            title: 'title' in b ? str(b.title, 200) : n.title,
            body: 'body' in b ? str(b.body, 200000) : n.body,
            x: 'x' in b ? num(b.x, n.x) : n.x,
            y: 'y' in b ? num(b.y, n.y) : n.y,
            color: COLORS.includes(b.color) ? b.color : n.color,
          };
          const text = next.title !== n.title || next.body !== n.body;
          // Заметку успел изменить другой человек, а этот правил старую версию: его текст не затираем,
          // присланный кладём в историю и отдаём свежую версию (409)
          if (text && b.base != null && n.updated > Number(b.base) && n.updated_by !== me.id) {
            db.prepare('INSERT INTO versions (note_id, title, body, at, by) VALUES (?, ?, ?, ?, ?)').run(id, next.title, next.body, Date.now(), me.id);
            return send(res, 409, { error: 'Заметку только что изменил другой человек', note: cleanNote(n) });
          }
          // История: прежний текст сохраняется, если прошло 5 минут с прошлой копии или правит другой человек
          if (text) {
            const last = db.prepare('SELECT at, by FROM versions WHERE note_id = ? ORDER BY at DESC LIMIT 1').get(id);
            if (!last || Date.now() - last.at > 5 * 60e3 || n.updated_by !== me.id) {
              db.prepare('INSERT INTO versions (note_id, title, body, at, by) VALUES (?, ?, ?, ?, ?)').run(id, n.title, n.body, n.updated, n.updated_by);
              db.prepare('DELETE FROM versions WHERE note_id = ? AND id NOT IN (SELECT id FROM versions WHERE note_id = ? ORDER BY at DESC LIMIT 50)').run(id, id);
            }
          }
          const content = text || next.color !== n.color;
          db.prepare('UPDATE notes SET title = ?, body = ?, x = ?, y = ?, color = ?, updated = ?, updated_by = ? WHERE id = ?')
            .run(next.title, next.body, next.x, next.y, next.color, content ? Date.now() : n.updated, content ? me.id : n.updated_by, id);
          bump();
          return send(res, 200, cleanNote(db.prepare('SELECT * FROM notes WHERE id = ?').get(id)));
        }
        if (method === 'DELETE') {
          // В ответе — заметка и её связи: по кнопке «Вернуть» сайт присылает их обратно (/api/notes/restore)
          const links = db.prepare('SELECT a, b FROM links WHERE a = ? OR b = ?').all(id, id).map(l => [l.a, l.b]);
          db.prepare('DELETE FROM notes WHERE id = ?').run(id);
          bump();
          return send(res, 200, { ok: true, note: cleanNote(n), links });
        }
      }
      if (p === '/api/links' && (method === 'POST' || method === 'DELETE')) {
        const b = await readJson(req);
        let a = Number(b.a), c = Number(b.b);
        if (!Number.isInteger(a) || !Number.isInteger(c) || a === c) return send(res, 400, { error: 'Неверная связь' });
        if (a > c) [a, c] = [c, a];
        if (method === 'POST') {
          if (!db.prepare('SELECT 1 FROM notes WHERE id = ?').get(a) || !db.prepare('SELECT 1 FROM notes WHERE id = ?').get(c)) return send(res, 404, { error: 'Заметка не найдена' });
          db.prepare('INSERT OR IGNORE INTO links (a, b) VALUES (?, ?)').run(a, c);
        } else db.prepare('DELETE FROM links WHERE a = ? AND b = ?').run(a, c);
        bump();
        return send(res, 200, { ok: true });
      }

      // --- свой аккаунт ---
      if (p === '/api/me/password' && method === 'POST') {
        if (siteOn()) return send(res, 400, { error: 'Пароль меняется на sky-guide.ru' });
        const b = await readJson(req);
        if (me.pass && !checkPass(str(b.old, 200), me.pass)) return send(res, 403, { error: 'Старый пароль не подходит' });
        const login = str(b.login ?? me.login ?? '', 40).trim();
        if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(login)) return send(res, 400, { error: 'Логин: 3–40 букв, цифр или _ . -' });
        if (str(b.password, 200).length < 10) return send(res, 400, { error: 'Пароль — не короче 10 знаков' });
        const other = db.prepare('SELECT id FROM users WHERE login = ? AND id != ?').get(login, me.id);
        if (other) return send(res, 409, { error: 'Такой логин уже занят' });
        db.prepare('UPDATE users SET login = ?, pass = ? WHERE id = ?').run(login, hashPass(str(b.password, 200)), me.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(me.id, sha(cookies(req).nsid || ''));
        return send(res, 200, { ok: true });
      }
      if (p === '/api/me/discord' && method === 'DELETE') {
        if (!(siteOn() ? me.site_nick : me.pass)) return send(res, 400, { error: 'Сначала привяжите ник с сайта, иначе войти будет нечем' });
        db.prepare('UPDATE users SET discord_id = NULL, discord_name = NULL WHERE id = ?').run(me.id);
        return send(res, 200, { ok: true });
      }

      // --- доступ (только владелец) ---
      if (p.startsWith('/api/access') || p.startsWith('/api/discord-app')) {
        if (!owner) return send(res, 403, { error: 'Только владельцу' });
        if (p === '/api/access' && method === 'GET') {
          return send(res, 200, {
            users: db.prepare('SELECT * FROM users ORDER BY id').all().map(publicUser),
            discordAllowed: db.prepare('SELECT name FROM allow_discord ORDER BY added').all().map(r => r.name),
            siteAllowed: db.prepare('SELECT nick FROM allow_site ORDER BY added').all().map(r => r.nick),
            site: siteOn(),
          });
        }
        if (p === '/api/access/discord' && (method === 'POST' || method === 'DELETE')) {
          const b = await readJson(req);
          const name = str(b.name, 40).trim().replace(/^@/, '').toLowerCase();
          if (!/^[a-z0-9_.]{2,32}$/.test(name)) return send(res, 400, { error: 'Ник Discord: 2–32 знака, латиница, цифры, _ и .' });
          if (method === 'POST') db.prepare('INSERT OR IGNORE INTO allow_discord (name, added) VALUES (?, ?)').run(name, Date.now());
          else db.prepare('DELETE FROM allow_discord WHERE name = ?').run(name);
          return send(res, 200, { ok: true });
        }
        // Свой логин и пароль «Заметок» — запасной вход, когда аккаунты сайта недоступны
        if (p === '/api/access/users' && method === 'POST') {
          const b = await readJson(req);
          const login = str(b.login, 40).trim(), pass = str(b.password, 200);
          if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(login)) return send(res, 400, { error: 'Логин: 3–40 букв, цифр или _ . -' });
          if (pass.length < 10) return send(res, 400, { error: 'Пароль — не короче 10 знаков' });
          if (db.prepare('SELECT 1 FROM users WHERE login = ?').get(login)) return send(res, 409, { error: 'Такой логин уже занят' });
          db.prepare('INSERT INTO users (login, pass, name, role, created) VALUES (?, ?, ?, ?, ?)').run(login, hashPass(pass), str(b.name, 40).trim() || login, 'member', Date.now());
          return send(res, 200, { ok: true });
        }
        // Пустить по нику с сайта: человек входит своим ником и паролем от sky-guide.ru, аккаунт создаётся при первом входе
        if (p === '/api/access/site' && (method === 'POST' || method === 'DELETE')) {
          const b = await readJson(req);
          const nick = str(b.nick, 40).trim().replace(/^@+/, '');
          if (!NICK.test(nick)) return send(res, 400, { error: 'Ник Minecraft: до 16 латинских букв, цифр и _' });
          if (method === 'POST') {
            if (db.prepare('SELECT 1 FROM users WHERE site_nick = ?').get(nick)) return send(res, 409, { error: 'Этот ник уже в списке' });
            db.prepare('INSERT OR IGNORE INTO allow_site (nick, added) VALUES (?, ?)').run(nick, Date.now());
          } else db.prepare('DELETE FROM allow_site WHERE nick = ?').run(nick);
          return send(res, 200, { ok: true });
        }
        // Ник с сайта для того, кто уже в списке (например, входил только через Discord): тот же аккаунт, второй способ входа
        if ((m = /^\/api\/access\/users\/(\d+)\/site$/.exec(p)) && method === 'POST') {
          const id = Number(m[1]);
          if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) return send(res, 404, { error: 'Нет такого человека' });
          const b = await readJson(req);
          const nick = str(b.nick, 40).trim().replace(/^@+/, '');
          if (!NICK.test(nick)) return send(res, 400, { error: 'Ник Minecraft: до 16 латинских букв, цифр и _' });
          if (db.prepare('SELECT 1 FROM users WHERE site_nick = ? AND id != ?').get(nick, id)) return send(res, 409, { error: 'Этот ник уже у другого человека' });
          db.prepare('UPDATE users SET site_nick = ? WHERE id = ?').run(nick, id);
          db.prepare('DELETE FROM allow_site WHERE nick = ?').run(nick);
          return send(res, 200, { ok: true });
        }
        if ((m = /^\/api\/access\/users\/(\d+)$/.exec(p)) && method === 'DELETE') {
          const id = Number(m[1]);
          if (id === me.id) return send(res, 400, { error: 'Себя удалить нельзя' });
          db.prepare('DELETE FROM users WHERE id = ? AND role != ?').run(id, 'owner');
          return send(res, 200, { ok: true });
        }
        if (p === '/api/discord-app' && method === 'GET') {
          const c = discordConf();
          return send(res, 200, { clientId: c.id, hasSecret: !!c.secret, redirect: redirectUri(req), fromSite: !!getSetting('discord_client_id') });
        }
        if (p === '/api/discord-app' && method === 'POST') {
          const b = await readJson(req);
          const id = str(b.clientId, 40).trim();
          if (id && !/^\d{5,25}$/.test(id)) return send(res, 400, { error: 'Client ID — только цифры' });
          setSetting('discord_client_id', id || null);
          if (typeof b.secret === 'string' && b.secret.trim()) setSetting('discord_client_secret', str(b.secret, 200).trim());
          if (!id) setSetting('discord_client_secret', null);
          return send(res, 200, { ok: true });
        }
      }
      return send(res, 404, { error: 'Нет такого адреса' });
    }

    // --- страницы ---
    if (method !== 'GET' && method !== 'HEAD') return send(res, 405, 'Method not allowed');
    if (p === '/' || p === '/setup' || p === '/index.html') return serveStatic(res, 'index.html') || send(res, 500, 'no index');
    if (serveStatic(res, p.slice(1))) return;
    return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(e => {
      if (!res.headersSent) send(res, e.code === 413 ? 413 : e.code === 400 ? 400 : 500, { error: e.code === 413 ? 'Слишком большой запрос' : e.code === 400 ? 'Неверный запрос' : 'Ошибка сервера' });
      if (!e.code) log('ошибка:', e.message);
    });
  });
  return { server, db, setupToken, newResetToken };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3100);
  // Docker создаёт папку тома от root: отдаём её пользователю node и дальше работаем без прав root
  if (process.getuid?.() === 0) {
    const dir = process.env.DATA_DIR || path.join(here, 'data');
    fs.mkdirSync(dir, { recursive: true });
    for (const f of [dir, ...fs.readdirSync(dir).map(f => path.join(dir, f))]) fs.chownSync(f, 1000, 1000);
    process.setgid(1000);
    process.setuid(1000);
  }
  if (process.argv[2] === 'reset-owner') {
    // docker compose exec notes node server.js reset-owner — ссылка, по которой владелец задаёт новый логин и пароль
    const { newResetToken } = createApp({ log: () => {} });
    const host = process.env.NOTES_DOMAIN ? `https://${String(process.env.NOTES_DOMAIN).split(/[\s,]+/)[0]}` : `http://localhost:${port}`;
    console.log(`Новый вход владельца (ссылка действует час): ${host}/setup#${newResetToken()}`);
    process.exit(0);
  }
  const { server } = createApp();
  server.listen(port, () => console.log(`[notes] слушаю порт ${port}`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
