/* صفحة عربية هادئة تُعرض بدل رد الخطأ الخام عندما يفتح القارئ أصلاً غير موجود من المتصفح.
   الاستدعاءات البرمجية (التطبيق وغيره) تبقى تتلقى الرد التقني JSON كما كان. */

const ORIGINAL_PATHS = new Set(['/api/drive/document', '/api/drive/document-source', '/api/drive/file', '/api/original']);
const PAGE_DESTINATIONS = new Set(['document', 'iframe', 'frame']);

/** هل هذا الطلب تصفّح مباشر (نافذة أو إطار) لمسار يخدم الأصول؟ */
export function isOriginalNavigation(req) {
  if (!req || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  let pathname = '';
  try { pathname = new URL(req.url || '', 'http://library.local').pathname; } catch { return false; }
  if (!ORIGINAL_PATHS.has(pathname)) return false;
  const headers = req.headers || {};
  const destination = String(headers['sec-fetch-dest'] || '').toLowerCase();
  if (destination) return PAGE_DESTINATIONS.has(destination);
  const accept = String(headers.accept || '');
  return /text\/html/.test(accept) && !/json/.test(accept);
}

function noticeText(status) {
  if (status === 404) return { title: 'الأصل غير متوفر حاليًا', text: 'لم نعثر على ملف الأصل لهذا القرار. قد يكون غير مرفوع بعد، أو غير متوفر لدى المصدر نفسه.' };
  if (status === 403) return { title: 'الأصل قيد المراجعة الإدارية', text: 'سيظهر هذا الأصل للقراء بعد انتهاء مراجعته.' };
  return { title: 'تعذّر فتح الأصل الآن', text: 'حدث عطل مؤقت أثناء فتح الأصل. أعيدوا المحاولة بعد لحظات.' };
}

export function originalNoticePage(status) {
  const { title, text } = noticeText(Number(status));
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#143e34"><meta name="robots" content="noindex"><link rel="icon" href="/assets/qaf-favicon.svg"><link rel="stylesheet" href="/tokens.css"><title>${title} — المكتبة الرقمية</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--q-bg);color:var(--q-ink);font-family:var(--q-font-ui)}
.original-notice{box-sizing:border-box;width:min(92vw,30rem);padding:2rem 1.6rem;text-align:center;background:var(--q-surface);border:1px solid var(--q-line);border-top:3px solid var(--q-gold);border-radius:12px}
.original-notice img{height:2.6rem;margin-bottom:1rem}
.original-notice h1{margin:0 0 .6rem;font:700 1.25rem/1.5 var(--q-font-display);color:var(--q-ink-strong)}
.original-notice p{margin:0 0 1.4rem;line-height:1.9;color:var(--q-muted)}
.original-notice a{display:inline-block;padding:.55rem 1.3rem;border-radius:8px;background:var(--q-brand);color:#fff;text-decoration:none;font-weight:700}
.original-notice a:focus-visible{outline:2px solid var(--q-gold);outline-offset:3px}
</style></head><body><main class="original-notice"><img src="/assets/logo-word-ar.png" alt="قلم"><h1>${title}</h1><p>${text}</p><a href="/">العودة إلى المكتبة</a></main></body></html>`;
}
