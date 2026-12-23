// Headless Playwright tests + 360x740 mobile layout screenshots for t69u
// Features: Passwort-Reset, Anleitungen (PDF & Original-Link), Multi-Format-Export (XLSX, JSON, CSV-ZIP, HTML)
'use strict';

const { chromium } = require('/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8');
const FX = require('./make-fixtures')();
const XLSXJS = fs.readFileSync(path.join(FX, 'xlsx.full.min.js'), 'utf8');
const SHOT = path.join(__dirname, 'layout');
fs.mkdirSync(SHOT, { recursive: true });

const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

const srv = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
  const f = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p;
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});

const results = [];
const ok = (name, pass, info) => {
  results.push({ name, pass: !!pass, info });
  console.log(pass ? 'PASS' : 'FAIL', name, info !== undefined ? JSON.stringify(info) : '');
};

function makeCustomMock(loggedIn) {
  return MOCK.replace(
    'getSession: async () => ({ data: { session: { user } } }),',
    `getSession: async () => ({ data: { session: ${loggedIn ? '{ user }' : 'null'} } }),`
  ).replace(
    'onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),',
    `onAuthStateChange: (cb) => { window.__authCb = cb; return { data: { subscription: { unsubscribe() {} } } }; },
        resetPasswordForEmail: async (email, opts) => { window.__resetCalls = window.__resetCalls || []; window.__resetCalls.push({ email, opts }); return { data: {}, error: null }; },
        updateUser: async (payload) => { window.__updateUserCalls = window.__updateUserCalls || []; window.__updateUserCalls.push(payload); return { data: { user }, error: null }; },`
  );
}

async function checkNoOverflow(page, sel) {
  return page.evaluate((s) => {
    const W = innerWidth;
    const sw = document.documentElement.scrollWidth;
    const el = document.querySelector(s);
    const rect = el ? el.getBoundingClientRect() : null;
    return {
      pageOverflow: sw > W + 1,
      scrollWidth: sw,
      innerWidth: W,
      elOverflow: rect ? (rect.right > W + 1 || rect.left < -1) : false,
    };
  }, sel);
}

(async () => {
  await new Promise(res => srv.listen(0, '127.0.0.1', res));
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

  // ---------- PART 1: Passwort vergessen & Recovery Flow ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    await page.route('**/vendor/supabase/supabase.min.js*', r => r.fulfill({ contentType: 'text/javascript', body: makeCustomMock(false) }));
    await page.route('**/xlsx.full.min.js*', r => r.fulfill({ contentType: 'text/javascript', body: XLSXJS }));
    await page.goto(base + '/index.html', { waitUntil: 'networkidle' });

    await page.waitForSelector('#resetLink');
    await page.fill('#em', 'lukas@example.com');
    await page.click('#resetLink');
    await page.waitForSelector('.resetdlg');
    const prefilled = await page.inputValue('#resetEmail');
    ok('F1: Reset-Dialog öffnet mit vorausgefüllter E-Mail', prefilled === 'lukas@example.com', prefilled);

    const ovReset = await checkNoOverflow(page, '.resetdlg');
    ok('F1: Reset-Dialog ohne Überlauf bei 360×740', !ovReset.pageOverflow && !ovReset.elOverflow, ovReset);
    await page.screenshot({ path: path.join(SHOT, 't69-reset-360x740.png') });

    // Invalid email validation
    await page.fill('#resetEmail', 'keine-mail');
    await page.click('#resetSendBtn');
    const badMsg = await page.textContent('#resetMsg');
    const callsAfterBad = await page.evaluate(() => (window.__resetCalls || []).length);
    ok('F1: Ungültige E-Mail wird abgewiesen', badMsg.includes('gültige E-Mail') && callsAfterBad === 0, { badMsg, callsAfterBad });

    // Valid email calls resetPasswordForEmail
    await page.fill('#resetEmail', 'lukas@example.com');
    await page.click('#resetSendBtn');
    await page.waitForTimeout(100);
    const okMsg = await page.textContent('#resetMsg');
    const resetCall = await page.evaluate(() => (window.__resetCalls || [])[0]);
    ok('F1: resetPasswordForEmail mit baseUrl aufgerufen & neutrale Meldung',
      resetCall?.email === 'lukas@example.com' && okMsg.includes('Falls ein Konto mit dieser E-Mail existiert'),
      { resetCall, okMsg });
    await page.click('#resetCancelBtn');

    // Recovery event opens Neues Passwort festlegen
    await page.evaluate(() => {
      window.__authCb('PASSWORD_RECOVERY', { user: { id: window.__mock.U, email: 'lukas@example.com' } });
    });
    await page.waitForSelector('#pf');
    await page.fill('#np', '123');
    await page.fill('#np2', '123');
    await page.click('#pwSaveBtn');
    const shortErr = await page.textContent('#pwErr');
    ok('F1: Passwort < 6 Zeichen wird abgewiesen', shortErr.includes('6 Zeichen'), shortErr);

    await page.fill('#np', 'neuPass123');
    await page.fill('#np2', 'anders456');
    await page.click('#pwSaveBtn');
    const misErr = await page.textContent('#pwErr');
    ok('F1: Nicht übereinstimmende Passwörter werden abgewiesen', misErr.includes('stimmen nicht überein'), misErr);

    await page.fill('#np', 'neuPass123');
    await page.fill('#np2', 'neuPass123');
    await page.click('#pwSaveBtn');
    await page.waitForTimeout(150);
    const updCall = await page.evaluate(() => (window.__updateUserCalls || [])[0]);
    ok('F1: updateUser mit neuem Passwort aufgerufen', updCall?.password === 'neuPass123', updCall);
    ok('F1: Keine JS-Fehler im Auth-Flow', errs.length === 0, errs);
    await ctx.close();
  }

  // ---------- PART 2 & 3: Anleitungen (Playmobil & LEGO) + Multi-Format-Export ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    await page.route('**/vendor/supabase/supabase.min.js*', r => r.fulfill({ contentType: 'text/javascript', body: makeCustomMock(true) }));
    await page.route('**/xlsx.full.min.js*', r => r.fulfill({ contentType: 'text/javascript', body: XLSXJS }));
    await page.goto(base + '/index.html#reserve', { waitUntil: 'networkidle' });
    await page.waitForSelector('#sList');

    // Unit checks for URL & PDF validation
    const valChecks = await page.evaluate(() => {
      const A = window.SortivaAnleitungen;
      return {
        jsReject: !A.validateAnleitungUrl('javascript:alert(1)').ok,
        dataReject: !A.validateAnleitungUrl('data:text/html,<script>1</script>').ok,
        httpsOk: A.validateAnleitungUrl('https://www.playmobil.de/anleitung/3666.pdf').ok,
        bareOk: A.validateAnleitungUrl('lego.com/service/buildinginstructions/75192').ok,
        txtReject: !A.validateAnleitungPdf({ name: 'test.txt', type: 'text/plain', size: 100 }).ok,
        bigReject: !A.validateAnleitungPdf({ name: 'big.pdf', type: 'application/pdf', size: 60 * 1024 * 1024 }).ok,
        pdfOk: A.validateAnleitungPdf({ name: '3666.pdf', type: 'application/pdf', size: 1024 }).ok,
      };
    });
    ok('F2: URL- & PDF-Validierung (XSS/Typ/Größe)', Object.values(valChecks).every(Boolean), valChecks);

    // Open Playmobil Set 1 (#set/1), edit it, attach Link + PDF
    await page.goto(base + '/index.html#set/1', { waitUntil: 'networkidle' });
    await page.waitForSelector('#es');
    await page.click('#es');
    await page.waitForSelector('#sanl');

    // Add original link
    await page.click('#sanl [data-anl-linkbtn]');
    await page.fill('#sanl [data-anl-url]', 'https://www.playmobil.de/bauanleitung-3666.pdf');
    await page.fill('#sanl [data-anl-titel]', 'Original Playmobil Anleitung 3666');
    await page.click('#sanl [data-anl-addlink]');

    // Add PDF via file input
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF', 'utf8');
    await page.setInputFiles('#sanl [data-anl-pdf]', {
      name: 'Ritterburg-3666-Scan.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });

    const ovAnl = await checkNoOverflow(page, 'dialog');
    ok('F2: Anleitungen-Editor ohne Überlauf bei 360×740', !ovAnl.pageOverflow && !ovAnl.elOverflow, ovAnl);
    await page.screenshot({ path: path.join(SHOT, 't69-anleitungen-360x740.png') });

    // Save Set 1
    await page.click('dialog button[type="submit"]');
    await page.waitForSelector('.anl-detail');
    const detailItems = await page.locator('.anl-detail .anl-item').count();
    const storedPdf = await page.evaluate(() => window.__mock.db().storage.some(p => p.endsWith('.pdf')));
    ok('F2: Playmobil Set speichert Link + PDF & zeigt sie im Detail', detailItems === 2 && storedPdf, { detailItems, storedPdf });

    // Check badge on Reserve list
    await page.goto(base + '/index.html#reserve', { waitUntil: 'networkidle' });
    await page.waitForSelector('.anl-badge');
    const badgeTxt = await page.locator('.anl-badge').first().textContent();
    ok('F2: Reserve-Karte zeigt 📄 2 Badge', badgeTxt.includes('2'), badgeTxt);

    // Check Read-Only mode hides edit controls on Anleitungen while keeping Öffnen
    await page.goto(base + '/index.html#set/1', { waitUntil: 'networkidle' });
    await page.waitForSelector('.anl-detail');
    const roCheck = await page.evaluate(() => {
      document.body.classList.add('readonly');
      const openVisible = getComputedStyle(document.querySelector('.anl-open')).display !== 'none';
      const editHidden = getComputedStyle(document.querySelector('#es')).display === 'none';
      document.body.classList.remove('readonly');
      return { openVisible, editHidden };
    });
    ok('F2: Read-Only zeigt Öffnen, versteckt Bearbeiten', roCheck.openVisible && roCheck.editHidden, roCheck);

    // Check LEGO Teil edit form has Anleitungen editor & saves
    await page.goto(base + '/index.html#l/teil/41:bearbeiten', { waitUntil: 'networkidle' });
    await page.waitForSelector('#lanl');
    await page.click('#lanl [data-anl-linkbtn]');
    await page.fill('#lanl [data-anl-url]', 'https://www.lego.com/service/buildinginstructions/75192');
    await page.fill('#lanl [data-anl-titel]', 'LEGO Original-Anleitung');
    await page.click('#lanl [data-anl-addlink]');
    await page.click('#f button.block');
    await page.waitForSelector('.anl-detail');
    const legoAnlCount = await page.locator('.anl-detail .anl-item').count();
    ok('F2: LEGO-Teil speichert & zeigt Anleitung im Detail', legoAnlCount === 1, legoAnlCount);

    // ---------- PART 3: Multi-Format-Export ----------
    // Inject an XSS payload into a part description in mock DB to verify HTML escaping!
    await page.evaluate(() => {
      const db = window.__mock.db();
      db.teile[0].beschreibung = 'Helm <script>alert("xss")</script> ; "Test"';
      localStorage.setItem('__mockdb', JSON.stringify(db));
    });

    await page.goto(base + '/index.html#uebersicht', { waitUntil: 'networkidle' });
    await page.waitForSelector('#openExportBtn');
    await page.click('#openExportBtn');
    await page.waitForSelector('.expdlg');

    const ovExp = await checkNoOverflow(page, '.expdlg');
    ok('F3: Export-Dialog ohne Überlauf bei 360×740', !ovExp.pageOverflow && !ovExp.elOverflow, ovExp);
    await page.screenshot({ path: path.join(SHOT, 't69-export-360x740.png') });

    // Test JSON, CSV-ZIP, HTML, and XLSX builders directly on real collected data
    const expRes = await page.evaluate(async () => {
      const E = window.SortivaExport;
      const data = await E.collectExportData(['playmobil', 'lego', 'vorrat', 'custom']);
      const jsonStr = E.buildExportJson(data);
      const parsed = JSON.parse(jsonStr);
      const zipBytes = Array.from(E.buildExportCsvZip(data));
      const htmlStr = E.buildExportHtml(data);
      // Test XLSX download trigger
      let xlsxOk = false;
      try {
        const fname = await E.exportXlsxFile(data);
        xlsxOk = typeof fname === 'string' && fname.endsWith('.xlsx');
      } catch (e) { xlsxOk = String(e); }
      return {
        backupVersion: parsed.meta?.sortiva_backup_version,
        pmTeile: parsed.playmobil?.teile?.length,
        pmLinks: parsed.playmobil?.teil_sets?.length,
        pmSetAnl: parsed.playmobil?.sets?.find(s => s.id === 1)?.anleitungen?.length,
        legoTeile: parsed.lego?.teile?.length,
        zipBytes,
        htmlHasEscapedScript: htmlStr.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'),
        htmlHasRawScript: htmlStr.includes('<script>alert("xss")</script>'),
        htmlHasAnlLink: htmlStr.includes('https://www.playmobil.de/bauanleitung-3666.pdf'),
        xlsxOk,
      };
    });

    ok('F3: JSON-Backup vollständig (Version, Teile, Verknüpfungen, Anleitungen, LEGO)',
      expRes.backupVersion === 1 && expRes.pmTeile >= 2 && expRes.pmLinks >= 3 && expRes.pmSetAnl === 2 && expRes.legoTeile >= 1,
      { backupVersion: expRes.backupVersion, pmTeile: expRes.pmTeile, pmLinks: expRes.pmLinks, pmSetAnl: expRes.pmSetAnl, legoTeile: expRes.legoTeile });

    ok('F3: HTML-Übersicht escapet XSS sauber & enthält Anleitungs-Link',
      expRes.htmlHasEscapedScript && !expRes.htmlHasRawScript && expRes.htmlHasAnlLink,
      { escaped: expRes.htmlHasEscapedScript, raw: expRes.htmlHasRawScript, anlLink: expRes.htmlHasAnlLink });

    ok('F3: XLSX-Arbeitsmappe wird sauber erzeugt', expRes.xlsxOk === true, expRes.xlsxOk);

    // Verify ZIP archive unpacks cleanly with Python zipfile and CSV has UTF-8 BOM + semicolon + quoting
    const tmpZip = path.join(__dirname, 't69-test-export.zip');
    fs.writeFileSync(tmpZip, Buffer.from(expRes.zipBytes));
    const zipInfo = JSON.parse(execFileSync('python3', ['-c', `
import zipfile, json, sys
z = zipfile.ZipFile(sys.argv[1])
names = z.namelist()
raw = z.read('playmobil_teile.csv')
has_bom = raw.startswith(bytes([0xef, 0xbb, 0xbf]))
txt = raw.decode('utf-8-sig')
readme = z.read('README.txt').decode('utf-8')
print(json.dumps({
  "names": names,
  "has_bom": has_bom,
  "has_semicolon": ";" in txt.splitlines()[0],
  "has_quoted_cell": '""Test""' in txt,
  "has_readme": "Sortiva" in readme,
  "badzip": z.testzip()
}))
`, tmpZip], { encoding: 'utf8' }));
    fs.unlinkSync(tmpZip);

    ok('F3: CSV-ZIP gültig, entpackbar, UTF-8 BOM, Semikolon & Quoting',
      zipInfo.badzip === null && zipInfo.has_bom && zipInfo.has_semicolon && zipInfo.has_quoted_cell && zipInfo.has_readme && zipInfo.names.includes('playmobil_teile.csv') && zipInfo.names.includes('lego_teile.csv'),
      zipInfo);

    ok('F2/F3: Keine JS-Fehler', errs.length === 0, errs);
    await ctx.close();
  }

  await browser.close();
  srv.close();
  const passed = results.filter(r => r.pass).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
