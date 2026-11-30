// Test-only host: real account/auth modules and React build; game data comes from the synthetic API fixture.
// Discord/Hypixel identity requests are injected at their module boundary. No real messages or OAuth calls.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const api = path.resolve(process.env.API_DIR || '../api'), web = path.resolve(process.env.WEB_DIST || '../web/dist');
const require = createRequire(path.join(api, 'package.json')), express = require('express');
const { createAuth } = await import(pathToFileURL(path.join(api, 'src/auth.js')));
const { mountAccountLogin } = await import(pathToFileURL(path.join(api, 'src/account-login.js')));
const { createAccountStore } = await import(pathToFileURL(path.join(api, 'src/account-store.js')));
const { langMiddleware } = await import(pathToFileURL(require.resolve('@sky-guide/core/i18n/lang.js')));
const UUID = '0123456789abcdef0123456789abcdef';
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'sky-account-browser-'));
const app = express();
app.use(langMiddleware());
const auth = createAuth({ PLAYER: 'Steve', SITE_PASSWORD: 'test-admin-password', AUTH_LOCAL: '0' }, { dataDir: temporary });
const originalIp = auth.clientIp;
auth.clientIp = req => req.get('X-E2E-Client') || originalIp(req);
let backing = createAccountStore();
const store = new Proxy({}, { get: (_, name) => backing[name].bind(backing) });
app.post('/__test/reset', (req, res) => { backing = createAccountStore(); res.json({ ok: true }); });
mountAccountLogin(app, { auth, env: { DISCORD_APP_ID: '123456789012345678', DISCORD_CLIENT_SECRET: 'test-only-client-secret' },
  store, settingsFile: path.join(temporary, 'oauth.json'),
  resolveUuid: async name => ({ uuid: name.toLowerCase() === 'mismatch' ? 'a'.repeat(32) : UUID, name }),
  getPlayer: async uuid => ({ player: { socialMedia: { links: { DISCORD: uuid === UUID ? 'EXAMPLE.USER' : 'another.user' } } } }),
  fetchFn: async url => url.endsWith('/oauth2/token') ? Response.json({ access_token: 'test-only-discarded-token' }) : url.endsWith('/users/@me') ? Response.json({ id: '234567890123456789', username: 'example.user', discriminator: '0' }) : new Response(null, { status: 204 }),
});
app.use(auth.router);
app.get('/api/admin/discord', auth.requireAdmin, (req, res) => res.status(503).json({ error: 'Test bot is not connected' }));
app.use('/api', async (req, res) => {
  try {
    const response = await fetch(`${process.env.ACCOUNT_UPSTREAM || 'http://127.0.0.1:4093'}/api${req.url}`, {
      method: req.method, headers: { 'X-Lang': req.get('X-Lang') || 'ru' },
    });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('json')) return res.status(response.status).type(contentType || 'application/octet-stream').send(Buffer.from(await response.arrayBuffer()));
    const value = await response.json();
    if (req.path === '/state') {
      value.view = { owner: !!req.sbUser && (req.get('X-SB-Player') || 'Steve').toLowerCase() === 'steve' };
      if (req.get('X-SB-Profile') === 'Other') value.member.profileId = 'b'.repeat(32);
    }
    if (req.path === '/guides/collectibles' && value.collect?.fairy) {
      value.collect.fairy.collected = 10; value.collect.fairy.left = value.collect.fairy.max - 10;
    }
    res.status(response.status).json(value);
  } catch { res.status(502).json({ error: 'Fixture API unavailable' }); }
});
app.use(express.static(web, { index: false }));
app.get(['/','/en/'], (req, res) => res.sendFile(path.join(web, 'index.html')));
const server = app.listen(Number(process.env.ACCOUNT_PORT || 4094), '127.0.0.1');
const stop = () => { server.close(); fs.rmSync(temporary, { recursive: true, force: true }); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
