// Headless tests + 360x740 screenshots for t70: Anleitung vorhanden / fehlt / keine Angabe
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
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
  const f = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p;
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
const results = [];
const ok = (name, pass, info) => { results.push({ name, pass: !!pass, info }); console.log(pass ? 'PASS' : 'FAIL', name, info !== undefined ? JSON.stringify(info) : ''); };

async function overflow(page, sel) {
  return page.evaluate((s) => {
    const W = innerWidth, root = document.querySelector(s), bad = [];
    if (document.documentElement.scrollWidth > W + 1) bad.push('page');
    if (!root) return { missing: s };
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect(); if (!r.width) continue;
      if (r.right > W + 1 || r.left < -1) bad.push(el.tagName + '#' + el.id + '.' + el.className);
    }
    return bad;
  }, sel);
}
const segState = page => page.$$eval('[role=radiogroup] button', bs => bs.map(b => b.textContent.trim() + (b.classList.contains('on') ? '*' : '')));

(async () => {
  await new Promise(res => srv.listen(0, '127.0.0.1', res));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.route('**/vendor/supabase/supabase.min.js*', r => r.fulfill({ contentType: 'text/javascript', body: MOCK }));
  await page.route('**/xlsx.full.min.js*', r => r.fulfill({ contentType: 'text/javascript', body: XLSXJS }));
  const go = async h => { await page.goto(base + '/index.html' + h, { waitUntil: 'networkidle' }); await page.waitForTimeout(250); };
  await go('#reserve');
  await page.evaluate(() => localStorage.removeItem('__mockdb'));
  await go('#reserve');

  // No upload UI left
  const uploadLeft = await page.evaluate(() => /PDF hochladen|Original-Link hinzufügen/.test(document.documentElement.innerHTML) === false);
  ok('Alter Upload-Bereich nicht mehr vorhanden (Liste)', uploadLeft);

  // Playmobil Reserve: edit set 1, choose Vorhanden
  await go('#reserve');
  await page.click('a[href="#set/1"]');
  await page.waitForSelector('#es');
  await page.click('#es');
  await page.waitForSelector('#sanl');
  const seg0 = await segState(page);
  ok('Auswahl zeigt 3 Stufen, Standard „Keine Angabe“', seg0.length === 3 && seg0[0].includes('Keine Angabe') && seg0[0].endsWith('*') && seg0[1].includes('Vorhanden') && seg0[2].includes('Fehlt'), seg0);
  const dlgText = await page.$eval('dialog', d => d.innerText);
  ok('Dialog ohne PDF-Upload / Original-Link', !/PDF hochladen|Original-Link/.test(dlgText));
  await page.click('#sanl [data-anl="ja"]');
  await page.locator('#sanl').scrollIntoViewIfNeeded();
  const ovSel = await overflow(page, 'dialog');
  ok('Auswahl-Dialog ohne Überlauf bei 360×740', Array.isArray(ovSel) && ovSel.length === 0, ovSel);
  await page.screenshot({ path: path.join(SHOT, 't70-anleitung-auswahl-360x740.png') });
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('#es');
  await page.waitForTimeout(300);
  let db = await page.evaluate(() => window.__mock.db().sets.find(s => s.id === 1).anleitung_vorhanden);
  let det = await page.evaluate(() => document.querySelector('.anl-detail')?.innerText || '');
  ok('Playmobil Reserve: „Vorhanden“ gespeichert + im Detail angezeigt', db === true && /Anleitung: Vorhanden/.test(det), { db, det });

  // Playmobil Sets: new entry with Fehlt
  await go('#sets');
  await page.click('#ns');
  await page.waitForSelector('#sanl');
  await page.fill('dialog input[name="set_nummer"]', '9999');
  await page.click('#sanl [data-anl="nein"]');
  await page.click('dialog button[type="submit"]');
  await page.waitForTimeout(500);
  db = await page.evaluate(() => window.__mock.db().sets.find(s => s.set_nummer === '9999'));
  ok('Playmobil Sets: neuer Eintrag mit „Fehlt“', db && db.anleitung_vorhanden === false && db.art === 'set', db && { a: db.anleitung_vorhanden, art: db.art });

  // Playmobil Teil: edit, choose Vorhanden
  await go('#teil/12:bearbeiten');
  await page.waitForSelector('#tanl');
  await page.click('#tanl [data-anl="ja"]');
  await page.click('#save');
  await page.waitForTimeout(500);
  db = await page.evaluate(() => window.__mock.db().teile.find(t => t.id === 12).anleitung_vorhanden);
  det = await page.evaluate(() => document.querySelector('.anl-detail')?.innerText || '');
  ok('Playmobil Teil: „Vorhanden“ gespeichert + Detail', db === true && /Vorhanden/.test(det), { db, det });

  // Playmobil Teil 11: Fehlt
  await go('#teil/11:bearbeiten');
  await page.waitForSelector('#tanl');
  await page.click('#tanl [data-anl="nein"]');
  await page.click('#save');
  await page.waitForTimeout(500);
  db = await page.evaluate(() => window.__mock.db().teile.find(t => t.id === 11).anleitung_vorhanden);
  ok('Playmobil Teil: „Fehlt“ gespeichert', db === false, db);

  // LEGO Teil + LEGO Reserve
  await go('#l/teil/41:bearbeiten');
  await page.waitForSelector('#lanl');
  await page.click('#lanl [data-anl="nein"]');
  await page.click('#f button.block');
  await page.waitForTimeout(500);
  db = await page.evaluate(() => window.__mock.db().lego_teile.find(t => t.id === 41).anleitung_vorhanden);
  det = await page.evaluate(() => document.querySelector('.anl-detail')?.innerText || '');
  ok('LEGO Teil: „Fehlt“ gespeichert + Detail', db === false && /Fehlt/.test(det), { db, det });
  await go('#l/set/31');
  await page.waitForSelector('#es');
  await page.click('#es');
  await page.waitForSelector('#sanl');
  await page.click('#sanl [data-anl="ja"]');
  await page.click('dialog button[type="submit"]');
  await page.waitForTimeout(500);
  db = await page.evaluate(() => window.__mock.db().lego_sets.find(s => s.id === 31).anleitung_vorhanden);
  ok('LEGO Reserve: „Vorhanden“ gespeichert', db === true, db);

  // Back to „Keine Angabe“ resets to null
  await go('#teil/12:bearbeiten');
  await page.waitForSelector('#tanl');
  const pre = await segState(page);
  await page.click('#tanl [data-anl="offen"]');
  await page.click('#save');
  await page.waitForTimeout(500);
  db = await page.evaluate(() => window.__mock.db().teile.find(t => t.id === 12).anleitung_vorhanden);
  ok('Gespeicherter Wert wird beim Bearbeiten vorausgewählt; „Keine Angabe“ setzt zurück', pre[1].endsWith('*') && db === null, { pre, db });
  // restore for list tests
  await go('#teil/12:bearbeiten'); await page.click('#tanl [data-anl="ja"]'); await page.click('#save'); await page.waitForTimeout(400);

  // List badges + filters
  const listInfo = async () => page.evaluate(() => ({
    items: [...document.querySelectorAll('#list .item, #sList .item')].map(a => (a.querySelector('.title')?.textContent || '').trim().slice(0, 30) + ' | ' + (a.querySelector('.anl-badge')?.textContent || '-')),
    count: document.querySelector('#count, #sCount')?.textContent || '',
  }));
  const setFilter = async (sel, v) => { await page.selectOption(sel, v); await page.waitForTimeout(150); };

  await go('#set/2');
  await page.waitForSelector('#es');
  await page.click('#es');
  await page.waitForSelector('#sanl');
  await page.click('#sanl [data-anl="nein"]');
  await page.click('dialog button[type="submit"]');
  await page.waitForTimeout(400);
  await go('#reserve');
  await page.waitForTimeout(3000);
  await page.evaluate(() => document.getElementById('toast')?.classList.add('hidden'));
  await page.screenshot({ path: path.join(SHOT, 't70-anleitung-liste-360x740.png') });
  await go('#teile');
  let li = await listInfo();
  ok('Playmobil Teile: Badges „vorhanden“ / „fehlt“ auf Karten', li.items.some(x => x.endsWith('📄 vorhanden')) && li.items.some(x => x.endsWith('📄 fehlt')), li.items);
  const ovList = await overflow(page, '#app');
  ok('Playmobil Teile Liste ohne Überlauf bei 360×740', Array.isArray(ovList) && ovList.length === 0, ovList);
  await page.waitForTimeout(3000);
  await page.evaluate(() => document.getElementById('toast')?.classList.add('hidden'));
  await setFilter('#fAnl', 'ja'); li = await listInfo();
  ok('Playmobil Teile Filter „Vorhanden“', li.items.length === 1 && li.items[0].endsWith('📄 vorhanden'), li.items);
  await setFilter('#fAnl', 'nein'); li = await listInfo();
  ok('Playmobil Teile Filter „Fehlt“', li.items.length === 1 && li.items[0].endsWith('📄 fehlt'), li.items);
  await setFilter('#fAnl', 'offen'); li = await listInfo();
  ok('Playmobil Teile Filter „Nicht angegeben“', li.items.length === 0, li.items);
  await setFilter('#fAnl', '');

  await go('#l/teile');
  await setFilter('#fAnl', 'nein'); li = await listInfo();
  ok('LEGO Teile Filter „Fehlt“', li.items.length === 1 && li.items[0].endsWith('📄 fehlt'), li.items);
  await setFilter('#fAnl', '');

  for (const [h, sel, label] of [['#reserve', 'ja', 'Playmobil Reserve'], ['#sets', 'nein', 'Playmobil Sets'], ['#l/reserve', 'ja', 'LEGO Reserve']]) {
    await go(h);
    const all = await listInfo();
    await setFilter('#sAnl', sel); li = await listInfo();
    const want = sel === 'ja' ? '📄 vorhanden' : '📄 fehlt';
    ok(label + ' Filter ' + (sel === 'ja' ? '„Vorhanden“' : '„Fehlt“'), li.items.length === 1 && li.items[0].endsWith(want), { all: all.items, filtered: li.items });
    const ov = await overflow(page, '#app');
    ok(label + ' Liste ohne Überlauf bei 360×740', Array.isArray(ov) && ov.length === 0, ov);
    await setFilter('#sAnl', 'offen'); li = await listInfo();
    ok(label + ' Filter „Nicht angegeben“ ohne markierte Einträge', li.items.every(x => x.endsWith('-')), li.items);
  }
  await go('#l/sets');
  ok('LEGO Sets hat Anleitung-Filter', await page.$('#sAnl') !== null);

  // Read-only
  await go('#teil/12:bearbeiten');
  await page.evaluate(() => document.body.classList.add('readonly'));
  await go('#set/1');
  await page.evaluate(() => document.body.classList.add('readonly'));
  await page.waitForSelector('.anl-detail');
  const ro = await page.evaluate(() => ({ editVisible: getComputedStyle(document.querySelector('#es')).display !== 'none', detail: document.querySelector('.anl-detail').innerText }));
  ok('Read-only: Bearbeiten versteckt, Anzeige bleibt sichtbar', !ro.editVisible && /Vorhanden/.test(ro.detail), ro);
  const roDisabled = await page.evaluate(() => { const d = document.createElement('div'); document.body.classList.add('readonly'); d.innerHTML = anleitungChoiceHtml('x', { anleitung_vorhanden: true }); return [...d.querySelectorAll('button')].every(b => b.disabled); });
  ok('Read-only: Auswahl-Schaltflächen deaktiviert', roDisabled);

  // Export
  const exp = await page.evaluate(async () => {
    const E = window.SortivaExport;
    const data = await E.collectExportData(['playmobil', 'lego', 'vorrat', 'custom']);
    const json = JSON.parse(E.buildExportJson(data));
    const sheets = E.buildSheets(data);
    const html = E.buildExportHtml(data);
    const zip = Array.from(E.buildExportCsvZip(data));
    let xlsxOk = false;
    try { xlsxOk = (await E.exportXlsxFile(data)).endsWith('.xlsx'); } catch (e) { xlsxOk = String(e); }
    const pmT = sheets.find(s => s.file === 'playmobil_teile.csv');
    const pmR = sheets.find(s => s.file === 'playmobil_reserve.csv');
    const col = s => s.headers.indexOf('Anleitung');
    return {
      jsonTeil11: json.playmobil.teile.find(t => t.id === 11).anleitung_vorhanden,
      jsonSet1: json.playmobil.sets.find(s => s.id === 1).anleitung_vorhanden,
      jsonLegoTeil: json.lego.teile.find(t => t.id === 41).anleitung_vorhanden,
      pmTeile: pmT.rows.map(r => r[col(pmT)]),
      pmReserve: pmR.rows.map(r => r[col(pmR)]),
      headersHaveOld: sheets.some(s => s.headers.includes('Anleitungen')),
      htmlVorhanden: html.includes('📄 Vorhanden'), htmlFehlt: html.includes('📄 Fehlt'),
      htmlOldHint: /PDF-Anleitungen/.test(html),
      zip, xlsxOk,
    };
  });
  ok('Export JSON enthält anleitung_vorhanden (true/false)', exp.jsonTeil11 === false && exp.jsonSet1 === true && exp.jsonLegoTeil === false, { t11: exp.jsonTeil11, s1: exp.jsonSet1, lt: exp.jsonLegoTeil });
  ok('Export CSV/XLSX: Spalte „Anleitung“ mit Vorhanden/Fehlt', exp.pmTeile.includes('Fehlt') && exp.pmTeile.includes('Vorhanden') && exp.pmReserve.includes('Vorhanden') && !exp.headersHaveOld, { pmTeile: exp.pmTeile, pmReserve: exp.pmReserve });
  ok('Export HTML zeigt Vorhanden/Fehlt, kein alter PDF-Hinweis', exp.htmlVorhanden && exp.htmlFehlt && !exp.htmlOldHint);
  ok('Export XLSX wird erzeugt', exp.xlsxOk === true, exp.xlsxOk);
  const tmpZip = path.join(__dirname, 't70-test-export.zip');
  fs.writeFileSync(tmpZip, Buffer.from(exp.zip));
  const zipInfo = JSON.parse(execFileSync('python3', ['-c', `
import zipfile, json, sys
z = zipfile.ZipFile(sys.argv[1])
t = z.read('playmobil_teile.csv').decode('utf-8-sig')
rd = z.read('README.txt').decode('utf-8')
print(json.dumps({"head": t.splitlines()[0], "fehlt": ";Fehlt;" in t or "Fehlt" in t, "readmeOld": "PDF-Anleitungen" in rd, "bad": z.testzip()}))
`, tmpZip], { encoding: 'utf8' }));
  fs.unlinkSync(tmpZip);
  ok('Export CSV-ZIP: Spalte Anleitung, Werte, bereinigter Hinweis', zipInfo.bad === null && zipInfo.head.includes('Anleitung') && zipInfo.fehlt && !zipInfo.readmeOld, zipInfo);

  ok('Keine JS-Fehler', errs.length === 0, errs);
  await browser.close();
  srv.close();
  const passed = results.filter(r => r.pass).length;
  console.log('\n' + passed + '/' + results.length + ' passed');
  process.exit(passed === results.length ? 0 : 1);
})();
