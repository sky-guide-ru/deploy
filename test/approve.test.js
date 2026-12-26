// approve.sh — ручная выкладка владельцем: ставит main (или коммит из main) одного репо, пересобирает, при сбое откатывает
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();

// Сервер в папке: origin (голый репо api) → src/api на сервере; docker — заглушка, пишет команды в docker.log
function server({ dockerFails = false } = {}) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'approve-'));
  const origin = path.join(t, 'origin.git'), work = path.join(t, 'work'), app = path.join(t, 'app'), bin = path.join(t, 'bin');
  git(t, 'init', '-q', '--bare', '-b', 'main', origin);
  git(t, 'clone', '-q', origin, work);
  const commit = msg => { fs.writeFileSync(path.join(work, 'f'), msg); git(work, 'add', 'f'); git(work, 'commit', '-q', '-m', msg); return git(work, 'rev-parse', 'HEAD'); };
  const c0 = commit('c0');
  git(work, 'push', '-q', 'origin', 'HEAD:main');
  fs.mkdirSync(path.join(app, 'src'), { recursive: true });
  git(t, 'clone', '-q', '-b', 'main', origin, path.join(app, 'src', 'api'));
  const c1 = commit('c1'), c2 = commit('c2');
  git(work, 'push', '-q', 'origin', 'HEAD:main');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "$*" >> "${t}/docker.log"\n${dockerFails ? 'case "$*" in *build*) exit 1;; esac\n' : ''}exit 0\n`, { mode: 0o755 });
  const run = (...a) => spawnSync('sh', [path.join(root, 'approve.sh'), ...a], { encoding: 'utf8', env: { ...process.env, APP_DIR: app, PATH: `${bin}:${process.env.PATH}` } });
  const head = () => git(path.join(app, 'src', 'api'), 'rev-parse', 'HEAD');
  const log = () => { try { return fs.readFileSync(path.join(t, 'docker.log'), 'utf8'); } catch { return ''; } };
  return { c0, c1, c2, run, head, log };
}

test('approve.sh без аргументов показывает, что ждёт, и ничего не ставит', () => {
  const s = server();
  const r = s.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /api: на сервере \w+, в main \w+ — ждут:/);
  assert.match(r.stdout, /c1/); assert.match(r.stdout, /c2/);
  assert.equal(s.head(), s.c0);
  assert.equal(s.log(), '');
});

test('approve.sh api <коммит> ставит main только до этого коммита и пересобирает api', () => {
  const s = server();
  const r = s.run('api', s.c1.slice(0, 7));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(s.head(), s.c1);
  assert.match(s.log(), /compose build api/);
  assert.match(s.log(), /compose up -d api/);
  assert.match(s.log(), /exec -T updater rm -f \/tmp\/sky-updater\/skip-api/);
});

test('approve.sh api ставит весь main', () => {
  const s = server();
  assert.equal(s.run('api').status, 0);
  assert.equal(s.head(), s.c2);
});

test('approve.sh: не собралось — откат на прошлый коммит', () => {
  const s = server({ dockerFails: true });
  const r = s.run('api');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /не собралось/);
  assert.equal(s.head(), s.c0);
});

test('approve.sh: чужое имя репо и коммит не из main отвергает', () => {
  const s = server();
  assert.equal(s.run('core').status, 1);
  assert.equal(s.run('api', 'deadbeef').status, 1);
  assert.equal(s.head(), s.c0);
});
