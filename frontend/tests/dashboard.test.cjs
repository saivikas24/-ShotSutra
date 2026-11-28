const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSync } = require('esbuild');
const React = require('react');

function load(path, mocks = {}) {
  const { text } = buildSync({ entryPoints: [path], bundle: true, write: false,
    packages: 'external', format: 'cjs', platform: 'node', jsx: 'automatic',
    define: { 'import.meta.env': '{}' } }).outputFiles[0];
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', text)(mod, mod.exports, id => mocks[id] ?? require(id));
  return mod.exports;
}

const { analysisMetadata, matchingShotNames, shotNames, weekStart } = load('src/auth/accountData.ts');
const result = { model_version: 'v4', checkpoint_epoch: 20, top_class: 'Pull', top_score: .8,
  sampled_frame_count: 15, valid_frame_count: 7, top5: [], detection_studio: { image: 'not saved' } };

test('V3 and V4 save only permitted columns and preserve real crop coverage', () => {
  assert.deepEqual(analysisMetadata(result), { model_version: 'v4', checkpoint_epoch: 20,
    predicted_shot: 'Pull', model_score: .8, requested_frame_count: 15, valid_crop_count: 7 });
  assert.deepEqual(analysisMetadata({ ...result, model_version: 'v3', checkpoint_epoch: 7 }),
    { model_version: 'v3', checkpoint_epoch: 7, predicted_shot: 'Pull', model_score: .8 });
});

test('Guest offer is shown once, and login redirects only to allowed internal paths', () => {
  const memory = new Map();
  const { shouldOfferGuestPrompt } = load('src/components/analyzer/AnalysisAccountActions.tsx');
  const { returnAfterLogin } = load('src/auth/authRoutes.ts');
  const storage = { getItem: key => memory.get(key), setItem: (key, value) => memory.set(key, value) };
  assert.equal(shouldOfferGuestPrompt(storage), true);
  assert.equal(shouldOfferGuestPrompt(storage), false);
  assert.equal(returnAfterLogin('?returnTo=%2Fhistory'), '/history');
  for (const url of ['//bad.example', 'https://bad.example', '/history?next=bad', '/\\bad.example']) {
    assert.equal(returnAfterLogin('?returnTo=' + encodeURIComponent(url)), '/account');
  }
});

test('Dashboard uses exact full-history counts, preserves ties, and propagates errors', async () => {
  const { loadDashboard } = load('src/pages/DashboardPages.tsx');
  const signal = new AbortController().signal;
  const db = {
    getProfile: async () => 'Player',
    history: async () => ({ rows: [{ id: 'recent' }], total: 95 }),
    count: async (owner, filter, received) => {
      assert.equal(owner, 'owner');
      assert.equal(received, signal);
      if (filter.since) return 2;
      if (!filter.shot) return 95;
      return { Pull: 45, Hook: 45, Flick: 5 }[filter.shot] ?? 0;
    },
  };
  const model = await loadDashboard(db, 'owner', signal);
  assert.equal(model.total, 95);
  assert.equal(model.weekly, 2);
  assert.equal(model.distinct, 3);
  assert.deepEqual(model.mostFrequent, ['Hook', 'Pull']);
  assert.equal(model.recent.length, 1);
  const empty = await loadDashboard({ ...db, getProfile: async () => null, count: async () => 0 }, 'owner', signal);
  assert.deepEqual(empty.distribution, []);
  await assert.rejects(loadDashboard({ ...db, count: async () => { throw Error('unavailable'); } }, 'owner', signal));
  assert.equal(new Date(weekStart(new Date(2026, 10, 29, 16))).getDay(), 1);
  assert.equal(shotNames.length, 15);
});

test('History search and shot type intersect across the complete class list', () => {
  assert.deepEqual(matchingShotNames(' CUT ', ''), ['Late Cut', 'Square Cut', 'Upper Cut']);
  assert.deepEqual(matchingShotNames('DRIVE', 'Straight Drive'), ['Straight Drive']);
  assert.deepEqual(matchingShotNames('hook', 'Pull'), []);
});

test('Database adapter scopes writes to the intended owner, disables write retry and supports profile creation', async () => {
  const calls = [];
  let user = 'owner';
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: user }, access_token: 'mock' } } }) },
    from(table) {
      const chain = {};
      let inserted = false;
      for (const method of ['insert', 'update', 'select', 'eq', 'delete', 'setHeader', 'retry', 'abortSignal', 'single']) {
        chain[method] = (...args) => { if (method === 'insert') inserted = true; calls.push([table, method, ...args]); return chain; };
      }
      chain.then = resolve => resolve({ data: inserted
        ? { id: table === 'profiles' ? user : 'sample', user_id: user }
        : calls.some(([, method]) => method === 'delete') ? [{ id: 'sample' }] : [] });
      return chain;
    },
  };
  const { createSupabaseAuth } = load('src/auth/supabaseClient.ts', {
    '@supabase/supabase-js': { createClient: () => client },
  });
  const { data } = createSupabaseAuth({ url: 'https://fixture.example', key: 'fixture' });
  const controller = new AbortController();
  await data.saveAnalysis('owner', analysisMetadata(result), controller.signal);
  assert.ok(calls.some(([, method, value]) => method === 'retry' && value === false));
  await data.saveProfile('owner', 'Player');
  assert.ok(calls.some(([table, method, payload]) => table === 'profiles' && method === 'insert' &&
    JSON.stringify(payload) === JSON.stringify({ display_name: 'Player' })));
  await data.deleteAnalysis('owner', 'sample');
  assert.ok(calls.some(([table, method, column, value]) => table === 'analyses' && method === 'eq' && column === 'user_id' && value === 'owner'));
  user = 'other';
  const before = calls.length;
  await assert.rejects(data.saveAnalysis('owner', analysisMetadata(result), controller.signal), /session changed/);
  assert.equal(calls.length, before);
  controller.abort();
  await assert.rejects(data.saveAnalysis('other', analysisMetadata(result), controller.signal), { name: 'AbortError' });
  assert.equal(calls.length, before);
});

test('Pending analysis survives a same-tab reload without artwork, and invalid or expired drafts are rejected', () => {
  const { readPendingAnalysis } = load('src/components/analyzer/AnalysisAccountActions.tsx');
  const metadata = analysisMetadata(result);
  const payload = JSON.stringify({ metadata: { ...metadata, thumbnail: 'ignored' }, expires: 5000 });
  assert.deepEqual(readPendingAnalysis(payload, 4000), metadata);
  assert.equal(readPendingAnalysis(payload, 5000), null);
  assert.equal(readPendingAnalysis(JSON.stringify({ metadata: { ...metadata, model_score: 2 }, expires: 5000 }), 4000), null);
  assert.equal(readPendingAnalysis('broken JSON'), null);
});

test('Save UI deduplicates clicks and drops a response after unmount', async () => {
  let cleanup, finish, signal, calls = 0;
  const states = [];
  const refs = [];
  const { SaveMetadata } = load('src/components/analyzer/AnalysisAccountActions.tsx', {
    react: { ...React, useContext: () => ({ user: { id: 'owner' }, client: { data: {
      saveAnalysis: (_id, _metadata, supplied) => {
        calls++;
        signal = supplied;
        return new Promise(resolve => { finish = resolve; });
      },
    } } }),
    useRef(value) { const ref = { current: value }; refs.push(ref); return ref; },
    useState(value) { return [value, next => states.push(next)]; },
    useEffect(effect) { cleanup = effect(); },
    },
  });
  const view = SaveMetadata({ metadata: analysisMetadata(result) });
  const click = view.props.children[0].props.onClick;
  click(); click();
  assert.equal(calls, 1);
  cleanup();
  assert.equal(signal.aborted, true);
  finish();
  await Promise.resolve();
  assert.deepEqual(states, ['saving']);
});
