/* مسارات النسخ الاحتياطي في الخادم الحقيقي (Mongo حقيقي + مستودع GitHub وهمي) وتمرين الاستعادة الفعلي. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoClient, ObjectId } from 'mongodb';
import { bootServer, sessionCookie } from './fixtures/boot-server.mjs';
import { startFakeGithub } from './fixtures/fake-github.mjs';
import { openBackup } from '../src/backup.mjs';

const MONGO = process.env.QALAM_TEST_MONGODB_URI;
const skip = MONGO ? false : 'QALAM_TEST_MONGODB_URI غير مضبوط';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'owner/library-backups', TOKEN = 'ghp_test_' + 't'.repeat(24), KEY = 'integration-backup-key-' + 'k'.repeat(20);
const ADMIN = 'backup.admin@example.com', READER = 'backup.reader@example.com';
let github, server, plain, tmp;
const call = (target, cookie, method, route) => fetch(target.base + route, { method, headers: cookie ? { cookie } : {} }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));

before(async () => {
  if (skip) return;
  tmp = mkdtempSync(path.join(os.tmpdir(), 'qalam-backup-'));
  github = await startFakeGithub({ repo: REPO });
  server = await bootServer({ env: { LIBRARY_BACKUP_REPO: REPO, LIBRARY_BACKUP_GITHUB_TOKEN: TOKEN, LIBRARY_BACKUP_KEY: KEY, LIBRARY_GITHUB_API_BASE: github.base } });
  await server.seedUser(ADMIN, 'admin'); await server.seedUser(READER, 'reader');
  plain = await bootServer();
  await plain.seedUser(ADMIN, 'admin');
});
after(async () => {
  for (const item of [server, plain]) if (item) await item.stop();
  if (github) await github.stop();
  if (server && MONGO) { const client = await MongoClient.connect(MONGO); try { await client.db(server.dbName + '_restored').dropDatabase(); } finally { await client.close(); } }
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

test('للمدير وحده: الزائر والقارئ يُرفضان في القراءة والتشغيل', { skip }, async () => {
  const reader = sessionCookie('reader', READER);
  for (const [method, route] of [['GET', '/api/admin/backup'], ['POST', '/api/admin/backup/run']]) {
    assert.equal((await call(server, undefined, method, route)).status, 403);
    assert.equal((await call(server, reader, method, route)).status, 403);
  }
  assert.equal(github.requests.length, 0, 'لم يصل شيء إلى المستودع');
});

test('بلا المتغيرات: الحالة غير مهيّأة بأسماء الناقص فقط، والتشغيل 409', { skip }, async () => {
  const admin = sessionCookie('admin', ADMIN);
  const status = await call(plain, admin, 'GET', '/api/admin/backup');
  assert.equal(status.status, 200); assert.equal(status.body.configured, false);
  assert.deepEqual(status.body.missing, ['LIBRARY_BACKUP_REPO', 'LIBRARY_BACKUP_GITHUB_TOKEN', 'LIBRARY_BACKUP_KEY']);
  const run = await call(plain, admin, 'POST', '/api/admin/backup/run');
  assert.equal(run.status, 409); assert.ok(run.body.error);
});

test('نسخ الآن ثم تمرين الاستعادة: الملف مشفّر، والحالة بلا أسرار، والاستعادة تطابق، والثانية تُرفض', { skip }, async () => {
  const admin = sessionCookie('admin', ADMIN);
  const before = await call(server, admin, 'GET', '/api/admin/backup');
  assert.equal(before.body.configured, true); assert.equal(before.body.stale, false); assert.equal(before.body.at, undefined);
  const run = await call(server, admin, 'POST', '/api/admin/backup/run');
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.ok(run.body.at && run.body.file && run.body.documents >= 2 && !run.body.error);
  for (const secret of [KEY, TOKEN]) assert.ok(!JSON.stringify(run.body).includes(secret), 'الاستجابة لا تحوي سرًّا');
  const file = github.files.get(run.body.file);
  assert.ok(file, 'الملف في المستودع');
  assert.ok(github.requests.every(r => r.auth === `Bearer ${TOKEN}`));
  const dump = openBackup(file.content, KEY);
  assert.ok(dump.collections.libraryUsers.some(u => u.email === ADMIN));
  assert.ok(typeof dump.collections.libraryUsers[0]._id.$oid === 'string');
  assert.equal((await call(server, admin, 'GET', '/api/admin/backup')).body.at, run.body.at);

  const bin = path.join(tmp, 'library-backup-test.bin');
  writeFileSync(bin, file.content);
  const target = server.dbName + '_restored';
  const restore = (key = KEY) => spawnSync(process.execPath, ['tools/restore-library-backup.mjs', bin, '--import', MONGO, target], { cwd: root, env: { ...process.env, LIBRARY_BACKUP_KEY: key }, encoding: 'utf8' });
  const wrong = restore('wrong-key-' + 'w'.repeat(20));
  assert.notEqual(wrong.status, 0, 'مفتاح خاطئ لا يفتح النسخة');
  const done = restore();
  assert.equal(done.status, 0, done.stderr + done.stdout);
  const source = await server.mongo(db => db.collection('libraryUsers').find({}).sort({ email: 1 }).toArray());
  const restored = await server.mongo(async () => { const client = await MongoClient.connect(MONGO); try { return await client.db(target).collection('libraryUsers').find({}).sort({ email: 1 }).toArray(); } finally { await client.close(); } });
  assert.equal(restored.length, source.length);
  assert.ok(restored.every(row => row._id instanceof ObjectId));
  assert.deepEqual(restored.map(row => [String(row._id), row.email, row.role]), source.map(row => [String(row._id), row.email, row.role]));
  const second = restore();
  assert.notEqual(second.status, 0);
  assert.match(second.stderr + second.stdout, /target database is not empty/);
  const count = await (async () => { const client = await MongoClient.connect(MONGO); try { return await client.db(target).collection('libraryUsers').countDocuments(); } finally { await client.close(); } })();
  assert.equal(count, source.length, 'الاستيراد المرفوض لم يُدرج شيئًا');
});

test('فشل الرفع: 502 بحالة فيها السبب، دون كشف سر', { skip }, async () => {
  const admin = sessionCookie('admin', ADMIN);
  github.state.failWith = 500;
  try {
    const run = await call(server, admin, 'POST', '/api/admin/backup/run');
    assert.equal(run.status, 502); assert.ok(run.body.error); assert.equal(run.body.reason, 'github_500');
    assert.equal(run.body.configured, true);
    assert.ok(run.body.failedAt);
    for (const secret of [KEY, TOKEN]) assert.ok(!JSON.stringify(run.body).includes(secret));
  } finally { github.state.failWith = 0; }
});
