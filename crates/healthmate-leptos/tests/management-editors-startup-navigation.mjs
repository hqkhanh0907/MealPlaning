import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorRouteGuard } from '../../../src/app/features/management/leptos/editors/navigation.ts';

test('staying in the editor resolves the guard and a second attempt can leave', async () => {
  const guard = new EditorRouteGuard();
  const starts = [];
  const begin = (path) => starts.push(path);
  const first = guard.request('/tabs/calendar', false, begin);
  guard.rendered('discard', []);
  guard.rendered('none', []);
  assert.equal(await first, false);
  const second = guard.request('/tabs/management', false, begin);
  guard.rendered('none', [{ op: 'navigate', url: '/tabs/management' }]);
  assert.equal(guard.consume('/tabs/management'), true);
  assert.equal(await second, true);
  assert.deepEqual(starts, ['/tabs/calendar', '/tabs/management']);
  assert.equal(guard.consume('/tabs/management'), false);
});

test('overlapping router attempts keep one confirmation and resolve only the latest destination', async () => {
  const guard = new EditorRouteGuard();
  const starts = [];
  const begin = (path) => starts.push(path);
  const first = guard.request('/tabs/calendar', false, begin);
  const next = guard.request('/tabs/dashboard', true, begin);
  assert.equal(await first, false);
  assert.equal(guard.request('/tabs/dashboard', true, begin), next);
  assert.equal(guard.consume('/unrelated'), false);
  assert.equal(guard.consume('/tabs/calendar'), true);
  assert.equal(await next, true);
  assert.deepEqual(starts, ['/tabs/calendar']);
});

test('an active write, an editor-owned dialog and an expired binding cannot authorize an external departure', async () => {
  const guard = new EditorRouteGuard();
  const blocked = guard.request('/tabs/calendar', false, () => guard.rendered('none', []));
  assert.equal(await blocked, false);
  assert.equal(await guard.request('/tabs/calendar', true, assert.fail), false);
  const waiting = guard.request('/tabs/calendar', false, () => {});
  guard.cancel();
  assert.equal(await waiting, false);
  assert.equal(guard.consume('/tabs/calendar'), false);
});
