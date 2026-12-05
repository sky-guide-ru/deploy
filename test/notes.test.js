// Заметки: первая настройка по одноразовой ссылке, вход только для своих, Discord по списку, защита от чужих запросов
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../notes/server.js';
import { md } from '../notes/public/md.js';

async function start(fetchMock) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  const logs = [];
  const app = createApp({ dataDir: dir, env: { DISCORD_CLIENT_ID: '123456', DISCORD_CLIENT_SECRET: 's' }, log: m => logs.push(m), fetch: fetchMock });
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

test('логин и пароль для того, кто входит через Discord: тот же аккаунт', async t => {
  const fetchMock = async u => ({ ok: true, json: async () => (String(u).includes('token') ? { access_token: 'x' } : { id: '111', username: 'friend' }) });
  const s = await start(fetchMock);
  t.after(s.close);
  const token = /setup#(\S+)/.exec(s.logs.join('\n'))[1];
  await s.call('/api/setup', { method: 'POST', body: { token, login: 'boss', password: 'long-enough-pass' } });
  await s.call('/api/access/discord', { method: 'POST', body: { name: 'friend' } });
  const r = await s.call('/auth/discord', { who: 'fd' });
  const state = new URL(r.location).searchParams.get('state');
  assert.equal((await s.call(`/auth/discord/callback?code=c&state=${state}`, { who: 'fd' })).location, '/');
  const friend = (await s.call('/api/state', { who: 'fd' })).data.user;
  assert.equal(friend.hasPassword, false);
  const path = `/api/access/users/${friend.id}/password`;
  // Только владелец, логин не чужой, пароль не короткий
  assert.equal((await s.call(path, { method: 'POST', who: 'fd', body: { login: 'fr', password: 'friend-password' } })).status, 403);
  assert.equal((await s.call(path, { method: 'POST', body: { login: 'boss', password: 'friend-password' } })).status, 409);
  assert.equal((await s.call(path, { method: 'POST', body: { login: 'fiar', password: 'short' } })).status, 400);
  assert.equal((await s.call(path, { method: 'POST', body: { login: 'fiar', password: 'friend-password' } })).status, 200);
  // Вход по паролю — в тот же аккаунт, Discord остаётся привязан, вход через Discord не закрыт
  const lp = await s.call('/api/login', { method: 'POST', who: 'fp', body: { login: 'Fiar', password: 'friend-password' } });
  assert.equal(lp.status, 200);
  const same = (await s.call('/api/state', { who: 'fp' })).data.user;
  assert.equal(same.id, friend.id);
  assert.equal(same.discord, 'friend');
  assert.equal((await s.call('/api/state', { who: 'fd' })).data.user.id, friend.id);
  // Друг сам меняет выданный пароль, старый нужен
  assert.equal((await s.call('/api/me/password', { method: 'POST', who: 'fp', body: { old: 'bad', password: 'my-own-password' } })).status, 403);
  assert.equal((await s.call('/api/me/password', { method: 'POST', who: 'fp', body: { old: 'friend-password', password: 'my-own-password' } })).status, 200);
  assert.equal((await s.call('/api/login', { method: 'POST', who: 'fq', body: { login: 'fiar', password: 'my-own-password' } })).status, 200);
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
