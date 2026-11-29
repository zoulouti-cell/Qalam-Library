/* البحث الزمني (نطاق الاجتهادات، أو order=recent) مع عبارة بحث: كان يمرّر قيم ربط لعبارة ORDER BY غير موجودة
   فيرمي «column index out of range» ويعود 503 للمستدعي، فتفشل اقتراحات السوابق في قلم. */
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { makeLibraryDb } from './fixtures/make-library-db.mjs';
import { Library } from '../src/library.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qalam-chrono-'));
const library = new Library(makeLibraryDb(path.join(dir, 'library.sqlite')));

test('نطاق الاجتهادات مع عبارة بحث يعيد النتائج بدل أن يرمي خطأ', () => {
  const result = library.search({ q: 'التعويض عن الضرر', scope: 'jurisprudence', limit: '8' });
  assert.ok(result.results.length >= 1);
  assert.ok(result.results.every(d => ['judicial', 'juriscassation'].includes(d.type)));
});

test('الترتيب بالأحدث مع عبارة بحث يعمل، وبلا عبارة بحث يعمل أيضًا', () => {
  assert.doesNotThrow(() => library.search({ q: 'التعويض عن الضرر', order: 'recent' }));
  assert.doesNotThrow(() => library.search({ scope: 'jurisprudence' }));
});
