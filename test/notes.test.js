// Заметки: первая настройка по одноразовой ссылке, вход только для своих, Discord по списку, защита от чужих запросов
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../notes/server.js';
import { md } from '../notes/public/md.js';

async function start(fetchMock, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  const logs = [];
  const app = createApp({ dataDir: dir, env: { DISCORD_CLIENT_ID: '123456', DISCORD_CLIENT_SECRET: 's' }, log: m => logs.push(m), fetch: fetchMock, ...extra });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const jar = {};
  const call = async (p, { method = 'GET', body, who = 'a', headers = {} } = {}) => {
    const r = await fetch(base + p, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(jar[who] ? { Cookie: jar[who] } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const [k, v] = kv.split('=');
      const rest = (jar[who] || '').split('; ').filter(x => x && !x.startsWith(k + '='));
      jar[who] = [...rest, ...(v ? [kv] : [])].join('; ');
    }
    let data = null;
    try { data = await r.json(); } catch {}
    return { status: r.status, data, location: r.headers.get('location') };
  };
  return { app, call, logs, jar, close: () => app.server.close() };
}

test('первая настройка: только по коду из журнала и только один раз', async t => {
  const s = await start();
  t.after(s.close);
  assert.equal((await s.call('/api/state')).data.needsSetup, true);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  assert.equal((await s.call('/api/setup', { method: 'POST', body: { token: 'wrong-token-wrong-token1', login: 'boss', password: '1234567890' } })).status, 403);
  assert.equal((await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'short' } })).status, 400);
  assert.equal((await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } })).status, 200);
  assert.equal((await s.call('/api/state')).data.user.role, 'owner');
  assert.equal((await s.call('/api/setup', { method: 'POST', who: 'b', body: { token, login: 'evil', password: 'long-enough-pass' } })).status, 409);
});

test('без входа ничего не видно, неверный пароль — отказ, после 8 ошибок — пауза', async t => {
  const s = await start();
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  assert.equal((await s.call('/api/graph', { who: 'x' })).status, 401);
  assert.equal((await s.call('/api/notes', { method: 'POST', who: 'x', body: { title: 'x' } })).status, 401);
  for (let i = 0; i < 8; i++) assert.equal((await s.call('/api/login', { method: 'POST', who: 'x', body: { login: 'boss', password: 'nope' } })).status, 401);
  assert.equal((await s.call('/api/login', { method: 'POST', who: 'x', body: { login: 'boss', password: 'long-enough-pass' } })).status, 429);
});

test('заметки и связи: создать, изменить, связать, удалить вместе со связями', async t => {
  const s = await start();
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  const a = (await s.call('/api/notes', { method: 'POST', body: { title: 'A', x: 1, y: 2 } })).data;
  const b = (await s.call('/api/notes', { method: 'POST', body: { title: 'B', color: 'gold' } })).data;
  assert.equal((await s.call(`/api/notes/${a.id}`, { method: 'PATCH', body: { body: '# hi', color: 'evil' } })).data.color, 'green');
  assert.equal((await s.call('/api/links', { method: 'POST', body: { a: b.id, b: a.id } })).status, 200);
  assert.equal((await s.call('/api/links', { method: 'POST', body: { a: a.id, b: a.id } })).status, 400);
  let g = (await s.call('/api/graph')).data;
  assert.deepEqual(g.links, [[a.id, b.id]]);
  assert.equal(g.notes.find(n => n.id === a.id).body, '# hi');
  const del = (await s.call(`/api/notes/${b.id}`, { method: 'DELETE' })).data;
  g = (await s.call('/api/graph')).data;
  assert.equal(g.notes.length, 1);
  assert.deepEqual(g.links, []);
  // «Вернуть»: заметка с тем же id и связями
  assert.equal((await s.call('/api/notes/restore', { method: 'POST', body: { note: del.note, links: del.links } })).data.id, b.id);
  g = (await s.call('/api/graph')).data;
  assert.equal(g.notes.find(n => n.id === b.id).color, 'gold');
  assert.deepEqual(g.links, [[a.id, b.id]]);
  assert.equal((await s.call('/api/notes/restore', { method: 'POST', body: { note: del.note } })).status, 409);
  const exp = await s.call('/api/export');
  assert.equal(exp.data.notes.length, 2);
});

test('запросы с чужого сайта и не-JSON не принимаются', async t => {
  const s = await start();
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  assert.equal((await s.call('/api/notes', { method: 'POST', body: { title: 'x' }, headers: { Origin: 'https://evil.example' } })).status, 403);
  const r = await fetch(`http://127.0.0.1:${s.app.server.address().port}/api/notes`, { method: 'POST', headers: { Cookie: s.jar.a, 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
});

test('Discord: пускает только ник из списка, потом — по его ID; чужих не пускает', async t => {
  let who = { id: '111', username: 'friend' };
  const fetchMock = async u => ({ ok: true, json: async () => (String(u).includes('token') ? { access_token: 'x' } : who) });
  const s = await start(fetchMock);
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  const discordLogin = async name => {
    const r = await s.call('/auth/discord', { who: name });
    assert.match(r.location, /^https:\/\/discord\.com\/oauth2\/authorize\?/);
    const state = new URL(r.location).searchParams.get('state');
    return s.call(`/auth/discord/callback?code=c&state=${state}`, { who: name });
  };
  assert.equal((await discordLogin('f1')).location, '/?error=denied');
  assert.equal((await s.call('/api/access/discord', { method: 'POST', body: { name: '@Friend' } })).status, 200);
  assert.equal((await discordLogin('f2')).location, '/');
  assert.equal((await s.call('/api/state', { who: 'f2' })).data.user.discord, 'friend');
  // Участник не видит список доступа
  assert.equal((await s.call('/api/access', { who: 'f2' })).status, 403);
  // Ник освободился из списка: тот же ник с другим ID уже не войдёт, а прежний ID входит и после смены ника
  who = { id: '222', username: 'friend' };
  assert.equal((await discordLogin('f3')).location, '/?error=denied');
  who = { id: '111', username: 'friend_new' };
  assert.equal((await discordLogin('f4')).location, '/');
  // Без state из cookie вход не проходит
  assert.equal((await s.call('/auth/discord/callback?code=c&state=zzz', { who: 'f5' })).location, '/?error=discord-state');
});

// Хеш как у сайта (api/src/users.js): scrypt$N$r$p$соль$ключ
const siteHash = pw => {
  const salt = crypto.randomBytes(16);
  return `scrypt$16384$8$1$${salt.toString('base64')}$${crypto.scryptSync(pw.normalize('NFC'), salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64')}`;
};

test('вход ником и паролем от сайта: только список доступа, тот же аккаунт, что через Discord', async t => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  const users = [
    { name: 'Pal4ik', hash: siteHash('site-pass-1') },
    { name: 'Stranger', hash: siteHash('site-pass-2') },
    { name: 'Newbie', hash: siteHash('site-pass-3') },
    { name: 'TempGuy', hash: siteHash('temp-pass'), mustChange: true },
    { name: 'HostNick', hash: siteHash('owner-site-pass') },
  ];
  fs.writeFileSync(path.join(site, 'users.json'), JSON.stringify({ version: 1, users }));
  fs.writeFileSync(path.join(site, 'discord-links.json'), JSON.stringify({ 111: { uuid: 'x', name: 'pal4ik' } }));
  const fetchMock = async u => ({ ok: true, json: async () => (String(u).includes('token') ? { access_token: 'x' } : { id: '111', username: 'friend' }) });
  const s = await start(fetchMock, { siteDir: site });
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  assert.equal((await s.call('/api/state')).data.site, true);
  // Друг из списка уже входил через Discord
  await s.call('/api/access/discord', { method: 'POST', body: { name: 'friend' } });
  const r = await s.call('/auth/discord', { who: 'fd' });
  const state = new URL(r.location).searchParams.get('state');
  await s.call(`/auth/discord/callback?code=c&state=${state}`, { who: 'fd' });
  const friend = (await s.call('/api/state', { who: 'fd' })).data.user;
  const login = (who, l, pw) => s.call('/api/login', { method: 'POST', who, body: { login: l, password: pw } });
  // Неверный пароль; свой пароль «Заметок» больше не подходит
  assert.equal((await login('x1', 'Pal4ik', 'nope')).status, 401);
  assert.equal((await login('x2', 'boss', 'long-enough-pass')).status, 401);
  // Пароль сайта → тот же аккаунт (нашёлся по привязке Discord на сайте), ник запомнился
  assert.equal((await login('fp', 'PAL4IK', 'site-pass-1')).status, 200);
  const same = (await s.call('/api/state', { who: 'fp' })).data.user;
  assert.equal(same.id, friend.id);
  assert.equal(same.site, 'Pal4ik');
  // Аккаунт сайта не из списка — отказ; временный пароль — сначала сменить на сайте
  assert.equal((await login('x3', 'Stranger', 'site-pass-2')).status, 403);
  assert.equal((await login('x4', 'TempGuy', 'temp-pass')).status, 403);
  // Пустить по нику с сайта: аккаунт появляется при первом входе
  assert.equal((await s.call('/api/access/site', { method: 'POST', who: 'fp', body: { nick: 'Newbie' } })).status, 403);
  assert.equal((await s.call('/api/access/site', { method: 'POST', body: { nick: 'Newbie' } })).status, 200);
  assert.deepEqual((await s.call('/api/access')).data.siteAllowed, ['Newbie']);
  assert.equal((await login('nb', 'newbie', 'site-pass-3')).status, 200);
  assert.equal((await s.call('/api/state', { who: 'nb' })).data.user.role, 'member');
  assert.deepEqual((await s.call('/api/access')).data.siteAllowed, []);
  // Владелец вписывает себе ник с сайта и входит его паролем; чужой ник занять нельзя
  const owner = (await s.call('/api/state')).data.user;
  assert.equal((await s.call(`/api/access/users/${owner.id}/site`, { method: 'POST', body: { nick: 'Newbie' } })).status, 409);
  assert.equal((await s.call(`/api/access/users/${owner.id}/site`, { method: 'POST', body: { nick: 'HostNick' } })).status, 200);
  const ol = await login('ow', 'hostnick', 'owner-site-pass');
  assert.equal(ol.status, 200);
  assert.equal(ol.data.user.role, 'owner');
  // Пароль меняется только на сайте
  assert.equal((await s.call('/api/me/password', { method: 'POST', who: 'fp', body: { password: 'whatever-long' } })).status, 400);
});

test('ник с сайта совпадает с ником Discord человека из списка — тот же аккаунт и без привязки на сайте', async t => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  fs.writeFileSync(path.join(site, 'users.json'), JSON.stringify({ users: [{ name: 'HostNick', role: 'admin', hash: siteHash('owner-site-pass') }, { name: 'Pal4ik', role: 'friend', hash: siteHash('site-pass-1') }] }));
  const fetchMock = async u => ({ ok: true, json: async () => (String(u).includes('token') ? { access_token: 'x' } : { id: '111', username: 'pal4ik' }) });
  const s = await start(fetchMock, { siteDir: site });
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  await s.call('/api/access/discord', { method: 'POST', body: { name: 'pal4ik' } });
  const r = await s.call('/auth/discord', { who: 'fd' });
  const state = new URL(r.location).searchParams.get('state');
  await s.call(`/auth/discord/callback?code=c&state=${state}`, { who: 'fd' });
  const friend = (await s.call('/api/state', { who: 'fd' })).data.user;
  assert.equal((await s.call('/api/login', { method: 'POST', who: 'fp', body: { login: 'Pal4ik', password: 'site-pass-1' } })).status, 200);
  assert.equal((await s.call('/api/state', { who: 'fp' })).data.user.id, friend.id);
  // В списке по Discord, но через Discord ещё не входил — ник сайта совпал, пускает
  await s.call('/api/access/discord', { method: 'POST', body: { name: 'later_guy' } });
  fs.writeFileSync(path.join(site, 'users.json'), JSON.stringify({ users: [{ name: 'HostNick', role: 'admin', hash: siteHash('owner-site-pass') }, { name: 'Pal4ik', role: 'friend', hash: siteHash('site-pass-1') }, { name: 'Later_Guy', role: 'friend', hash: siteHash('site-pass-4') }] }));
  assert.equal((await s.call('/api/login', { method: 'POST', who: 'lg', body: { login: 'later_guy', password: 'site-pass-4' } })).status, 200);
  // Владелец сайта входит владельцем «Заметок» без настроек
  const ol = await s.call('/api/login', { method: 'POST', who: 'ow', body: { login: 'hostnick', password: 'owner-site-pass' } });
  assert.equal(ol.status, 200);
  assert.equal(ol.data.user.role, 'owner');
});

test('ник Discord не похож на ник сайта: вошёл паролем сайта, потом через Discord — один аккаунт', async t => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  fs.writeFileSync(path.join(site, 'users.json'), JSON.stringify({ users: [{ name: 'Pal4ik', role: 'friend', hash: siteHash('site-pass-1') }] }));
  fs.writeFileSync(path.join(site, 'public-accounts.json'), JSON.stringify({ accounts: { 555: { discordId: '555', username: '.pal', name: 'Pal4ik' } }, sessions: {} }));
  const fetchMock = async u => ({ ok: true, json: async () => (String(u).includes('token') ? { access_token: 'x' } : { id: '555', username: '.pal' }) });
  const s = await start(fetchMock, { siteDir: site });
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  await s.call('/api/access/discord', { method: 'POST', body: { name: '.pal' } });
  // В списке только ник Discord «.pal», но на сайте этот Discord привязан к Pal4ik — пускает
  assert.equal((await s.call('/api/login', { method: 'POST', who: 'fp', body: { login: 'Pal4ik', password: 'site-pass-1' } })).status, 200);
  const me = (await s.call('/api/state', { who: 'fp' })).data.user;
  const r = await s.call('/auth/discord', { who: 'fd' });
  const state = new URL(r.location).searchParams.get('state');
  assert.equal((await s.call(`/auth/discord/callback?code=c&state=${state}`, { who: 'fd' })).location, '/');
  assert.equal((await s.call('/api/state', { who: 'fd' })).data.user.id, me.id);
  assert.equal((await s.call('/api/access')).data.users.length, 2);
});

test('без аккаунтов сайта работают свои пароли «Заметок» (запасной вход)', async t => {
  const s = await start(undefined, { siteDir: fs.mkdtempSync(path.join(os.tmpdir(), 'nosite-')) });
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  assert.equal((await s.call('/api/state', { who: 'z' })).data.site, false);
  assert.equal((await s.call('/api/login', { method: 'POST', who: 'z', body: { login: 'boss', password: 'long-enough-pass' } })).status, 200);
});

test('Markdown: HTML из заметки не исполняется, опасные ссылки обезврежены', () => {
  const h = md('<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) **b** [[Другая]]\n\n- [x] done');
  assert.doesNotMatch(h, /<img src=x/);
  assert.doesNotMatch(h, /href="javascript:/);
  assert.match(h, /<strong>b<\/strong>/);
  assert.match(h, /class="wikilink" data-note="Другая"/);
  assert.match(h, /class="task done"/);
  assert.match(md('https://ex.com/a_b_c и _курсив_'), /href="https:\/\/ex\.com\/a_b_c"[^>]*>https:\/\/ex\.com\/a_b_c<\/a> и <em>курсив<\/em>/);
  const t = md('| a | b |\n| --- | ---: |\n| 1 | <b>2</b> |');
  assert.match(t, /<th>a<\/th><th class="al-right">b<\/th>/);
  assert.match(t, /<td class="al-right">&lt;b&gt;2&lt;\/b&gt;<\/td>/);
});

test('совместная правка: чужой новый текст не затирается, мой уходит в историю; история хранит прежние версии', async t => {
  const s = await start();
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  await s.call('/api/access/users', { method: 'POST', body: { login: 'friend', password: 'friend-password' } });
  await s.call('/api/login', { method: 'POST', who: 'f', body: { login: 'friend', password: 'friend-password' } });
  const n = (await s.call('/api/notes', { method: 'POST', body: { title: 'N', body: 'v1' } })).data;
  await new Promise(r => setTimeout(r, 5));
  const fr = (await s.call(`/api/notes/${n.id}`, { method: 'PATCH', who: 'f', body: { body: 'друг', base: n.updated } })).data;
  assert.equal(fr.body, 'друг');
  // Владелец правил старую версию (base = n.updated) — конфликт, текст друга на месте
  const c = await s.call(`/api/notes/${n.id}`, { method: 'PATCH', body: { body: 'мой', base: n.updated } });
  assert.equal(c.status, 409);
  assert.equal(c.data.note.body, 'друг');
  const h = (await s.call(`/api/notes/${n.id}/history`)).data.map(v => v.body);
  assert.ok(h.includes('v1') && h.includes('мой'), JSON.stringify(h));
  // С актуальной базой сохраняется
  assert.equal((await s.call(`/api/notes/${n.id}`, { method: 'PATCH', body: { body: 'мой', base: fr.updated } })).status, 200);
});

test('сброс входа владельца по одноразовой ссылке', async t => {
  const s = await start();
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  assert.equal((await s.call('/api/setup', { method: 'POST', who: 'x', body: { token, login: 'boss', password: 'new-password-1' } })).status, 409);
  const r = s.app.newResetToken();
  assert.equal((await s.call('/api/state', { who: 'x' })).data.reset, true);
  assert.equal((await s.call('/api/setup', { method: 'POST', who: 'x', body: { token: r, login: 'boss2', password: 'new-password-1' } })).status, 200);
  assert.equal((await s.call('/api/state', { who: 'x' })).data.user.role, 'owner');
  assert.equal((await s.call('/api/graph')).status, 401, 'старые входы владельца закрыты');
  assert.equal((await s.call('/api/login', { method: 'POST', who: 'y', body: { login: 'boss2', password: 'new-password-1' } })).status, 200);
  assert.equal((await s.call('/api/setup', { method: 'POST', who: 'z', body: { token: r, login: 'evil', password: 'new-password-1' } })).status, 409);
});
