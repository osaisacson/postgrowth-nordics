// Tables that live in a Google Sheet: one tab per table. The sheet must be shared as
// "Anyone with the link can view". People add and edit rows in the sheet itself; the site
// reads each tab as CSV (cached at Cloudflare's edge for a minute, so the sheet is not hit on
// every page view) and shows it in the site's own design.

export const sheetIdFrom = (v) => {
  const s = String(v || '').trim();
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(s) || /^([a-zA-Z0-9_-]{20,})$/.exec(s);
  return m ? m[1] : null;
};
export const gidFrom = (v) => {
  const m = /[#&?]gid=(\d+)/.exec(String(v || ''));
  return m ? m[1] : null;
};
export const sheetUrl = (id, gid) => `https://docs.google.com/spreadsheets/d/${id}/edit${gid ? '#gid=' + gid : ''}`;

// RFC 4180 CSV: quoted fields, "" for a quote, newlines inside quotes.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') (cell += '"'), i++;
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell), rows.push(row), (row = []), (cell = '');
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows;
}

// One tab as { headers, rows: [[cells]] }. The header row is the first of the top rows with at
// least two filled-in cells, so an instruction line above the column names is skipped.
export async function fetchTab(env, sheetId, gid) {
  const base = env.SHEET_BASE || 'https://docs.google.com';
  const url = `${base}/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`;
  const res = await fetch(url, { redirect: 'follow', cf: { cacheTtl: 60, cacheEverything: true } });
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || type.includes('text/html')) throw new Error('The Google Sheet tab could not be read. Check that the sheet is shared as "Anyone with the link can view" and that the tab exists.');
  const all = parseCsv(await res.text());
  let h = all.slice(0, 6).findIndex((r) => r.filter((c) => c.trim()).length >= 2);
  if (h < 0) h = 0;
  const headers = (all[h] || []).map((c) => c.trim());
  const rows = all.slice(h + 1).filter((r) => r.some((c) => c.trim()));
  return { headers, rows };
}

const norm = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
export const keyOf = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'col';

// A column kept up to date by the sheet's script; used as the row's "last changed" date, not shown as a column.
const MODIFIED = /^(sheet )?modified$|^last (changed|modified)$/i;

// A first guess at a column's type from its name, for tabs linked to the site.
export function guessType(header) {
  const h = norm(header);
  if (/e-?mail/.test(h)) return 'email';
  if (/\b(url|link|links|website|web)\b/.test(h)) return 'url';
  if (/\b(topics?|tags?|country|countries|keywords?|themes?)\b/.test(h)) return 'tags';
  if (/\b(description|comments?|notes?|citation|about|summary|bio)\b/.test(h)) return 'long';
  if (/\b(date|when|starts?|ends?)\b/.test(h)) return 'date';
  if (/\b(image|photo|picture|logo)\b/.test(h)) return 'image';
  return 'text';
}

// The site's columns for a tab: the sheet decides which columns exist and their order; the
// section's config keeps how each one is shown (name on the site, type, badges, groups...).
// A config column is matched to a sheet column by its `column` (the header in the sheet) or label.
export function mergeColumns(config, headers) {
  const known = config.columns || [];
  const used = new Set();
  const out = [];
  headers.forEach((hd, i) => {
    if (!hd || MODIFIED.test(hd)) return;
    let col = known.find((c) => !used.has(c.key) && norm(c.column || c.label) === norm(hd)) || known.find((c) => !used.has(c.key) && c.key === keyOf(hd));
    // A column renamed in the sheet: exactly one known column is gone and this header is new, so it keeps its settings.
    if (!col) {
      const gone = known.filter((c) => !headers.some((h) => norm(h) === norm(c.column || c.label) || keyOf(h) === c.key));
      const fresh = headers.filter((h) => h && !MODIFIED.test(h) && !known.some((c) => norm(h) === norm(c.column || c.label) || keyOf(h) === c.key));
      if (gone.length === 1 && fresh.length === 1 && !used.has(gone[0].key)) col = gone[0].label === (gone[0].column || gone[0].label) ? { ...gone[0], label: hd } : gone[0];
    }
    if (col) used.add(col.key);
    else {
      let key = keyOf(hd);
      while (out.some((c) => c.key === key)) key += '_2';
      const type = guessType(hd);
      col = { key, label: hd, type, list: type !== 'long', required: false, hidden: false, link_to: null, hint: '' };
    }
    // The column's name on the site is always its name in the sheet.
    out.push({ ...col, label: hd, column: hd, _i: i });
  });
  // Columns the site already knows keep the order set on the site; new sheet columns come last.
  const pos = (c) => {
    const k = known.findIndex((x) => x.key === c.key);
    return k < 0 ? known.length + c._i : k;
  };
  return out.sort((a, b) => pos(a) - pos(b));
}

// Dates as the site stores them, "2026-12-10" or "2026-12-10 18:00", whatever way they are written in
// the sheet: 2026-12-10, 10/12/2026 or 10.12.2026 (day first, unless the first number can't be a month).
export function sheetDate(v) {
  const s = String(v || '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(s);
  let y, mo, d, h, mi;
  if (m) [, y, mo, d, h, mi] = m;
  else if ((m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?/.exec(s))) {
    [, d, mo, y, h, mi] = m;
    if (+mo > 12 && +d <= 12) [d, mo] = [mo, d];
  } else {
    const x = new Date(s);
    if (isNaN(x)) return s;
    [y, mo, d] = [x.getFullYear(), x.getMonth() + 1, x.getDate()];
  }
  const p = (n) => String(n).padStart(2, '0');
  return `${y}-${p(mo)}-${p(d)}` + (h !== undefined && (+h || +mi) ? ` ${p(h)}:${mi}` : '');
}

const stamp = (v) => {
  const d = new Date(String(v || '').trim());
  return isNaN(d) ? null : d.toISOString().slice(0, 19).replace('T', ' ');
};

// Rows of a tab in the site's row format. Ids are stable while the rows keep their place in the sheet.
export function tabRows(sectionId, headers, rows, columns) {
  const mod = headers.findIndex((h) => MODIFIED.test(h));
  return rows.map((cells, n) => {
    const data = {};
    for (const c of columns) {
      const v = (cells[c._i] || '').trim();
      if (v) data[c.key] = c.type === 'date' ? sheetDate(v) : v;
    }
    return { id: sectionId * 100000 + n + 1, section_id: sectionId, data, status: 'live', updated_at: mod >= 0 ? stamp(cells[mod]) : null };
  });
}
