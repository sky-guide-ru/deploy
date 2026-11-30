import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareContext, electionPopupKeys } from '../e2e/browser.mjs';

test('smoke seeds the real dismissal state, not survey completion or news read state', async () => {
  let script, args;
  await prepareContext({ addInitScript: async (fn, values) => { script = fn; args = values; }, route: async () => {} }, { electionKeys: ['open-500'] });
  const data = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  try {
    script(args);
    const ask = JSON.parse(data.get('sb-psurvey-ask'));
    assert.equal(ask.until - ask.asked, 86_400_000);
    assert.equal(data.has('sb-psurvey-done'), false);
    assert.equal(data.has('sb-news-seen'), false);
    assert.equal(data.has('sb-news-popup'), false);
    script(args);
    assert.deepEqual(JSON.parse(data.get('sb-psurvey-ask')), ask, 'reload does not reset an existing dismissal');
    assert.deepEqual(JSON.parse(data.get('sb-election-pop')), ['open-500']);
    data.delete('sb-psurvey-ask');
    script({ ...args, deferSurvey: false });
    assert.equal(data.has('sb-psurvey-ask'), false, 'dedicated invite coverage starts with a clean browser');
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test('current election and last-result notifications are seeded without depending on live phase', () => {
  assert.deepEqual(electionPopupKeys({ year: 500, lastResult: { year: 499 } }), ['open-500', 'final-500', 'result-500', 'open-499', 'final-499', 'result-499']);
  assert.deepEqual(electionPopupKeys(null), []);
});

test('late election data is marked seen before the unchanged response reaches the page', async () => {
  let handle;
  await prepareContext({ addInitScript: async () => {}, route: async (pattern, fn) => { handle = fn; } });
  const data = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  try {
    for (const payload of [{ year: null }, { year: 528, lastResult: { year: 527 } }]) {
      const response = { ok: () => true, json: async () => payload };
      let fulfilled = false;
      await handle({
        fetch: async () => response,
        request: () => ({ frame: () => ({ evaluate: async (fn, keys) => fn(keys) }) }),
        fulfill: async result => {
          assert.equal(result.response, response, 'response body is not mocked or changed');
          if (payload.year) assert.ok(JSON.parse(data.get('sb-election-pop')).includes('open-528'));
          fulfilled = true;
        },
        abort: async () => assert.fail('valid election response must not be aborted'),
      });
      assert.equal(fulfilled, true);
    }
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});
