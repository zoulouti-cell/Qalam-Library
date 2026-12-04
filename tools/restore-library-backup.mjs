// يفتح نسخة احتياطية لقاعدة المكتبة (library-backup-N.bin من مستودع النسخ).
//
//   LIBRARY_BACKUP_KEY=… node tools/restore-library-backup.mjs library-backup-3.bin              → يكتب library-backup-3.json
//   LIBRARY_BACKUP_KEY=… node tools/restore-library-backup.mjs library-backup-3.bin --import "mongodb+srv://…" [database]
//     يستورد كل المجموعات إلى قاعدة فارغة (يرفض إن كانت أي مجموعة من النسخة تحوي وثائق، قبل أي إدراج).
//
// بعد الاستيراد شغّل خادم المكتبة على هذه القاعدة (MONGODB_DB): يعيد إنشاء الفهارس عند الإقلاع. وللأسرار المخزَّنة (ربط Drive)
// لا بد أن يكون LIBRARY_SESSION_SECRET هو نفسه الذي كان وقت النسخ.

import { readFile, writeFile } from 'node:fs/promises';
import { MongoClient } from 'mongodb';
import { decode, openBackup } from '../src/backup.mjs';

const [file, flag, uri, databaseName = 'qalam_library'] = process.argv.slice(2);
if (!file || !process.env.LIBRARY_BACKUP_KEY) {
  console.error('Usage: LIBRARY_BACKUP_KEY=… node tools/restore-library-backup.mjs <file.bin> [--import <mongodb-uri> [database]]');
  process.exit(1);
}
const dump = openBackup(await readFile(file), process.env.LIBRARY_BACKUP_KEY);
console.log(`Library backup of ${dump.createdAt}: ${Object.keys(dump.collections).length} collections.`);

if (flag !== '--import') {
  const out = file.replace(/\.bin$/, '') + '.json';
  await writeFile(out, JSON.stringify(dump, null, 2));
  console.log(`Written ${out}`);
} else {
  if (!uri) { console.error('--import needs a MongoDB URI.'); process.exit(1); }
  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = client.db(databaseName);
    /* أي وثيقة موجودة في مجموعة من النسخة تكفي للرفض (قاعدة فيها مستخدمون دون محتوى لا تُكتب فوقها نصف كتابة) */
    for (const name of Object.keys(dump.collections)) {
      if (await db.collection(name).estimatedDocumentCount() > 0) throw new Error(`The target database is not empty (${name} already holds documents): import into an empty database only.`);
    }
    for (const [name, rows] of Object.entries(dump.collections)) {
      if (rows.length) await db.collection(name).insertMany(rows.map(decode));
      console.log(`${name}: ${rows.length}`);
    }
  } finally {
    await client.close();
  }
  console.log('Imported. Start the library on this database: it recreates its indexes on start.');
}
