import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorHistory } from '../../../src/app/features/dashboard/leptos/editor-history.ts';

test('a cancelled browser Back or Forward restores the same entry with its query and fragment', async () => {
  const entries = [{ url: '/tabs/calendar?from=a%2Fb#meal', state: { calendar: '2026-11-28' } }];
  let index = 0;
  globalThis.window = Object.assign(new EventTarget(), {
    navigation: {
      get currentEntry() {
        return { index };
      },
    },
  });
  const visit = (at) => {
    index = at;
    globalThis.location = new URL(entries[index].url, 'https://localhost');
  };
  globalThis.history = {
    get length() {
      return entries.length;
    },
    get state() {
      return entries[index].state;
    },
    pushState(state, _title, url) {
      entries.splice(index + 1, entries.length, { state, url });
      visit(index + 1);
    },
    replaceState(state, _title, url) {
      entries[index] = { state, url };
      visit(index);
    },
    go(delta) {
      visit(index + delta);
      window.dispatchEvent(new Event('popstate'));
    },
    back() {
      visit(index - 1);
    },
  };
  try {
    visit(0);
    const boundary = new EditorHistory();
    const edit = '/tabs/management/dish/edit/d1?mode=manual#grams';
    boundary.record(edit, 'push');
    assert.equal(history.state.healthmateEditorParent, entries[0].url);
    history.go(-1);
    const replayBack = await boundary.holdTraversal(entries[0].url);
    assert.equal(typeof replayBack, 'function');
    assert.equal(index, 1);
    assert.equal(location.hash, '#grams');
    history.pushState({ other: true }, '', '/settings');
    history.go(-1);
    history.go(1);
    const replayForward = await boundary.holdTraversal('/settings');
    assert.equal(index, 1);
    assert.equal(entries.length, 3);
    replayForward();
    assert.equal(index, 2);
    assert.equal(boundary.consumeApproval('/settings'), true);
    history.go(-1);
    assert.equal(boundary.consumeApproval(entries[0].url), false);
    assert.equal(await boundary.back(async () => false), true);
    assert.equal(index, 0);
    assert.equal(boundary.consumeApproval(entries[0].url), true);
    assert.equal(boundary.consumeApproval(entries[0].url), false);
  } finally {
    delete globalThis.location;
    delete globalThis.history;
    delete globalThis.window;
  }
});
