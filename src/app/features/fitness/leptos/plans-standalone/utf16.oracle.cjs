const assert = require('node:assert/strict');
const { test } = require('node:test');
require('tsx/cjs');
test('keeps Vietnamese, a whole emoji, a reserved marker and each isolated code unit', () => {
  const { serializeForRust, originalText } = require('../../../../core/leptos-text');
  const text = 'Đẩy tạ 🏋️‍♀️ \uD800 lẻ \uDFFF \uE000';
  const wire = serializeForRust({ text });
  assert.ok(!/[\uD800-\uDFFF]/u.test(JSON.parse(wire).text));
  assert.equal(originalText(JSON.parse(wire).text), text);
  assert.equal(originalText(JSON.parse(serializeForRust('\uE000d800'))), '\uE000d800');
});
