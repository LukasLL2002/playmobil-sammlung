// Sortiva – Lokaler Daten-Export (Excel .xlsx, JSON-Backup, CSV-ZIP, druckbare HTML-Übersicht)
'use strict';

(function () {
  const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ymd = () => (typeof localYmd === 'function' ? localYmd() : new Date().toISOString().slice(0, 10));
  const safeExcel = v => (typeof excelSafeText === 'function' ? excelSafeText(v) : String(v ?? ''));
  const fmtDec = n => (n == null || n === '' || Number.isNaN(Number(n))) ? '' : String(Number(n).toFixed(2)).replace('.', ',');
  const fmtDate = iso => {
    if (!iso) return '';
    try { return new Date(iso).toLocaleDateString('de-DE'); } catch { return String(iso); }
  };
  const fmtAnleitungen = row => {
    const list = (typeof anleitungenList === 'function') ? anleitungenList(row) : (Array.isArray(row?.anleitungen) ? row.anleitungen : []);
    return list.map(a => {
      const t = a.titel || a.dateiname || (a.typ === 'pdf' ? 'PDF-Anleitung' : 'Anleitung');
      if (a.typ === 'link' && a.url) return t + ' (' + a.url + ')';
      return t + ' [PDF in Sortiva]';
    }).join(' | ');
  };

  // ---------- CSV (UTF-8 BOM + Semikolon, Excel-DE-freundlich) ----------
  function csvCell(v) {
    const s = String(v ?? '');
    return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(headers, rows) {
    const lines = [headers.map(csvCell).join(';')];
    for (const r of rows) lines.push(r.map(csvCell).join(';'));
    return '\uFEFF' + lines.join('\r\n');
  }

  // ---------- Minimaler, abhängigkeitsfreier ZIP-Builder (STORED, UTF-8) ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function buildZip(entries) {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const entry of entries) {
      const nameBytes = enc.encode(entry.name);
      const dataBytes = entry.content instanceof Uint8Array ? entry.content : enc.encode(String(entry.content ?? ''));
      const crc = crc32(dataBytes);
      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      locals.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centrals.push(ch);

      offset += lh.length + dataBytes.length;
    }
    const cdStart = offset;
    let cdSize = 0;
    for (const c of centrals) cdSize += c.length;
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdStart, true);
    ev.setUint16(20, 0, true);

    const out = new Uint8Array(offset + cdSize + 22);
    let pos = 0;
    for (const part of [...locals, ...centrals, eocd]) {
      out.set(part, pos);
      pos += part.length;
    }
    return out;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ---------- Daten vollständig per Pagination (>1000 Zeilen) aus Supabase laden ----------
  async function fetchTable(table, uid) {
    const r = await selectAll(() => sb.from(table).select('*').eq('user_id', uid));
    if (r.error) throw r.error;
    return r.data || [];
  }

  async function collectExportData(scopes) {
    const uid = owner();
    const want = new Set(scopes);
    const data = {
      meta: {
        sortiva_backup_version: 1,
        exported_at: new Date().toISOString(),
        owner_id: uid,
        owner_email: state.viewEmail || state.user?.email || '',
        scopes: [...want],
      },
      tab_namen: [],
    };
    const jobs = [
      sb.from('tab_namen').select('*').eq('user_id', uid).then(r => { data.tab_namen = r.error ? [] : (r.data || []); }),
    ];
    if (want.has('playmobil')) {
      data.playmobil = {};
      jobs.push(
        fetchTable('teile', uid).then(d => { data.playmobil.teile = d; }),
        fetchTable('sets', uid).then(d => { data.playmobil.sets = d; }),
        fetchTable('kisten', uid).then(d => { data.playmobil.kisten = d; }),
        fetchTable('teil_sets', uid).then(d => { data.playmobil.teil_sets = d; }),
      );
    }
    if (want.has('lego')) {
      data.lego = {};
      jobs.push(
        fetchTable('lego_teile', uid).then(d => { data.lego.teile = d; }),
        fetchTable('lego_sets', uid).then(d => { data.lego.sets = d; }),
        fetchTable('lego_kisten', uid).then(d => { data.lego.kisten = d; }),
        fetchTable('lego_teil_sets', uid).then(d => { data.lego.teil_sets = d; }),
      );
    }
    if (want.has('vorrat')) {
      data.vorrat = {};
      jobs.push(
        fetchTable('vorrat', uid).then(d => { data.vorrat.artikel = d; }),
        fetchTable('vorrat_orte', uid).then(d => { data.vorrat.orte = d; }),
        fetchTable('vorrat_chargen', uid).then(d => { data.vorrat.chargen = d; }),
        fetchTable('vorrat_entnahmen', uid).then(d => { data.vorrat.entnahmen = d; }),
        fetchTable('vorrat_angebote', uid).then(d => { data.vorrat.angebote = d; }),
      );
    }
    if (want.has('custom')) {
      data.custom = {};
      jobs.push(
        fetchTable('custom_bereiche', uid).then(d => { data.custom.bereiche = d; }),
        fetchTable('custom_felder', uid).then(d => { data.custom.felder = d; }),
        fetchTable('custom_orte', uid).then(d => { data.custom.orte = d; }),
        fetchTable('custom_eintraege', uid).then(d => { data.custom.eintraege = d; }),
      );
    }
    await Promise.all(jobs);
    data.meta.counts = {
      playmobil_teile: data.playmobil?.teile?.length || 0,
      playmobil_sets: data.playmobil?.sets?.length || 0,
      playmobil_kisten: data.playmobil?.kisten?.length || 0,
      lego_teile: data.lego?.teile?.length || 0,
      lego_sets: data.lego?.sets?.length || 0,
      lego_kisten: data.lego?.kisten?.length || 0,
      vorrat_artikel: data.vorrat?.artikel?.length || 0,
      custom_bereiche: data.custom?.bereiche?.length || 0,
      custom_eintraege: data.custom?.eintraege?.length || 0,
    };
    return data;
  }

  // ---------- Tabellen-Aufbereitung für XLSX & CSV ----------
  function buildSheets(data) {
    const sheets = [];
    const buildBlock = (prefix, block, isLego) => {
      if (!block) return;
      const kMap = new Map((block.kisten || []).map(k => [k.id, k]));
      const sMap = new Map((block.sets || []).map(s => [s.id, s]));
      const linksByTeil = new Map();
      const linksBySet = new Map();
      for (const l of block.teil_sets || []) {
        if (!linksByTeil.has(l.teil_id)) linksByTeil.set(l.teil_id, []);
        linksByTeil.get(l.teil_id).push(l.set_id);
        linksBySet.set(l.set_id, (linksBySet.get(l.set_id) || 0) + 1);
      }
      const kLbl = k => k ? [k.art, k.nummer, k.name].filter(Boolean).join(' ') : '';
      const sLbl = s => s ? [s.set_nummer, s.name].filter(Boolean).join(' ') : '';

      sheets.push({
        file: prefix.toLowerCase() + '_teile.csv',
        sheet: prefix + ' Teile',
        headers: ['Teile-Nr.', 'Farbe', 'Beschreibung', 'Anzahl', 'Einzelpreis (€)', 'Gesamtwert (€)', 'Kiste/Tüte', 'Sets / Reserve', 'Notiz', 'Fotos', 'Anleitungen', 'Erfasst am'],
        rows: (block.teile || []).map(t => {
          const k = kMap.get(t.kiste_id);
          const sids = linksByTeil.get(t.id) || [];
          const pics = Array.isArray(t.bilder) && t.bilder.length ? t.bilder.length : (t.bild_url ? 1 : 0);
          return [
            t.teile_nr || (t.nummer_unbekannt ? 'ohne Nummer' : ''),
            t.farbe || '',
            t.beschreibung || '',
            t.anzahl ?? 0,
            fmtDec(t.euro),
            t.euro != null ? fmtDec(Number(t.euro) * (Number(t.anzahl) || 0)) : '',
            kLbl(k),
            sids.map(id => sLbl(sMap.get(id))).filter(Boolean).join(', '),
            t.notiz || '',
            pics || '',
            fmtAnleitungen(t),
            fmtDate(t.created_at),
          ];
        }),
      });

      const reserve = (block.sets || []).filter(s => (s.art || 'reserve') !== 'set');
      const setsOnly = (block.sets || []).filter(s => s.art === 'set');
      const setHead = ['Nummer', 'Name', 'Beschreibung', 'Notiz', 'Teile zugeordnet', 'Fotos', 'Anleitungen'].concat(isLego ? ['Jahr', 'Teile laut Anleitung'] : []);
      const mapSet = s => {
        const pics = Array.isArray(s.bilder) && s.bilder.length ? s.bilder.length : (s.bild_url ? 1 : 0);
        return [
          s.set_nummer || '',
          s.name || '',
          s.beschreibung || '',
          s.notiz || '',
          linksBySet.get(s.id) || 0,
          pics || '',
          fmtAnleitungen(s),
        ].concat(isLego ? [s.jahr ?? '', s.teile_anzahl ?? ''] : []);
      };
      sheets.push({ file: prefix.toLowerCase() + '_reserve.csv', sheet: prefix + ' Reserve', headers: setHead, rows: reserve.map(mapSet) });
      sheets.push({ file: prefix.toLowerCase() + '_sets.csv', sheet: prefix + ' Sets', headers: setHead, rows: setsOnly.map(mapSet) });

      sheets.push({
        file: prefix.toLowerCase() + '_kisten.csv',
        sheet: prefix + ' Kisten',
        headers: ['Art', 'Nummer', 'Name', 'Farbe', 'Ort', 'Notiz'],
        rows: (block.kisten || []).map(k => [k.art || '', k.nummer || '', k.name || '', k.farbe || '', k.ort || '', k.notiz || '']),
      });

      sheets.push({
        file: prefix.toLowerCase() + '_verknuepfungen.csv',
        sheet: prefix + ' Verknüpfungen',
        headers: ['Teil-ID', 'Teile-Nr.', 'Set-ID', 'Set-Nummer', 'Bereich'],
        rows: (block.teil_sets || []).map(l => {
          const t = (block.teile || []).find(x => x.id === l.teil_id);
          const s = sMap.get(l.set_id);
          return [l.teil_id, t?.teile_nr || '', l.set_id, s?.set_nummer || '', s?.art === 'set' ? 'Sets' : 'Reserve'];
        }),
      });
    };

    buildBlock('Playmobil', data.playmobil, false);
    buildBlock('LEGO', data.lego, true);

    if (data.vorrat) {
      const oMap = new Map((data.vorrat.orte || []).map(o => [o.id, o]));
      const aMap = new Map((data.vorrat.artikel || []).map(a => [a.id, a]));
      sheets.push({
        file: 'vorrat_artikel.csv',
        sheet: 'Vorrat',
        headers: ['Name', 'Kategorie', 'Menge', 'Einheit', 'Mindestbestand', 'MHD', 'Ort', 'Preis (€)', 'Barcode', 'Notiz'],
        rows: (data.vorrat.artikel || []).map(it => [
          it.name || '', it.kategorie || '', it.menge ?? 0, it.einheit || '', it.mindestbestand ?? '',
          it.mhd || '', oMap.get(it.ort_id)?.name || '', fmtDec(it.preis), it.barcode || '', it.notiz || '',
        ]),
      });
      sheets.push({
        file: 'vorrat_mengen_mhd.csv',
        sheet: 'Vorrat Mengen MHD',
        headers: ['Artikel', 'Menge', 'Einheit', 'MHD', 'Ort'],
        rows: (data.vorrat.chargen || []).map(c => {
          const a = aMap.get(c.vorrat_id);
          return [a?.name || '', c.menge ?? 0, a?.einheit || '', c.mhd || '', oMap.get(c.ort_id)?.name || ''];
        }),
      });
      sheets.push({
        file: 'vorrat_orte.csv',
        sheet: 'Vorrat Orte',
        headers: ['Name', 'Beschreibung', 'Notiz'],
        rows: (data.vorrat.orte || []).map(o => [o.name || '', o.beschreibung || '', o.notiz || '']),
      });
    }

    if (data.custom) {
      const bMap = new Map((data.custom.bereiche || []).map(b => [b.id, b]));
      const oMap = new Map((data.custom.orte || []).map(o => [o.id, o]));
      sheets.push({
        file: 'eigene_bereiche.csv',
        sheet: 'Eigene Bereiche',
        headers: ['Name', 'Icon', 'Vorlage', 'Farbe'],
        rows: (data.custom.bereiche || []).map(b => [b.name || '', b.icon || '', b.vorlage || '', b.farbe || '']),
      });
      sheets.push({
        file: 'eigene_eintraege.csv',
        sheet: 'Eigene Einträge',
        headers: ['Bereich', 'Titel', 'Ort', 'Werte', 'Notiz', 'Erfasst am'],
        rows: (data.custom.eintraege || []).map(e => [
          bMap.get(e.bereich_id)?.name || '',
          e.titel || '',
          oMap.get(e.ort_id)?.name || '',
          e.werte ? JSON.stringify(e.werte) : '',
          e.notiz || '',
          fmtDate(e.created_at),
        ]),
      });
    }

    return sheets;
  }

  // ---------- Format 1: JSON-Backup ----------
  function buildExportJson(data) {
    return JSON.stringify(data, null, 2);
  }

  // ---------- Format 2: CSV-ZIP ----------
  function buildExportCsvZip(data) {
    const sheets = buildSheets(data);
    const readme = [
      'Sortiva – CSV-Export',
      '====================',
      'Erstellt am: ' + new Date(data.meta.exported_at).toLocaleString('de-DE'),
      'Konto: ' + (data.meta.owner_email || '–'),
      '',
      'Alle CSV-Dateien sind UTF-8 mit BOM und Semikolon (;) getrennt,',
      'damit sie in Excel auf Deutsch direkt mit Umlauten geöffnet werden.',
      '',
      'Hinweis: Hochgeladene Fotos und PDF-Anleitungen bleiben sicher in deiner',
      'Sortiva-Sammlung gespeichert und sind hier als Verweis/Link aufgeführt.',
      '',
      'Enthaltene Dateien:',
      ...sheets.map(s => '- ' + s.file + ' (' + s.rows.length + ' Einträge)'),
    ].join('\r\n');
    const entries = [
      { name: 'README.txt', content: readme },
      ...sheets.map(s => ({ name: s.file, content: toCsv(s.headers, s.rows) })),
    ];
    return buildZip(entries);
  }

  // ---------- Format 3: Excel (.xlsx) ----------
  async function exportXlsxFile(data) {
    if (typeof ensureXLSX !== 'function') throw new Error('Excel-Hilfe fehlt. Bitte Seite neu laden.');
    await ensureXLSX();
    const wb = XLSX.utils.book_new();
    const sheets = buildSheets(data);
    if (!sheets.length) throw new Error('Keine Bereiche zum Exportieren ausgewählt.');
    for (const s of sheets) {
      const aoa = [s.headers, ...s.rows.map(r => r.map(v => typeof v === 'number' ? v : safeExcel(v)))];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = s.headers.map((h, i) => {
        const maxLen = Math.min(48, Math.max(String(h).length + 2, ...s.rows.slice(0, 200).map(r => String(r[i] ?? '').length + 1)));
        return { wch: Math.max(10, maxLen) };
      });
      XLSX.utils.book_append_sheet(wb, ws, s.sheet.slice(0, 31));
    }
    const fname = 'sortiva-export-' + ymd() + '.xlsx';
    XLSX.writeFile(wb, fname, { compression: true });
    return fname;
  }

  // ---------- Format 4: Eigenständige druckbare HTML-Übersicht ----------
  function safeHref(url) {
    try {
      const u = new URL(String(url || '').trim());
      return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
    } catch { return ''; }
  }
  function renderAnlHtml(row) {
    const list = (typeof anleitungenList === 'function') ? anleitungenList(row) : (Array.isArray(row?.anleitungen) ? row.anleitungen : []);
    if (!list.length) return '';
    return list.map(a => {
      const t = escHtml(a.titel || a.dateiname || (a.typ === 'pdf' ? 'PDF-Anleitung' : 'Anleitung'));
      if (a.typ === 'link') {
        const h = safeHref(a.url);
        return h ? '<a href="' + escHtml(h) + '" target="_blank" rel="noopener noreferrer">🔗 ' + t + '</a>' : '🔗 ' + t;
      }
      return '📄 ' + t + ' <span class="muted">(PDF)</span>';
    }).join('<br>');
  }
  function buildExportHtml(data) {
    const sheets = buildSheets(data);
    const sections = [];
    const renderTable = (title, headers, rowsHtml) => {
      if (!rowsHtml.length) return '<section><h2>' + escHtml(title) + ' <span class="cnt">(0)</span></h2><p class="muted">Keine Einträge.</p></section>';
      return '<section><h2>' + escHtml(title) + ' <span class="cnt">(' + rowsHtml.length + ')</span></h2>'
        + '<div class="tw"><table><thead><tr>' + headers.map(h => '<th>' + escHtml(h) + '</th>').join('') + '</tr></thead><tbody>'
        + rowsHtml.join('') + '</tbody></table></div></section>';
    };

    const addBlock = (label, block, isLego) => {
      if (!block) return;
      const kMap = new Map((block.kisten || []).map(k => [k.id, k]));
      const sMap = new Map((block.sets || []).map(s => [s.id, s]));
      const linksByTeil = new Map();
      for (const l of block.teil_sets || []) {
        if (!linksByTeil.has(l.teil_id)) linksByTeil.set(l.teil_id, []);
        linksByTeil.get(l.teil_id).push(l.set_id);
      }
      sections.push(renderTable(label + ' – Teile', ['Nr.', 'Farbe', 'Beschreibung', 'Anzahl', 'Preis', 'Kiste', 'Sets', 'Anleitungen', 'Notiz'],
        (block.teile || []).map(t => {
          const k = kMap.get(t.kiste_id);
          const sTxt = (linksByTeil.get(t.id) || []).map(id => { const s = sMap.get(id); return s ? [s.set_nummer, s.name].filter(Boolean).join(' ') : ''; }).filter(Boolean).join(', ');
          return '<tr><td>' + escHtml(t.teile_nr || (t.nummer_unbekannt ? 'ohne Nr.' : '')) + '</td>'
            + '<td>' + escHtml(t.farbe || '') + '</td>'
            + '<td>' + escHtml(t.beschreibung || '') + '</td>'
            + '<td>' + escHtml(t.anzahl ?? 0) + '</td>'
            + '<td>' + escHtml(t.euro != null ? fmtDec(t.euro) + ' €' : '') + '</td>'
            + '<td>' + escHtml(k ? [k.art, k.nummer, k.name].filter(Boolean).join(' ') : '') + '</td>'
            + '<td>' + escHtml(sTxt) + '</td>'
            + '<td>' + renderAnlHtml(t) + '</td>'
            + '<td>' + escHtml(t.notiz || '') + '</td></tr>';
        })));
      const setHead = ['Bereich', 'Nummer', 'Name', 'Beschreibung', 'Anleitungen', 'Notiz'].concat(isLego ? ['Jahr', 'Teile'] : []);
      sections.push(renderTable(label + ' – Reserve & Sets', setHead,
        (block.sets || []).map(s => '<tr><td>' + escHtml(s.art === 'set' ? 'Sets' : 'Reserve') + '</td>'
          + '<td>' + escHtml(s.set_nummer || '') + '</td>'
          + '<td>' + escHtml(s.name || '') + '</td>'
          + '<td>' + escHtml(s.beschreibung || '') + '</td>'
          + '<td>' + renderAnlHtml(s) + '</td>'
          + '<td>' + escHtml(s.notiz || '') + '</td>'
          + (isLego ? '<td>' + escHtml(s.jahr ?? '') + '</td><td>' + escHtml(s.teile_anzahl ?? '') + '</td>' : '')
          + '</tr>')));
    };

    addBlock('🧸 Playmobil', data.playmobil, false);
    addBlock('🧱 LEGO', data.lego, true);

    if (data.vorrat) {
      const oMap = new Map((data.vorrat.orte || []).map(o => [o.id, o]));
      sections.push(renderTable('🥫 Vorratskammer', ['Name', 'Kategorie', 'Menge', 'Einheit', 'MHD', 'Ort', 'Preis', 'Notiz'],
        (data.vorrat.artikel || []).map(it => '<tr><td>' + escHtml(it.name || '') + '</td>'
          + '<td>' + escHtml(it.kategorie || '') + '</td>'
          + '<td>' + escHtml(it.menge ?? 0) + '</td>'
          + '<td>' + escHtml(it.einheit || '') + '</td>'
          + '<td>' + escHtml(it.mhd || '') + '</td>'
          + '<td>' + escHtml(oMap.get(it.ort_id)?.name || '') + '</td>'
          + '<td>' + escHtml(it.preis != null ? fmtDec(it.preis) + ' €' : '') + '</td>'
          + '<td>' + escHtml(it.notiz || '') + '</td></tr>')));
    }

    if (data.custom) {
      const bMap = new Map((data.custom.bereiche || []).map(b => [b.id, b]));
      const oMap = new Map((data.custom.orte || []).map(o => [o.id, o]));
      sections.push(renderTable('📁 Eigene Bereiche', ['Bereich', 'Titel', 'Ort', 'Notiz'],
        (data.custom.eintraege || []).map(e => '<tr><td>' + escHtml(bMap.get(e.bereich_id)?.name || '') + '</td>'
          + '<td>' + escHtml(e.titel || '') + '</td>'
          + '<td>' + escHtml(oMap.get(e.ort_id)?.name || '') + '</td>'
          + '<td>' + escHtml(e.notiz || '') + '</td></tr>')));
    }

    const totalRows = sheets.reduce((sum, s) => sum + s.rows.length, 0);
    return '<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>Sortiva Übersicht – ' + escHtml(ymd()) + '</title>'
      + '<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:1.2rem;background:#f5f7fb;color:#1b2430;line-height:1.4}'
      + 'header{display:flex;flex-wrap:wrap;gap:.8rem;align-items:center;justify-content:space-between;background:#fff;padding:1rem 1.2rem;border-radius:14px;box-shadow:0 2px 8px rgba(0,0,0,.06);margin-bottom:1rem}'
      + 'h1{margin:0;font-size:1.35rem}h2{margin:1.2rem 0 .5rem;font-size:1.1rem}.cnt{color:#607080;font-weight:400}.muted{color:#607080;font-size:.9rem}'
      + '.bar{display:flex;flex-wrap:wrap;gap:.6rem;margin-bottom:1rem}.bar input{flex:1 1 220px;padding:.6rem .8rem;border:1px solid #cfd8e3;border-radius:10px;font:inherit}'
      + '.btn{background:#1565c0;color:#fff;border:0;border-radius:10px;padding:.6rem 1rem;font:inherit;font-weight:600;cursor:pointer}'
      + 'section{background:#fff;padding:1rem;border-radius:14px;box-shadow:0 2px 8px rgba(0,0,0,.05);margin-bottom:1rem}'
      + '.tw{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:.9rem}th,td{text-align:left;padding:.45rem .55rem;border-bottom:1px solid #e6ebf1;vertical-align:top}'
      + 'th{background:#f0f4f9;position:sticky;top:0}a{color:#1565c0}@media print{body{background:#fff;padding:0}header,section{box-shadow:none;padding:.4rem 0}.noprint{display:none!important}}</style>'
      + '</head><body>'
      + '<header><div><h1>📦 Sortiva – Lokale Übersicht</h1><div class="muted">Erstellt am ' + escHtml(new Date(data.meta.exported_at).toLocaleString('de-DE'))
      + (data.meta.owner_email ? ' · ' + escHtml(data.meta.owner_email) : '') + ' · ' + totalRows + ' Einträge</div></div>'
      + '<button class="btn noprint" onclick="window.print()">🖨️ Als PDF drucken</button></header>'
      + '<div class="bar noprint"><input id="q" type="search" placeholder="In dieser Übersicht suchen …" oninput="filterRows(this.value)"></div>'
      + sections.join('')
      + '<p class="muted" style="text-align:center">Hinweis: Hochgeladene Fotos und PDF-Anleitungen bleiben in deiner Sortiva-App gespeichert.</p>'
      + '<script>function filterRows(v){v=String(v||"").toLowerCase().trim();document.querySelectorAll("tbody tr").forEach(function(tr){tr.style.display=!v||tr.textContent.toLowerCase().indexOf(v)!==-1?"":"none";});}<\/script>'
      + '</body></html>';
  }

  // ---------- Dialog „Daten herunterladen“ ----------
  function openExportDialog(defaultScope = 'all') {
    const allChecked = defaultScope === 'all';
    const isSel = sc => allChecked || defaultScope === sc;
    const d = document.createElement('dialog');
    d.className = 'expdlg';
    d.innerHTML = '<form method="dialog">'
      + '<h2 style="margin-top:0">⬇️ Daten herunterladen</h2>'
      + '<p class="muted" style="margin-top:0;font-size:.9rem">Lade deine Sammlung direkt auf deinen PC oder dein Handy herunter – in dem Format, das du brauchst.</p>'
      + '<label style="font-weight:700;display:block;margin-bottom:.35rem">Welche Bereiche?</label>'
      + '<div class="exp-scopes">'
      + '<label class="exp-chk"><input type="checkbox" id="expAll" ' + (allChecked ? 'checked' : '') + '> <b>Alle Bereiche</b></label>'
      + '<label class="exp-chk"><input type="checkbox" data-scope="playmobil" ' + (isSel('playmobil') ? 'checked' : '') + '> 🧸 Playmobil</label>'
      + '<label class="exp-chk"><input type="checkbox" data-scope="lego" ' + (isSel('lego') ? 'checked' : '') + '> 🧱 LEGO</label>'
      + '<label class="exp-chk"><input type="checkbox" data-scope="vorrat" ' + (isSel('vorrat') ? 'checked' : '') + '> 🥫 Vorratskammer</label>'
      + '<label class="exp-chk"><input type="checkbox" data-scope="custom" ' + (isSel('custom') ? 'checked' : '') + '> 📁 Eigene Bereiche</label>'
      + '</div>'
      + '<label style="font-weight:700;display:block;margin:.85rem 0 .4rem">Format wählen</label>'
      + '<div class="exp-formats">'
      + '<button type="button" class="exp-btn" data-fmt="xlsx"><span class="exp-ico">📊</span><span class="exp-txt"><b>Excel-Tabelle (.xlsx)</b><small>Mehrere Blätter, direkt für Excel &amp; LibreOffice</small></span></button>'
      + '<button type="button" class="exp-btn" data-fmt="json"><span class="exp-ico">💾</span><span class="exp-txt"><b>Vollständiges Backup (.json)</b><small>Alle Daten, Verknüpfungen &amp; Anleitungen-Infos zum Archivieren</small></span></button>'
      + '<button type="button" class="exp-btn" data-fmt="csv"><span class="exp-ico">📑</span><span class="exp-txt"><b>CSV-Tabellen als ZIP (.zip)</b><small>Einzelne CSV-Dateien (UTF-8, Semikolon) für jedes Programm</small></span></button>'
      + '<button type="button" class="exp-btn" data-fmt="html"><span class="exp-ico">🖨️</span><span class="exp-txt"><b>Druckbare Übersicht / PDF (.html)</b><small>Offline im Browser öffnen, durchsuchen oder als PDF drucken</small></span></button>'
      + '</div>'
      + '<p id="expStatus" class="muted" style="font-size:.85rem;margin:.6rem 0 0" aria-live="polite"></p>'
      + '<p class="muted" style="font-size:.82rem;margin:.55rem 0 0">Hinweis: Hochgeladene Fotos und PDF-Anleitungen bleiben sicher in der App gespeichert und werden im Export als Verweis/Link aufgeführt.</p>'
      + '<div class="row dlgbtns"><button type="button" class="btn secondary grow" id="expClose">Schließen</button></div>'
      + '</form>';
    document.body.appendChild(d);
    d.showModal();

    const allCb = d.querySelector('#expAll');
    const scCbs = [...d.querySelectorAll('[data-scope]')];
    const status = d.querySelector('#expStatus');
    const fmtBtns = [...d.querySelectorAll('[data-fmt]')];

    allCb.onchange = () => scCbs.forEach(c => { c.checked = allCb.checked; });
    scCbs.forEach(c => c.onchange = () => { allCb.checked = scCbs.every(x => x.checked); });
    d.querySelector('#expClose').onclick = () => d.close();
    d.addEventListener('close', () => d.remove());

    fmtBtns.forEach(btn => btn.onclick = async () => {
      const scopes = scCbs.filter(c => c.checked).map(c => c.dataset.scope);
      if (!scopes.length) return toast('Bitte mindestens einen Bereich auswählen.');
      const fmt = btn.dataset.fmt;
      fmtBtns.forEach(b => b.disabled = true);
      status.textContent = 'Daten werden vollständig geladen …';
      try {
        const data = await collectExportData(scopes);
        status.textContent = 'Datei wird erstellt …';
        if (fmt === 'json') {
          const fname = 'sortiva-export-' + ymd() + '.json';
          triggerDownload(new Blob([buildExportJson(data)], { type: 'application/json;charset=utf-8' }), fname);
          toast('JSON-Backup gespeichert: ' + fname, 4000);
        } else if (fmt === 'csv') {
          const fname = 'sortiva-csv-' + ymd() + '.zip';
          triggerDownload(new Blob([buildExportCsvZip(data)], { type: 'application/zip' }), fname);
          toast('CSV-ZIP gespeichert: ' + fname, 4000);
        } else if (fmt === 'html') {
          const fname = 'sortiva-uebersicht-' + ymd() + '.html';
          triggerDownload(new Blob([buildExportHtml(data)], { type: 'text/html;charset=utf-8' }), fname);
          toast('Übersicht gespeichert: ' + fname, 4000);
        } else if (fmt === 'xlsx') {
          const fname = await exportXlsxFile(data);
          toast('Excel-Datei gespeichert: ' + fname, 4000);
        }
        status.textContent = 'Download gestartet ✔';
      } catch (e) {
        status.textContent = '';
        if (typeof fail === 'function') fail(e); else console.error(e);
      } finally {
        fmtBtns.forEach(b => b.disabled = false);
      }
    });
  }

  window.openExportDialog = openExportDialog;
  window.SortivaExport = {
    toCsv,
    buildZip,
    collectExportData,
    buildSheets,
    buildExportJson,
    buildExportCsvZip,
    exportXlsxFile,
    buildExportHtml,
    openExportDialog,
  };
})();
