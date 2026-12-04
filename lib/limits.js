// Limits that protect the site from floods of rows or edits, and keep it far inside
// Cloudflare's free plan (100,000 requests a day, 5 GB of database). Admins can lower
// or raise them in Settings, but never above `max`.
import { sha256 } from './server.js';

export const LIMITS = {
  visitor_hour: { value: 60, max: 500 }, // rows added, edited or deleted by one visitor per hour (each saved row counts once)
  visitor_day: { value: 200, max: 2000 }, // ... per day
  site_day: { value: 1000, max: 10000 }, // by all visitors together per day
  rows_per_table: { value: 3000, max: 20000 },
  field_chars: { value: 2000, max: 10000 }, // characters per cell
  files_mb: { value: 2000, max: 4000 }, // all uploaded files together (free plan: 5000 MB database)
};

export function readLimits(settings) {
  const out = {};
  for (const [k, def] of Object.entries(LIMITS)) {
    const v = parseInt(settings['limit_' + k], 10);
    out[k] = Number.isFinite(v) && v >= 0 ? Math.min(v, def.max) : def.value;
  }
  return out;
}

// An anonymous id per visitor: a hash of their IP address and the site's secret. The IP itself is never stored.
export async function visitorId(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  return (await sha256('visitor:' + ip + ':' + (env.SESSION_SECRET || ''))).slice(0, 16);
}

const hourKey = () => Math.floor(Date.now() / 3600e3);
const dayKey = () => Math.floor(Date.now() / 864e5);

async function counter(db, key) {
  const r = await db.prepare('SELECT count FROM rate_counters WHERE key = ? AND expires_at > ?').bind(key, Date.now()).first();
  return r ? r.count : 0;
}

// Returns an error message if this visitor (or the site as a whole) has used up its allowance, else null.
export async function checkPublicWrite(db, visitor, limits, t) {
  if ((await counter(db, `v:${visitor}:h:${hourKey()}`)) >= limits.visitor_hour) return t('You have made many changes in a short time. Try again in an hour.');
  if ((await counter(db, `v:${visitor}:d:${dayKey()}`)) >= limits.visitor_day) return t('You have made many changes today. Try again tomorrow.');
  if ((await counter(db, `all:d:${dayKey()}`)) >= limits.site_day) return t('The site has reached its limit of public changes for today. Try again tomorrow.');
  return null;
}

export async function countPublicWrite(db, visitor) {
  const now = Date.now();
  const bump = (key, ttl) =>
    db
      .prepare('INSERT INTO rate_counters (key, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = count + 1')
      .bind(key, now + ttl);
  await db.batch([
    bump(`v:${visitor}:h:${hourKey()}`, 3600e3),
    bump(`v:${visitor}:d:${dayKey()}`, 864e5),
    bump(`all:d:${dayKey()}`, 864e5),
    db.prepare('DELETE FROM rate_counters WHERE expires_at < ?').bind(now),
  ]);
}

export async function tableFull(db, sectionId, limits) {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM table_rows WHERE section_id = ?').bind(sectionId).first();
  return r.n >= limits.rows_per_table;
}

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

// Keeps only the table's own columns, trims and checks each value. Returns { data } or { error }.
// `previous` keeps values of hidden columns that the form didn't send.
export function cleanRow(config, input, limits, t, previous = null) {
  const data = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const col of config.columns || []) {
    let v = src[col.key];
    if (v === undefined && previous) v = previous[col.key];
    v = String(v ?? '').replace(CONTROL, '').replace(/\r\n?/g, '\n');
    v = col.type === 'long' ? v.trim() : v.replace(/\s+/g, ' ').trim();
    if (v.length > limits.field_chars) return { error: t('"{col}" is too long (max {n} characters).', { col: col.label, n: limits.field_chars }) };
    if (!v && (col.required || col.key === config.title)) return { error: t('"{col}" must be filled in.', { col: col.label }) };
    if (v && col.type === 'url') {
      for (const u of v.split(/[\s,]+/).filter(Boolean)) {
        const full = /^www\./i.test(u) ? 'https://' + u : u;
        if (!/^https?:\/\/[^\s]+$/i.test(full)) return { error: t('"{col}" must be a web address starting with http:// or https://.', { col: col.label }) };
      }
    }
    if (v && col.type === 'image' && (!previous || previous[col.key] !== v) && !(/^https:\/\/[^\s]+$/i.test(v) || /^[^\/\\:]+\.(png|jpe?g|gif|webp|avif|svg)$/i.test(v)))
      return { error: t('"{col}" must be an image link starting with https://.', { col: col.label }) };
    if (v && col.type === 'date' && (!previous || previous[col.key] !== v) && !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(v)) return { error: t('"{col}" must be a date.', { col: col.label }) };
    if (v && col.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { error: t('"{col}" must be an email address.', { col: col.label }) };
    if (v) data[col.key] = v;
  }
  return { data };
}
