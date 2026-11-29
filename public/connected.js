/*
 * المكتبة المترابطة (فوق قارئ app.js عبر qalamBridge):
 * - الإحالات روابط: «الفصل 230 من ق.ل.ع» داخل أي نص تفتح الفصل نفسه.
 * - النص المذيَّل: تحت كل فصل من القوانين الأساسية زر «اجتهاد (ن)» بالقرارات التي أحالت عليه.
 * - مقارنة نسختين: زر «قارن» على كل فصل، يعرض نصه بجانب فصل من نص آخر، المضاف والمحذوف ظاهران.
 * - «أضِف إلى ملف»: يرسل الوثيقة (أو المقطع المحدد) إلى ملف في مكتب المستخدم على منصة قلم.
 * - ملفات البحث: يجمع المشترك نصوصاً ومقاطع مع ملاحظاته، ويصدّرها Word أو PDF.
 */
(() => {
  const bridge = () => window.qalamBridge;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = async url => { const r = await fetch(url, { credentials: 'same-origin' }); if (!r.ok) throw new Error('تعذر الطلب.'); return r.json(); };
  const OFFICE = 'https://qalam-office.onrender.com';
  const state = { lawKey: '', lawTitle: '' };
  const post = async (url, body) => { const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data.error || 'تعذر الحفظ.'); return data; };

  /* «الفصل 230 من ق.ل.ع» / «المادة 204 من القانون رقم 58.25» / «الفصلين 38 و39 من قانون المسطرة المدنية» */
  const REF = /(?:ال)?(?:فصل|فصلين|فصول|مادة|مادتين|مواد)\s+[0-9٠-٩]{1,4}(?:[-–][0-9٠-٩]{1,3})?(?:\s*(?:و|،|,)\s*[0-9٠-٩]{1,4})*\s+(?:من|في)\s+(?:ال)?(?:قانون|ظهير|مدونة|مجموعة)?\s*(?:رقم\s*)?(?:[0-9]{1,3}\.[0-9]{2}|ق\s*\.?\s*[لمج]\s*\.?\s*[عمج]?\s*\.?|م\s*\.?\s*[أاتشح]\s*\.?\s*(?:ع\.?)?|الالتزامات والعقود|المسطرة المدنية|المسطرة الجنائية|القانون الجنائي|الجنائي|الأسرة|التجارة|الشغل|الحقوق العينية|السير|التحفيظ العقاري|الدستور|المحاماة)/gu;

  function linkify(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement?.closest('a,button,mark,.ref-link') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const nodes = [];
    while (walker.nextNode()) if (REF.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode), (REF.lastIndex = 0);
    for (const node of nodes) {
      const text = node.nodeValue; REF.lastIndex = 0;
      const frag = document.createDocumentFragment(); let last = 0, m;
      while ((m = REF.exec(text))) {
        frag.append(text.slice(last, m.index));
        const a = document.createElement('a'); a.href = '#'; a.className = 'ref-link'; a.dataset.ref = m[0]; a.textContent = m[0]; a.title = 'افتح الفصل في نصه';
        frag.append(a); last = m.index + m[0].length;
      }
      frag.append(text.slice(last)); node.replaceWith(frag);
    }
  }

  async function openRef(text) {
    try {
      const r = await get('/api/refs/resolve?text=' + encodeURIComponent(text));
      if (r.id) { bridge().openDocument(r.id, r.needle || ''); if (r.repealed) bridge().toast('نص منسوخ: ' + r.repealed.note); }
      else bridge().toast('هذا القانون غير متاح بعد في المكتبة.');
    } catch { bridge().toast('تعذر فتح الإحالة.'); }
  }

  const headingNumber = el => (String(el.textContent).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/^\s*(?:ال)?(?:فصل|مادة|ماده)\s+(\d{1,4}(?:[-–]\d{1,3})?)/u) || [])[1]?.replace('–', '-');

  async function annotate(body, doc) {
    const heads = [...body.querySelectorAll('h3')].filter(h => headingNumber(h) && !h.querySelector('.article-tools'));
    if (!heads.length) return;
    let data = { articles: {} };
    if (doc.type === 'national') { try { data = await get('/api/refs/annotations?doc=' + encodeURIComponent(doc.id)); } catch { /* بلا اجتهاد */ } }
    if (bridge().state.document?.id !== doc.id) return;
    for (const h of heads) {
      const n = headingNumber(h), list = data.articles?.[n] || [];
      const tools = document.createElement('span'); tools.className = 'article-tools';
      tools.innerHTML = (list.length ? '<button type="button" class="article-tool" data-annot="' + esc(n) + '">اجتهاد (' + list.length + ')</button>' : '') + '<button type="button" class="article-tool" data-compare="' + esc(n) + '">قارن</button>';
      h.append(tools);
    }
    if (data.repealed && !body.querySelector('.repealed-banner')) {
      const banner = document.createElement('p'); banner.className = 'repealed-banner';
      banner.innerHTML = '⚠️ ' + esc(data.repealed.note) + (data.repealed.replacedById ? ' <a href="#" data-open-doc="' + esc(data.repealed.replacedById) + '">افتح القانون الجديد</a>' : '');
      body.prepend(banner);
    }
    body._annotations = data.articles || {};
    state.lawKey = data.lawKey || ''; state.lawTitle = doc.title || '';
  }

  function showAnnotations(button) {
    const n = button.dataset.annot, list = button.closest('#readerBody')?._annotations?.[n] || [];
    let box = button.parentElement.nextElementSibling;
    if (box?.classList.contains('article-annotations')) { box.remove(); return; }
    box = document.createElement('div'); box.className = 'article-annotations';
    box.innerHTML = '<p>قرارات أحالت على هذا الفصل (الأحدث أولاً):</p><ul>' + list.map(d => '<li><a href="#" data-open-doc="' + esc(d.id) + '">' + esc(d.title) + '</a></li>').join('') + '</ul>';
    button.parentElement.after(box);
  }

  /* ---------- المقارنة ---------- */
  function words(s) { return String(s).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean); }
  function diff(a, b) {
    const A = words(a), B = words(b), n = A.length, m = B.length;
    if (n * m > 4e6) return [{ op: 'del', w: A.join(' ') }, { op: 'add', w: B.join(' ') }];
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0, j = 0;
    while (i < n && j < m) { if (A[i] === B[j]) { out.push({ op: 'eq', w: A[i] }); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push({ op: 'del', w: A[i++] }); else out.push({ op: 'add', w: B[j++] }); }
    while (i < n) out.push({ op: 'del', w: A[i++] }); while (j < m) out.push({ op: 'add', w: B[j++] });
    return out;
  }
  const render = parts => parts.map(p => p.op === 'eq' ? esc(p.w) : '<' + (p.op === 'add' ? 'ins' : 'del') + '>' + esc(p.w) + '</' + (p.op === 'add' ? 'ins' : 'del') + '>').join(' ');

  function compareDialog() {
    let d = document.getElementById('compareDialog');
    if (d) return d;
    d = document.createElement('dialog'); d.id = 'compareDialog'; d.className = 'compare-dialog';
    d.innerHTML = '<form method="dialog" class="compare-head"><strong>مقارنة نسختين</strong><button class="icon-button" aria-label="إغلاق">×</button></form>' +
      '<div class="compare-pick"><label>النص الآخر <input id="cmpQuery" type="search" placeholder="اكتب اسم القانون، مثل: المسطرة المدنية"></label><select id="cmpDoc"></select><label>رقم الفصل/المادة <input id="cmpN" inputmode="numeric" size="5"></label><button type="button" id="cmpGo" class="primary-button">قارن</button></div>' +
      '<p class="compare-legend"><ins>مضاف</ins> <del>محذوف</del> — النص الأول هو الذي تقرؤه.</p><div id="cmpOut" class="compare-out"></div>';
    document.body.append(d);
    let timer;
    d.querySelector('#cmpQuery').addEventListener('input', e => { clearTimeout(timer); timer = setTimeout(() => fill(e.target.value), 300); });
    d.querySelector('#cmpGo').addEventListener('click', run);
    return d;
  }
  async function fill(q, preset = []) {
    const sel = document.getElementById('cmpDoc'); const opts = [...preset];
    if (q && q.trim().length > 2) { try { const r = await get('/api/search?scope=legislation&limit=8&q=' + encodeURIComponent(q)); for (const x of r.results || []) if (!opts.some(o => o.id === x.id)) opts.push({ id: x.id, title: x.title }); } catch { /* بلا نتائج */ } }
    sel.innerHTML = opts.map(o => '<option value="' + esc(o.id) + '">' + esc(o.title) + '</option>').join('') || '<option value="">لا نتائج</option>';
  }
  let compareFrom = null;
  async function openCompare(n) {
    const doc = bridge().state.document; if (!doc) return;
    compareFrom = { id: doc.id, n }; const d = compareDialog();
    document.getElementById('cmpN').value = n; document.getElementById('cmpOut').innerHTML = '';
    const preset = [];
    if (doc.supersededBy) preset.push({ id: doc.supersededBy, title: doc.supersededByTitle || 'النص الجديد' });
    if (/58\.25/.test(doc.lawNumber || doc.title || '')) { try { const r = await get('/api/refs/resolve?text=' + encodeURIComponent('الفصل 1 من قانون المسطرة المدنية')); if (r.id && r.id !== doc.id) preset.push({ id: r.id, title: (r.title || 'المسطرة المدنية') + ' (ظهير 1974)' }); } catch { /* تجاهل */ } }
    await fill('', preset); d.showModal();
  }
  async function run() {
    const out = document.getElementById('cmpOut'), other = document.getElementById('cmpDoc').value, n2 = document.getElementById('cmpN').value.trim();
    if (!compareFrom || !other || !n2) { out.textContent = 'اختر النص الآخر ورقم الفصل.'; return; }
    out.textContent = 'جارٍ المقارنة…';
    try {
      const [a, b] = await Promise.all([get('/api/refs/article?doc=' + encodeURIComponent(compareFrom.id) + '&n=' + encodeURIComponent(compareFrom.n)), get('/api/refs/article?doc=' + encodeURIComponent(other) + '&n=' + encodeURIComponent(n2))]);
      if (!a.text || !b.text) { out.textContent = !a.text ? 'لم يُعثر على الفصل في النص الأول.' : 'لم يُعثر على الفصل ' + n2 + ' في النص الآخر.'; return; }
      out.innerHTML = '<div class="compare-cols"><section><h4>' + esc(a.title) + ' — ' + esc(a.n) + '</h4><p>' + esc(a.text) + '</p></section><section><h4>' + esc(b.title) + ' — ' + esc(b.n) + '</h4><p>' + esc(b.text) + '</p></section></div><h4>الفروق</h4><p class="compare-diff">' + render(diff(a.text, b.text)) + '</p>';
    } catch { out.textContent = 'تعذرت المقارنة.'; }
  }

  /* أيقونات خطية بنمط أيقونات الرأس الأخرى (خط 1.7، تلوّن بلون الزر)، بدل رموز الإيموجي الملوّنة */
  const lineIcon = paths => '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  const ICON = {
    addToCase: lineIcon('<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>'),
    follow: lineIcon('<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>'),
    folder: lineIcon('<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'),
  };

  /* ---------- «أضِف إلى ملف» في منصة قلم ---------- */
  function addToCase() {
    const doc = bridge().state.document; if (!doc) return;
    const quote = String(window.getSelection?.() || '').trim().slice(0, 1500);
    const params = new URLSearchParams({ libraryDoc: doc.id }); if (quote) params.set('quote', quote);
    window.open(OFFICE + '/app/#/cases?' + params.toString(), '_blank', 'noopener');
  }
  function ensureAddButton() {
    const tools = document.querySelector('#reader .reader-header-tools');
    if (!tools || document.getElementById('readerAddToCase')) return;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'readerAddToCase'; b.className = 'icon-button reader-add-case';
    b.title = 'أضِف هذه الوثيقة (أو المقطع المحدد) إلى ملف في مكتبك على منصة قلم'; b.setAttribute('aria-label', b.title); b.innerHTML = ICON.addToCase;
    b.addEventListener('click', addToCase); tools.append(b);
  }

  /* ---------- المتابعة: بريد مجمّع بما يُنشر عن قانون أو موضوع ---------- */
  async function openFollows() {
    let d = document.getElementById('followsDialog');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'followsDialog'; d.className = 'compare-dialog follows-dialog';
      d.innerHTML = '<form method="dialog" class="compare-head"><strong>المتابعة</strong><button class="icon-button" aria-label="إغلاق">×</button></form><p class="compare-legend">يصلكم بريد واحد مجمّع كلما نشر راصد المكتبة جديداً يخص ما تتابعونه.</p><div id="followLaw"></div><div class="compare-pick"><label>أو موضوعاً <input id="followTopic" type="text" placeholder="مثل: التطليق للشقاق"></label><button type="button" id="followTopicAdd" class="primary-button">تابِع</button></div><ul id="followList" class="follows-list"></ul><p id="followMsg" class="compare-legend"></p>';
      document.body.append(d);
      d.querySelector('#followTopicAdd').addEventListener('click', async () => { const q = d.querySelector('#followTopic').value.trim(); if (!q) return; await save({ type: 'topic', q }); d.querySelector('#followTopic').value = ''; });
    }
    const list = d.querySelector('#followList'), msg = d.querySelector('#followMsg'), law = d.querySelector('#followLaw');
    const draw = data => {
      const follows = data.follows || [];
      const followed = follows.some(f => f.id === 'law:' + state.lawKey);
      law.innerHTML = state.lawKey ? '<button type="button" class="primary-button" data-follow-law>' + (followed ? 'تتابعون هذا القانون ✓' : 'تابِع هذا القانون: ' + esc(state.lawTitle)) + '</button>' : '';
      list.innerHTML = follows.map(f => '<li>' + esc(f.title || f.q || f.key) + ' <button type="button" class="article-tool" data-unfollow="' + esc(f.id) + '">إلغاء</button></li>').join('') || '<li class="muted">لا متابعات بعد.</li>';
      msg.textContent = data.mail === false ? 'خدمة البريد غير مهيأة حالياً؛ تُحفظ المتابعات وتُرسل حين تُهيأ.' : '';
    };
    const save = async body => { try { draw(await post('/api/follows', body)); } catch (e) { msg.textContent = e.message; } };
    d.onclick = async e => {
      if (e.target.closest('[data-follow-law]') && state.lawKey) await save({ type: 'law', key: state.lawKey, title: state.lawTitle });
      const un = e.target.closest('[data-unfollow]'); if (un) { try { draw(await post('/api/follows/remove', { id: un.dataset.unfollow })); } catch (err) { msg.textContent = err.message; } }
    };
    try { draw(await get('/api/follows')); } catch { msg.textContent = 'المتابعة متاحة للحسابات الشخصية بعد الدخول.'; list.innerHTML = ''; law.innerHTML = ''; }
    d.showModal();
  }
  function ensureFollowButton() {
    const tools = document.querySelector('#reader .reader-header-tools');
    if (!tools || document.getElementById('readerFollow')) return;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'readerFollow'; b.className = 'icon-button reader-add-case';
    b.title = 'تابِع هذا القانون أو موضوعاً، ويصلكم بريد بكل جديد يخصه'; b.setAttribute('aria-label', b.title); b.innerHTML = ICON.follow;
    b.addEventListener('click', openFollows); tools.append(b);
  }

  /* ---------- ملفات البحث: جمع النصوص والمقاطع مع ملاحظة، ثم تصديرها Word أو PDF ---------- */
  let folderView = '';
  async function openFolders() {
    const doc = bridge().state.document;
    const quote = String(window.getSelection?.() || '').trim().slice(0, 3000);
    let d = document.getElementById('foldersDialog');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'foldersDialog'; d.className = 'compare-dialog follows-dialog';
      d.innerHTML = '<form method="dialog" class="compare-head"><strong>ملفات البحث</strong><button class="icon-button" aria-label="إغلاق">×</button></form><p id="folderWhat" class="compare-legend"></p><div class="compare-pick"><label>ملف جديد <input id="folderName" type="text" maxlength="120" placeholder="مثل: التطليق للشقاق — الاجتهاد"></label><button type="button" id="folderCreate" class="primary-button">إنشاء</button></div><div id="folderBody"></div><p id="folderMsg" class="compare-legend"></p>';
      document.body.append(d);
    }
    const body = d.querySelector('#folderBody'), msg = d.querySelector('#folderMsg'), what = d.querySelector('#folderWhat');
    const item = doc ? { docId: doc.id, title: doc.title, citation: doc.citation || '', quote } : null;
    what.textContent = item ? (quote ? 'المقطع المحدد من: ' : 'الوثيقة: ') + doc.title : 'افتحوا وثيقة لإضافتها، أو تصفحوا ملفاتكم.';
    const draw = data => {
      const folders = data.folders || [];
      const open = folders.find(f => f.id === folderView);
      if (open) {
        body.innerHTML = '<p><button type="button" class="article-tool" data-fback>→ كل الملفات</button> <strong>' + esc(open.name) + '</strong> (' + open.items.length + ')</p>' +
          '<p><a class="primary-button" href="/api/folders/export?format=word&id=' + encodeURIComponent(open.id) + '">تصدير Word</a> <button type="button" class="article-tool" data-fprint="' + esc(open.id) + '">طباعة / PDF</button> <button type="button" class="article-tool" data-frename="' + esc(open.id) + '">إعادة تسمية</button> <button type="button" class="article-tool" data-fremove="' + esc(open.id) + '">حذف الملف</button></p>' +
          '<ol class="follows-list">' + open.items.map(x => '<li><a href="#" data-open-doc="' + esc(x.docId) + '">' + esc(x.title) + '</a>' + (x.quote ? '<br><small>«' + esc(x.quote.slice(0, 160)) + (x.quote.length > 160 ? '…' : '') + '»</small>' : '') + (x.note ? '<br><small>ملاحظة: ' + esc(x.note) + '</small>' : '') + '<br><button type="button" class="article-tool" data-fup="' + esc(x.id) + '">↑</button><button type="button" class="article-tool" data-fdown="' + esc(x.id) + '">↓</button><button type="button" class="article-tool" data-fnote="' + esc(x.id) + '">ملاحظة</button><button type="button" class="article-tool" data-fdel="' + esc(x.id) + '">إزالة</button></li>').join('') + '</ol>';
      } else {
        folderView = '';
        body.innerHTML = '<ul class="follows-list">' + (folders.map(f => '<li><strong>' + esc(f.name) + '</strong> (' + f.items.length + ') ' + (item ? '<button type="button" class="primary-button" data-fadd="' + esc(f.id) + '">أضِف هنا</button> ' : '') + '<button type="button" class="article-tool" data-fopen="' + esc(f.id) + '">فتح</button></li>').join('') || '<li class="muted">لا ملفات بحث بعد. أنشئوا أول ملف.</li>') + '</ul>';
      }
    };
    const act = async payload => { try { const r = await post('/api/folders', payload); msg.textContent = r.duplicate ? 'هذا العنصر موجود في الملف.' : ''; draw(r); return r; } catch (e) { msg.textContent = e.message; } };
    d.querySelector('#folderCreate').onclick = async () => { const name = d.querySelector('#folderName').value.trim(); if (!name) return; const r = await act({ action: 'create', name, ...(item ? { item } : {}) }); if (r) { d.querySelector('#folderName').value = ''; if (item) msg.textContent = 'أُنشئ الملف وأُضيف إليه العنصر.'; } };
    d.onclick = async e => {
      const t = e.target.closest('button,a'); if (!t) return;
      const ds = t.dataset, fid = folderView;
      if (ds.fadd) { const r = await act({ action: 'add', folderId: ds.fadd, item }); if (r && !r.duplicate) msg.textContent = 'أُضيف إلى «' + (r.folder?.name || '') + '».'; }
      else if (ds.fopen) { folderView = ds.fopen; draw(await get('/api/folders')); }
      else if (ds.fback !== undefined) { folderView = ''; draw(await get('/api/folders')); }
      else if (ds.fup) await act({ action: 'move', folderId: fid, itemId: ds.fup, dir: 'up' });
      else if (ds.fdown) await act({ action: 'move', folderId: fid, itemId: ds.fdown, dir: 'down' });
      else if (ds.fdel) await act({ action: 'removeItem', folderId: fid, itemId: ds.fdel });
      else if (ds.fnote) { const note = prompt('ملاحظتكم على هذا العنصر:'); if (note !== null) await act({ action: 'note', folderId: fid, itemId: ds.fnote, note }); }
      else if (ds.frename) { const name = prompt('الاسم الجديد لملف البحث:'); if (name) await act({ action: 'rename', id: ds.frename, name }); }
      else if (ds.fremove) { if (confirm('حذف ملف البحث بكل عناصره؟')) { folderView = ''; await act({ action: 'remove', id: ds.fremove }); } }
      else if (ds.fprint) { const w = window.open('/api/folders/export?id=' + encodeURIComponent(ds.fprint), '_blank'); if (w) w.addEventListener('load', () => setTimeout(() => w.print(), 300)); }
      else if (ds.openDoc) d.close();
    };
    try { draw(await get('/api/folders')); } catch { msg.textContent = 'ملفات البحث متاحة للحسابات الشخصية بعد الدخول.'; body.innerHTML = ''; }
    if (!d.open) d.showModal();
  }
  function ensureFolderButton() {
    const tools = document.querySelector('#reader .reader-header-tools');
    if (!tools || document.getElementById('readerFolder')) return;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'readerFolder'; b.className = 'icon-button reader-add-case';
    b.title = 'أضِف هذه الوثيقة (أو المقطع المحدد) إلى ملف بحث، وصدّره Word أو PDF'; b.setAttribute('aria-label', b.title); b.innerHTML = ICON.folder;
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', openFolders); tools.append(b);
  }

  function process() {
    const body = document.getElementById('readerBody'), doc = bridge()?.state?.document;
    if (!body || !doc || body.dataset.connectedFor === doc.id + ':' + body.childElementCount) return;
    body.dataset.connectedFor = doc.id + ':' + body.childElementCount;
    state.lawKey = ''; state.lawTitle = doc.title || '';
    linkify(body); annotate(body, doc);
  }

  function init() {
    if (!bridge()) return setTimeout(init, 200);
    ensureAddButton(); ensureFollowButton(); ensureFolderButton();
    const body = document.getElementById('readerBody');
    if (body) new MutationObserver(() => requestAnimationFrame(process)).observe(body, { childList: true });
    document.addEventListener('click', e => {
      const ref = e.target.closest('.ref-link'); if (ref) { e.preventDefault(); openRef(ref.dataset.ref); return; }
      const annot = e.target.closest('[data-annot]'); if (annot) { e.preventDefault(); showAnnotations(annot); return; }
      const cmp = e.target.closest('[data-compare]'); if (cmp) { e.preventDefault(); openCompare(cmp.dataset.compare); return; }
      const open = e.target.closest('[data-open-doc]'); if (open) { e.preventDefault(); bridge().openDocument(open.dataset.openDoc); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
