/* اختبارات صفحة «الأصل غير متوفر» وتصحيحات تواريخ القرارات القضائية. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { isOriginalNavigation, originalNoticePage } from '../src/original-notice.mjs';

const req = (url, headers = {}, method = 'GET') => ({ url, method, headers });

test('تُعرض الصفحة العربية عند التصفح المباشر لمسارات الأصول فقط', () => {
  assert.equal(isOriginalNavigation(req('/api/drive/document?id=jc:1', { 'sec-fetch-dest': 'document' })), true);
  assert.equal(isOriginalNavigation(req('/api/drive/document?id=jc:1', { 'sec-fetch-dest': 'iframe' })), true);
  assert.equal(isOriginalNavigation(req('/api/original?doc=a&file=b', { accept: 'text/html,application/xhtml+xml' })), true);
  assert.equal(isOriginalNavigation(req('/api/drive/file?id=x', { 'sec-fetch-dest': 'document' }, 'HEAD')), true);
});

test('الاستدعاءات البرمجية ومسارات غير الأصول تبقى على رد JSON', () => {
  assert.equal(isOriginalNavigation(req('/api/drive/document?id=jc:1', { 'sec-fetch-dest': 'empty', accept: '*/*' })), false);
  assert.equal(isOriginalNavigation(req('/api/drive/document?id=jc:1', { accept: 'application/json' })), false);
  assert.equal(isOriginalNavigation(req('/api/drive/document?id=jc:1', {})), false);
  assert.equal(isOriginalNavigation(req('/api/search?q=x', { 'sec-fetch-dest': 'document' })), false);
  assert.equal(isOriginalNavigation(req('/api/drive/document?id=jc:1', { 'sec-fetch-dest': 'document' }, 'POST')), false);
});

test('نص الصفحة عربي ولا يكشف تفاصيل تقنية ولا يحمل نصاً مدخلاً من الطلب', () => {
  const missing = originalNoticePage(404), locked = originalNoticePage(403), broken = originalNoticePage(502);
  assert.match(missing, /الأصل غير متوفر حاليًا/);
  assert.match(locked, /قيد المراجعة الإدارية/);
  assert.match(broken, /تعذّر فتح الأصل الآن/);
  for (const page of [missing, locked, broken]) { assert.match(page, /dir="rtl"/); assert.doesNotMatch(page, /"error"|Error|undefined/); assert.match(page, /href="\/"/); }
});

test('كل تاريخ قراري غير معقول في الفهرس القضائي له تصحيح موثّق، والتصحيحات سليمة', () => {
  const rows = JSON.parse(brotliDecompressSync(fs.readFileSync(new URL('../data/judicial-index.json.br', import.meta.url)))).rows;
  const corrections = JSON.parse(fs.readFileSync(new URL('../data/judicial-date-corrections.json', import.meta.url), 'utf8')).entries;
  const maxYear = new Date().getUTCFullYear() + 1;
  const bad = rows.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r[3] || '') && (Number(r[3].slice(0, 4)) < 1950 || Number(r[3].slice(0, 4)) > maxYear)).map(r => 'jc:' + r[0]);
  assert.deepEqual(bad.filter(id => !corrections[id]), [], 'تواريخ بسنة غير معقولة بلا تصحيح');
  for (const [id, fix] of Object.entries(corrections)) {
    assert.match(fix.date, /^\d{4}-\d{2}-\d{2}$/, id);
    const year = Number(fix.date.slice(0, 4));
    assert.ok(year >= 1950 && year <= maxYear, id + ' سنة غير معقولة');
    assert.ok(!Number.isNaN(Date.parse(fix.date + 'T00:00:00Z')), id + ' تاريخ غير صالح');
    assert.match(fix.decisionNumber, /^\d{4}\/\d+$/, id);
    assert.equal(Number(fix.decisionNumber.split('/')[0]), year, id + ' سنة الرقم تخالف سنة التاريخ');
    assert.ok(fix.basis && fix.basis.length > 20, id + ' بلا أساس موثّق');
  }
  assert.equal(corrections['jc:42211'].date, '2020-01-28');
  assert.equal(corrections['jc:40287'].date, '2022-04-21');
});
