// نسخ احتياطي يومي مشفّر لقاعدة المكتبة (MongoDB Atlas المجاني لا يحتفظ بنسخ).
//
// تُصدَّر كل المجموعات (إلا ما يبدأ بـ system.) ثم تُضغط (gzip) وتُشفَّر (AES-256-GCM بمفتاح LIBRARY_BACKUP_KEY) وتُكتب في
// مستودع GitHub خاص (LIBRARY_BACKUP_REPO، بالرمز LIBRARY_BACKUP_GITHUB_TOKEN). تبقى سبعة ملفات فقط، واحد لكل يوم من الأسبوع
// (library-backup-1.bin … -7.bin) يُستبدل بعد أسبوع، فيبقى التخزين محدودًا. بلا المفتاح لا يُقرأ شيء؛ tools/restore-library-backup.mjs يفكّ الملف.
//
// المفتاح منفصل عن LIBRARY_SESSION_SECRET وعن مفتاح نسخة المكتب الرقمي (أصل اشتقاق مختلف وخاتم مختلف: QLLB1).
// تعمل من الخادم كل ساعة (تُستحق النسخة بعد 23 ساعة)، وعند الطلب من لوحة الإدارة:
//   GET /api/admin/backup (الحالة) · POST /api/admin/backup/run (نسخ الآن)
//
// ملاحظة: الأسرار المخزَّنة في القاعدة (ربط Drive مثلًا) مشفّرة بمفتاح LIBRARY_SESSION_SECRET؛ تُقرأ بعد الاستعادة بشرط
// أن يبقى المفتاح نفسه.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { ObjectId, Binary, Long, Decimal128 } from 'mongodb';

const MAGIC = 'QLLB1';
const MAX_BYTES = 90 * 1024 * 1024; // حد GitHub لملف عبر واجهة contents هو 100MB
const DUE_MS = 23 * 3_600_000;
export const STALE_MS = 48 * 3_600_000;
const OPTIONAL_LARGE = ['contributionFiles']; // أصول المستخدمين: تُسقَط وحدها (مع تسجيل ذلك) إن تجاوزت النسخة الحد
const env = name => String(process.env[name] || '').trim();

export const backupConfigured = () => Boolean(env('LIBRARY_BACKUP_REPO') && env('LIBRARY_BACKUP_GITHUB_TOKEN') && env('LIBRARY_BACKUP_KEY').length >= 16);
export const backupMissing = () => ['LIBRARY_BACKUP_REPO', 'LIBRARY_BACKUP_GITHUB_TOKEN', 'LIBRARY_BACKUP_KEY'].filter(name => !env(name));
const key = secret => createHash('sha256').update(`qalam-library-backup:${secret}`).digest();

export function sealBackup(object, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(object), 'utf8'))), cipher.final()]);
  return Buffer.concat([Buffer.from(MAGIC), iv, cipher.getAuthTag(), body]);
}

export function openBackup(buffer, secret) {
  if (buffer.subarray(0, 5).toString() !== MAGIC) throw new Error('Not a Qalam library backup file.');
  const decipher = createDecipheriv('aes-256-gcm', key(secret), buffer.subarray(5, 17));
  decipher.setAuthTag(buffer.subarray(17, 33));
  return JSON.parse(gunzipSync(Buffer.concat([decipher.update(buffer.subarray(33)), decipher.final()])).toString('utf8'));
}

/** JSON موسّع يكفي لاستعادة ObjectId والتواريخ والبيانات الثنائية والأعداد الكبيرة. نوع BSON مجهول يوقف النسخ (لا يُفسَد صامتًا). */
export function encode(value) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return { $date: value.toISOString() };
  const type = value._bsontype;
  if (type === 'ObjectId' || type === 'ObjectID') return { $oid: String(value) };
  if (type === 'Binary') return { $binary: Buffer.from(value.buffer.subarray(0, value.position ?? value.buffer.length)).toString('base64') };
  if (Buffer.isBuffer(value)) return { $binary: value.toString('base64') };
  if (type === 'Long') return { $long: value.toString() };
  if (type === 'Decimal128') return { $decimal: value.toString() };
  if (type) throw new Error(`unsupported_bson_type_${type}`);
  if (Array.isArray(value)) return value.map(encode);
  return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, encode(entry)]));
}

export function decode(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(decode);
  const only = field => Object.keys(value).length === 1 && typeof value[field] === 'string';
  if (only('$oid')) return new ObjectId(value.$oid);
  if (only('$date')) return new Date(value.$date);
  if (only('$binary')) return new Binary(Buffer.from(value.$binary, 'base64'));
  if (only('$long')) return Long.fromString(value.$long);
  if (only('$decimal')) return Decimal128.fromString(value.$decimal);
  return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, decode(entry)]));
}

async function github(path, init = {}) {
  const response = await fetch(`${env('LIBRARY_GITHUB_API_BASE') || 'https://api.github.com'}/repos/${env('LIBRARY_BACKUP_REPO')}/contents/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env('LIBRARY_BACKUP_GITHUB_TOKEN')}`, accept: 'application/vnd.github+json', 'user-agent': 'qalam-library-backup', ...(init.headers || {}) },
    signal: AbortSignal.timeout(60_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 404) throw Object.assign(new Error(`github_${response.status}`), { status: response.status });
  return response.status === 404 ? null : data;
}

async function collectDump(db, skip) {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map(entry => entry.name).filter(name => !name.startsWith('system.') && !skip.includes(name)).sort();
  const dump = { app: 'qalam-library', kind: 'library-backup', version: 1, createdAt: new Date().toISOString(), collections: {} };
  let documents = 0;
  for (const name of names) {
    const rows = await db.collection(name).find({}).toArray();
    dump.collections[name] = rows.map(encode);
    documents += rows.length;
  }
  return { dump, documents, collections: names.length };
}

/** يبني الملف المشفّر؛ إن تجاوز الحد أُسقطت أصول المستخدمين وحدها (وتُسجَّل في partial)، وإن بقي كبيرًا رمى backup_too_large. */
export async function buildBackup(db, secret, maxBytes = MAX_BYTES) {
  let skip = [], built = await collectDump(db, skip), sealed = sealBackup(built.dump, secret);
  if (sealed.length > maxBytes) {
    skip = OPTIONAL_LARGE;
    built = await collectDump(db, skip);
    sealed = sealBackup(built.dump, secret);
    if (sealed.length > maxBytes) throw new Error('backup_too_large');
  }
  return { sealed, dump: built.dump, documents: built.documents, collections: built.collections, partial: skip };
}

let running = null;

/**
 * يأخذ نسخة إن حلّ موعدها (أو بالقوة). `store` هو مخزن الإدارة (connectAdminStore). الحالة تُحفظ في librarySettings/_id:'backup'.
 * يعيد { skipped } أو قيمة الحالة الجديدة، ويرمي عند الفشل (بعد تسجيله في الحالة).
 */
export function runBackup(store, { force = false, actor = 'scheduler' } = {}) {
  if (running) return running;
  running = (async () => {
    if (!backupConfigured()) return { skipped: 'not_configured' };
    const last = (await store.settings.findOne({ _id: 'backup' }))?.value || {};
    if (!force && last.at && Date.now() - new Date(last.at).getTime() < DUE_MS) return { skipped: 'recent', last };
    try {
      const { sealed, dump, documents, collections, partial: skip } = await buildBackup(store.db, env('LIBRARY_BACKUP_KEY'));
      const file = `library-backup-${new Date().getUTCDay() + 1}.bin`;
      const existing = await github(file);
      await github(file, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: `Qalam library backup ${dump.createdAt.slice(0, 10)}`, content: sealed.toString('base64'), ...(existing?.sha ? { sha: existing.sha } : {}) }) });
      const value = { at: dump.createdAt, file, bytes: sealed.length, documents, collections, ...(skip.length ? { partial: skip } : {}), error: null };
      await store.settings.updateOne({ _id: 'backup' }, { $set: { value, updatedAt: new Date() } }, { upsert: true });
      await store.audit?.insertOne({ actor, action: 'library_backup_completed', target: 'library', details: { file, bytes: sealed.length, documents, ...(skip.length ? { partial: skip } : {}) }, createdAt: new Date() }).catch(() => {});
      return value;
    } catch (error) {
      const value = { ...last, error: String(error.message || 'failed').slice(0, 80), failedAt: new Date().toISOString() };
      await store.settings.updateOne({ _id: 'backup' }, { $set: { value, updatedAt: new Date() } }, { upsert: true }).catch(() => {});
      await store.audit?.insertOne({ actor, action: 'library_backup_failed', target: 'library', details: { error: value.error }, createdAt: new Date() }).catch(() => {});
      throw error;
    }
  })().finally(() => { running = null; });
  return running;
}

/** الحالة للوحة الإدارة: لا أسرار فيها، ومتغيرات البيئة الناقصة بأسمائها فقط. `stale`: مضى أكثر من 48 ساعة دون نجاح (أو فشل منذ الإعداد دون أي نجاح). */
export async function backupStatus(store, now = Date.now()) {
  const value = (await store.settings.findOne({ _id: 'backup' }))?.value || {};
  const configured = backupConfigured();
  const ageMs = value.at ? now - new Date(value.at).getTime() : null;
  const stale = configured && ((ageMs !== null && ageMs > STALE_MS) || (ageMs === null && Boolean(value.error)));
  return { configured, missing: backupMissing(), repo: env('LIBRARY_BACKUP_REPO') || null, ...value, ageHours: ageMs === null ? null : Math.floor(ageMs / 3_600_000), stale, running: Boolean(running) };
}

/**
 * يُستدعى كل ساعة بعد محاولة النسخ: إن تقادمت النسخة يُرسَل تنبيه واحد للمالك كل 24 ساعة على الأكثر (`alertedAt` في الحالة نفسها).
 * `send(subject, text)` تعيد true إن أُرسل. لا أسرار في النص.
 */
export async function alertIfStale(store, send, now = Date.now()) {
  const status = await backupStatus(store, now);
  if (!status.stale) return false;
  const saved = (await store.settings.findOne({ _id: 'backup' }))?.value || {};
  if (saved.alertedAt && now - new Date(saved.alertedAt).getTime() < 24 * 3_600_000) return false;
  const since = status.ageHours === null ? 'منذ إعدادها' : `منذ نحو ${status.ageHours} ساعة`;
  const sent = await send('تنبيه: لم تنجح النسخة الاحتياطية لقاعدة المكتبة', `لم تنجح النسخة الاحتياطية المشفّرة لقاعدة المكتبة ${since}.\nافتح لوحة إدارة المكتبة ← «النسخ الاحتياطي» لرؤية السبب، ثم اضغط «نسخ الآن». السبب الأخير: ${status.error || 'غير مسجّل'}.`);
  if (sent) await store.settings.updateOne({ _id: 'backup' }, { $set: { 'value.alertedAt': new Date(now).toISOString() } });
  return Boolean(sent);
}
