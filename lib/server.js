import { sheetIdFrom, sheetUrl, fetchTab, mergeColumns, tabRows } from './sheets.js';
// Shared server helpers for Pages Functions: auth, site data, slugs.
import { sendSmtp } from './smtp.js';

const enc = new TextEncoder();

function b64url(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i];
  return r === 0;
}

// Hash format: pbkdf2$<iterations>$<salt b64>$<hash b64>
export async function verifyPassword(password, stored) {
  if (!stored) return false;
  const [algo, iterStr, saltB64, hashB64] = stored.split('$');
  if (algo !== 'pbkdf2') return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(saltB64), iterations: parseInt(iterStr, 10) },
    key,
    256
  );
  return timingSafeEqual(new Uint8Array(bits), fromB64(hashB64));
}

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

const COOKIE = 'site_session';
const SESSION_DAYS = 30;

export async function makeSessionCookie(env, url, email) {
  const payload = b64url(enc.encode(JSON.stringify({ exp: Date.now() + SESSION_DAYS * 864e5, email })));
  const sig = await hmac(env.SESSION_SECRET, payload);
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${payload}.${sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}
export function clearSessionCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

// Returns the logged-in admin's email, or null. Removed admins lose access immediately.
export async function currentAdmin(request, env) {
  if (!env.SESSION_SECRET) return null;
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [payload, sig] = m[1].split('.');
  if (!payload || !sig) return null;
  const expected = await hmac(env.SESSION_SECRET, payload);
  if (!timingSafeEqual(enc.encode(expected), enc.encode(sig))) return null;
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(fromB64(payload)));
  } catch {
    return null;
  }
  if (typeof data.exp !== 'number' || data.exp <= Date.now() || !data.email) return null;
  const row = await env.DB.prepare('SELECT email FROM admins WHERE email = ? AND password_hash IS NOT NULL').bind(data.email).first();
  return row ? row.email : null;
}
export async function isAdmin(request, env) {
  return !!(await currentAdmin(request, env));
}

export async function hashPassword(password) {
  const iterations = 100000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return `pbkdf2$${iterations}$${b64url(salt)}$${b64url(bits)}`;
}

export function randomToken() {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}
export async function sha256(text) {
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export const emailConfigured = (env) => !!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) || !!env.RESEND_API_KEY;

// Sends an email through the site's own mail server (SMTP_*), or Resend if RESEND_API_KEY is set.
// Returns false when no email is configured.
export async function sendEmail(env, { to, subject, html, text }) {
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) return sendSmtp(env, { to, subject, html, text });
  if (!env.RESEND_API_KEY) return false;
  const from = env.EMAIL_FROM;
  if (!from) throw new Error('Set a sender address (EMAIL_FROM) to send email with Resend.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
  });
  if (!res.ok) throw new Error('Email could not be sent: ' + (await res.text()).slice(0, 200));
  return true;
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

export const RESERVED = ['admin', 'api', 'files', 'tags', 'map', 'lists', 'favicon.svg', 'favicon.png'];

export function slugify(title) {
  const s = String(title)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/gi, 'o')
    .replace(/æ/gi, 'ae')
    .replace(/ß/g, 'ss')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!s) return 'page';
  return RESERVED.includes(s.toLowerCase()) ? `${s}-page` : s;
}

// Page and section slugs share one namespace (both live at /<slug>).
export async function uniqueSlug(db, title, except = {}) {
  const base = slugify(title);
  let slug = base;
  let n = 2;
  for (;;) {
    const p = await db.prepare('SELECT id FROM pages WHERE lower(slug) = lower(?)').bind(slug).first();
    const s = await db.prepare('SELECT id FROM sections WHERE lower(slug) = lower(?)').bind(slug).first();
    const pageClash = p && p.id !== except.page;
    const secClash = s && s.id !== except.section;
    if (!pageClash && !secClash) return slug;
    slug = `${base}-${n++}`;
  }
}

// Public settings that the browser may see. Everything else in the settings table stays on the server.
const PUBLIC_SETTINGS = ['site_title', 'language', 'tagline', 'footer', 'lists', 'turnstile_site_key', 'google_sheet'];

export async function getSite(env, admin) {
  const db = env.DB;
  const [settings, sections, pages, files, rows, lastEdits] = await db.batch([
    db.prepare('SELECT key, value FROM settings'),
    db.prepare('SELECT id, name, sort, kind, slug, config, parent_id FROM sections ORDER BY sort, id'),
    db.prepare('SELECT id, section_id, title, slug, content, sort, options, is_home, updated_at, updated_by FROM pages ORDER BY sort, id'),
    db.prepare('SELECT name FROM files ORDER BY name'),
    admin
      ? db.prepare('SELECT id, section_id, data, status, updated_at FROM table_rows ORDER BY id')
      : db.prepare("SELECT id, section_id, data, status, updated_at FROM table_rows WHERE status = 'live' ORDER BY id"),
    // The latest change in each table, for "Last edited by ..." under the table.
    db.prepare('SELECT c.section_id, c.editor_name AS name, c.at FROM row_changes c JOIN (SELECT section_id, MAX(id) AS id FROM row_changes GROUP BY section_id) m ON m.id = c.id'),
  ]);
  const edited = new Map(lastEdits.results.map((r) => [r.section_id, { name: r.name, at: r.at }]));
  const s = Object.fromEntries(settings.results.map((r) => [r.key, r.value]));
  const secs = sections.results.map((x) => ({ ...x, kind: x.kind || 'pages', config: safeJson(x.config), last_edit: edited.get(x.id) || null }));
  // Tables linked to a tab of the site's Google Sheet: columns and rows come from the sheet.
  const sheetId = sheetIdFrom(s.google_sheet);
  const sheetRows = [];
  const fromSheet = new Set();
  await Promise.all(
    secs
      .filter((x) => x.kind === 'table' && x.config.sheet && x.config.sheet.gid)
      .map(async (x) => {
        fromSheet.add(x.id);
        x.last_edit = null;
        x.sheet_url = sheetId ? sheetUrl(sheetId, x.config.sheet.gid) : null;
        if (!sheetId) return (x.sheet_error = 'No Google Sheet is linked in Settings.');
        try {
          const tab = await fetchTab(env, sheetId, x.config.sheet.gid);
          const columns = mergeColumns(x.config, tab.headers);
          x.config = { ...x.config, columns: columns.map(({ _i, ...c }) => c) };
          // Each row is named by the sheet's first column.
          const first = columns.reduce((m, c) => (!m || c._i < m._i ? c : m), null);
          if (first) x.config.title = first.key;
          sheetRows.push(...tabRows(x.id, tab.headers, tab.rows, columns));
        } catch (err) {
          x.sheet_error = err.message;
          x.config = { ...x.config, columns: (x.config.columns || []).filter((c) => !c.auto) };
        }
      })
  );
  // Private ("hidden") columns are only sent to admins.
  const hidden = new Map();
  if (!admin) for (const x of secs) hidden.set(x.id, ((x.config && x.config.columns) || []).filter((c) => c.hidden).map((c) => c.key));
  const strip = (secId, data) => {
    const keys = hidden.get(secId);
    if (!keys || !keys.length) return data;
    const out = { ...data };
    for (const k of keys) delete out[k];
    return out;
  };
  const pub = Object.fromEntries(PUBLIC_SETTINGS.filter((k) => s[k]).map((k) => [k, s[k]]));
  // Whether the site can send email (password reset links); the login page only offers it then.
  if ((s.smtp_host || env.SMTP_HOST) && (s.smtp_pass || env.SMTP_PASS)) pub.email = true;
  return {
    title: s.site_title || 'My site',
    lang: s.language || 'en',
    settings: pub,
    admin: !!admin,
    me: typeof admin === 'string' ? admin : null,
    sections: secs,
    pages: pages.results.map((p) => ({ ...p, options: safeJson(p.options), is_home: !!p.is_home })),
    rows: [
      ...rows.results.filter((r) => !fromSheet.has(r.section_id)).map((r) => ({ id: r.id, section_id: r.section_id, data: strip(r.section_id, safeJson(r.data)), status: r.status, updated_at: r.updated_at })),
      ...sheetRows,
    ],
    files: files.results.map((f) => f.name),
  };
}

export function safeJson(s) {
  try {
    return JSON.parse(s || '{}') || {};
  } catch {
    return {};
  }
}

// Rewrite [[Old]] / [[Old|x]] / [[Old#h]] / [[folder/Old]] to the new title across all pages.
export function rewriteLinks(content, oldTitle, newTitle) {
  const esc = oldTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(!?\\[\\[)(?:[^\\]|#\\n]*/)?${esc}((?:#[^\\]|\\n]*)?(?:\\|[^\\]\\n]*)?\\]\\])`, 'gi');
  return content.replace(re, `$1${newTitle}$2`);
}

// Optional visitor password: a cookie holding a hash of the password and the site secret.
export async function gateValue(env, settings) {
  return sha256('gate:' + settings.visitor_password + ':' + (env.SESSION_SECRET || ''));
}
export async function passedGate(request, env, settings) {
  const m = (request.headers.get('Cookie') || '').match(/(?:^|;\s*)site_gate=([^;]+)/);
  return !!m && m[1] === (await gateValue(env, settings));
}
