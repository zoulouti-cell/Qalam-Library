/* النسخ الاحتياطي المشفّر لقاعدة المكتبة: التشفير، الترميز، الجدولة، الفشل، والتنبيه. بلا Mongo (قاعدة وهمية في الذاكرة) وبمستودع GitHub وهمي. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { startFakeGithub } from './fixtures/fake-github.mjs';
import { Binary, Long, ObjectId } from 'mongodb';
import { alertIfStale, backupConfigured, backupMissing, backupStatus, buildBackup, decode, encode, openBackup, runBackup, sealBackup } from '../src/backup.mjs';

const KEY = 'library-backup-key-' + 'k'.repeat(24), TOKEN = 'ghp_fake_token_' + 'x'.repeat(20), REPO = 'owner/qalam-library-backups';

function fakeDb(collections) {
  const data = new Map(Object.entries(collections));
  return {
    listCollections: () => ({ toArray: async () => [...data.keys()].map(name => ({ name })) }),
    collection: name => ({ find: () => ({ toArray: async () => [...(data.get(name) ?? [])] }) }),
  };
}
function fakeStore(collections) {
  const settings = new Map(), audit = [];
  const set = (doc, fields) => { for (const [path, value] of Object.entries(fields)) { const parts = path.split('.'); let target = doc; for (const part of parts.slice(0, -1)) target = target[part] ??= {}; target[parts.at(-1)] = value; } };
  return {
    db: fakeDb(collections), audit: { insertOne: async entry => { audit.push(entry); } }, auditLog: audit, settings: {
      findOne: async ({ _id }) => settings.get(_id) ?? null,
      updateOne: async ({ _id }, { $set }, { upsert } = {}) => { const doc = settings.get(_id) ?? (upsert ? { _id } : null); if (!doc) return; set(doc, $set); settings.set(_id, doc); },
    },
    raw: settings,
  };
}

let github, base, files, requests;
before(async () => { github = await startFakeGithub({ repo: REPO }); base = github.base; ({ files, requests } = github); });
after(() => github.stop());
const configure = () => { process.env.LIBRARY_BACKUP_REPO = REPO; process.env.LIBRARY_BACKUP_GITHUB_TOKEN = TOKEN; process.env.LIBRARY_BACKUP_KEY = KEY; process.env.LIBRARY_GITHUB_API_BASE = base; };
const unconfigure = () => { for (const name of ['LIBRARY_BACKUP_REPO', 'LIBRARY_BACKUP_GITHUB_TOKEN', 'LIBRARY_BACKUP_KEY', 'LIBRARY_GITHUB_API_BASE']) delete process.env[name]; };

test('التشفير: يُفتح بالمفتاح وحده، ويُرفض العبث وملف المكتب الرقمي', () => {
  const sealed = sealBackup({ hello: 'عالم', n: [1, 2, 3] }, KEY);
  assert.equal(sealed.subarray(0, 5).toString(), 'QLLB1');
  assert.deepEqual(openBackup(sealed, KEY), { hello: 'عالم', n: [1, 2, 3] });
  assert.throws(() => openBackup(sealed, KEY + 'x'));
  const tampered = Buffer.from(sealed); tampered[tampered.length - 1] ^= 1;
  assert.throws(() => openBackup(tampered, KEY));
  const office = Buffer.from(sealed); office.write('QLMB1', 0);
  assert.throws(() => openBackup(office, KEY), /Not a Qalam library backup file/);
  assert.ok(!sealed.toString('latin1').includes('عالم'), 'النص الصريح لا يظهر في الملف');
});

test('الترميز: ObjectId والتواريخ والبيانات الثنائية والأعداد الكبيرة تعود كما كانت', () => {
  const id = new ObjectId(), date = new Date('2026-12-04T10:00:00.000Z'), bytes = randomBytes(300);
  const row = { _id: id, when: date, file: new Binary(bytes), nested: { list: [{ at: date }, 'x', 7, null], big: Long.fromString('9007199254740993') }, text: 'نص' };
  const back = decode(JSON.parse(JSON.stringify(encode(row))));
  assert.ok(back._id instanceof ObjectId && back._id.equals(id));
  assert.equal(back.when.getTime(), date.getTime());
  assert.ok(back.file instanceof Binary && Buffer.from(back.file.buffer.subarray(0, back.file.position)).equals(bytes));
  assert.equal(back.nested.list[0].at.getTime(), date.getTime());
  assert.equal(back.nested.big.toString(), '9007199254740993');
  assert.equal(back.text, 'نص');
  assert.throws(() => encode({ weird: { _bsontype: 'Timestamp' } }), /unsupported_bson_type_Timestamp/);
});

test('الحجم: تُسقط أصول المستخدمين وحدها عند التجاوز، ويفشل إن بقيت كبيرة', async () => {
  const db = fakeDb({ managedContent: [{ _id: 1, title: 'ع' }], contributionFiles: [{ _id: 2, data: new Binary(randomBytes(30_000)) }], 'system.views': [{ _id: 3 }] });
  const full = await buildBackup(db, KEY);
  assert.deepEqual(full.partial, []);
  assert.deepEqual(Object.keys(full.dump.collections).sort(), ['contributionFiles', 'managedContent'], 'مجموعات النظام لا تُنسخ');
  const partial = await buildBackup(db, KEY, 5_000);
  assert.deepEqual(partial.partial, ['contributionFiles']);
  assert.deepEqual(Object.keys(partial.dump.collections), ['managedContent']);
  await assert.rejects(buildBackup(db, KEY, 10), /backup_too_large/);
});

test('بلا المتغيرات الثلاثة لا يحدث شيء، وتُذكر الأسماء الناقصة فقط', async () => {
  unconfigure();
  const store = fakeStore({ managedContent: [{ _id: 1 }] });
  assert.equal(backupConfigured(), false);
  assert.deepEqual(await runBackup(store, { force: true }), { skipped: 'not_configured' });
  assert.equal(requests.length, 0);
  process.env.LIBRARY_BACKUP_KEY = 'short';
  assert.equal(backupConfigured(), false, 'مفتاح أقصر من 16 حرفًا لا يكفي');
  const status = await backupStatus(store);
  assert.deepEqual(status.missing, ['LIBRARY_BACKUP_REPO', 'LIBRARY_BACKUP_GITHUB_TOKEN']);
  assert.equal(status.stale, false);
  unconfigure();
  assert.deepEqual(backupMissing(), ['LIBRARY_BACKUP_REPO', 'LIBRARY_BACKUP_GITHUB_TOKEN', 'LIBRARY_BACKUP_KEY']);
});

test('نسخة كاملة: ملف الأسبوع المشفّر في المستودع، والحالة بلا أسرار، ولا تتكرر قبل 23 ساعة', async () => {
  configure(); requests.length = 0; files.clear();
  const id = new ObjectId();
  const store = fakeStore({ libraryUsers: [{ _id: id, email: 'a@example.com', passwordHash: 'h', createdAt: new Date('2026-01-01T00:00:00Z') }], managedContent: [{ _id: 'd1', title: 'وثيقة', body: 'نص طويل '.repeat(50) }] });
  const result = await runBackup(store, { actor: 'tester' });
  const file = `library-backup-${new Date().getUTCDay() + 1}.bin`;
  assert.equal(result.file, file); assert.equal(result.documents, 2); assert.equal(result.collections, 2); assert.equal(result.error, null);
  assert.ok(requests.every(r => r.auth === `Bearer ${TOKEN}`));
  const dump = openBackup(files.get(file).content, KEY);
  assert.equal(dump.app, 'qalam-library'); assert.deepEqual(dump.collections.libraryUsers[0]._id, { $oid: String(id) });
  assert.equal(dump.collections.libraryUsers[0].email, 'a@example.com');
  const status = await backupStatus(store);
  assert.equal(status.configured, true); assert.equal(status.stale, false); assert.deepEqual(status.missing, []);
  const serialized = JSON.stringify(status);
  for (const secret of [KEY, TOKEN]) assert.ok(!serialized.includes(secret), 'الحالة لا تحوي سرًّا');
  assert.equal(store.auditLog.at(-1).action, 'library_backup_completed'); assert.equal(store.auditLog.at(-1).actor, 'tester');
  const again = await runBackup(store);
  assert.equal(again.skipped, 'recent');
  const putsBefore = requests.filter(r => r.method === 'PUT').length;
  const forced = await runBackup(store, { force: true });
  assert.equal(forced.file, file);
  const puts = requests.filter(r => r.method === 'PUT');
  assert.equal(puts.length, putsBefore + 1);
  assert.ok(puts.at(-1).body.sha, 'الكتابة فوق ملف اليوم نفسه تحمل sha السابق');
});

test('الفشل: يُسجَّل في الحالة دون فقدان آخر نجاح، ثم تتقادم الحالة وينبَّه المالك مرة كل 24 ساعة', async () => {
  configure(); files.clear(); requests.length = 0; github.state.failWith = 0;
  const store = fakeStore({ managedContent: [{ _id: 1 }] });
  const ok = await runBackup(store, { force: true });
  github.state.failWith = 500;
  await assert.rejects(runBackup(store, { force: true }), /github_500/);
  github.state.failWith = 0;
  const status = await backupStatus(store);
  assert.equal(status.at, ok.at, 'آخر نجاح محفوظ');
  assert.equal(status.error, 'github_500'); assert.ok(status.failedAt);
  assert.equal(status.stale, false, 'فشل حديث بعد نجاح حديث ليس تقادمًا بعد');
  assert.equal(store.auditLog.at(-1).action, 'library_backup_failed');
  const later = Date.now() + 49 * 3_600_000;
  assert.equal((await backupStatus(store, later)).stale, true);
  const sent = [];
  const send = async (subject, text) => { sent.push({ subject, text }); return true; };
  assert.equal(await alertIfStale(store, send, later), true);
  assert.equal(await alertIfStale(store, send, later + 3_600_000), false, 'لا تكرار خلال 24 ساعة');
  assert.equal(await alertIfStale(store, send, later + 25 * 3_600_000), true);
  assert.equal(sent.length, 2);
  for (const mail of sent) for (const secret of [KEY, TOKEN]) assert.ok(!mail.text.includes(secret));
  assert.equal(await alertIfStale(fakeStore({}), send), false, 'لا تنبيه حين لا تقادم');
  const fresh = await runBackup(store, { force: true });
  assert.equal((await backupStatus(store)).alertedAt, undefined, 'النجاح يمسح حالة التنبيه');
  assert.equal(fresh.error, null);
});

test('إعدادها ثم فشلها قبل أي نجاح يُعدّ تقادمًا', async () => {
  configure(); github.state.failWith = 500;
  const store = fakeStore({ managedContent: [{ _id: 1 }] });
  await assert.rejects(runBackup(store, { force: true }));
  github.state.failWith = 0;
  const status = await backupStatus(store);
  assert.equal(status.at, undefined); assert.equal(status.stale, true);
  unconfigure();
});
