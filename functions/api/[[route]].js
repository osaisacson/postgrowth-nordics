import { sheetIdFrom, gidFrom, fetchTab, mergeColumns } from '../../lib/sheets.js';
// The site's API: login, pages, sections, built-in tables, files, admins and settings.
// Public visitors may only read, log in, and (where a table allows it) add or edit table rows,
// within the limits in lib/limits.js.
import {
  verifyPassword,
  makeSessionCookie,
  clearSessionCookie,
  currentAdmin,
  hashPassword,
  randomToken,
  sha256,
  sendEmail,
  emailConfigured,
  json,
  uniqueSlug,
  getSite,
  rewriteLinks,
  safeJson,
  gateValue,
  passedGate,
} from '../../lib/server.js';
import { makeT } from '../../lib/i18n.js';
import { LIMITS, readLimits, checkPublicWrite, countPublicWrite, visitorId, cleanRow, tableFull } from '../../lib/limits.js';

const CHUNK = 1000 * 1000; // bytes per stored chunk (D1 rows max out at 2 MB)
const MAX_FILE = 25 * 1000 * 1000;

export async function onRequest(context) {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const parts = (params.route || []).map(decodeURIComponent);
  const method = request.method;
  const db = env.DB;
  const settings = await loadSettings(db);
  const t = makeT(settings.language || 'en');
  const me = await currentAdmin(request, env);
  const admin = !!me;
  const ctx = { request, env, url, parts, method, me, db, settings, t, waitUntil: (p) => context.waitUntil(p) };

  try {
    // Simple CSRF guard: browsers can't add custom headers cross-site without a CORS preflight we never allow.
    if (method !== 'GET' && request.headers.get('X-Site') !== '1') return json({ error: 'Bad request' }, 400);

    // ---- public ----
    if (parts[0] === 'gate' && method === 'POST') return visitorGate(ctx);
    if (parts[0] === 'login' && method === 'POST') return login(ctx);
    if (parts[0] === 'logout' && method === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
    if (parts[0] === 'me') return json({ admin, email: me });
    if (parts[0] === 'password' && parts[1] === 'forgot' && method === 'POST') return forgotPassword(ctx);
    if (parts[0] === 'password' && parts[1] === 'set' && method === 'POST') return setPassword(ctx);
    if (parts[0] === 'password' && parts[1] === 'check' && method === 'GET') {
      const tok = await readToken(db, url.searchParams.get('token'));
      return tok ? json({ email: tok.email, purpose: tok.purpose }) : json({ error: t('The link is invalid or has expired.') }, 400);
    }
    // Everything else is behind the optional visitor password (admins are always let through).
    if (!admin && settings.visitor_password && !(await passedGate(request, env, settings))) return json({ error: 'Password required', gate: true }, 401);
    if (parts[0] === 'site' && method === 'GET') return json(await getSite(env, me));
    if (parts[0] === 'rows' && ['POST', 'PATCH', 'DELETE'].includes(method) && !admin) return publicRowWrite(ctx);

    // ---- everything below needs admin ----
    if (!admin) return json({ error: t('Not logged in') }, 401);
    const body = method === 'POST' || method === 'PATCH' ? await readBody(request) : {};
    ctx.body = body;
    const handled = (await adminRoutes(ctx)) || (await contentRoutes(ctx)) || (await tableRoutes(ctx));
    // Admins' own row changes notify the other admins who asked for it.
    if (handled && handled.ok && method !== 'GET' && (parts[0] === 'rows' || parts[0] === 'changes' || parts[0] === 'tables'))
      ctx.waitUntil(notifyChanges(env, db, settings, t, url.origin));
    if (handled) return handled;
    return json({ error: 'Not found' }, 404);
  } catch (err) {
    return json({ error: String(err && err.message ? err.message : err) }, 500);
  }
}

async function readBody(request) {
  const type = request.headers.get('Content-Type') || '';
  if (type.includes('application/json')) return request.json().catch(() => ({}));
  if (type.includes('multipart/form-data')) return { form: await request.formData() };
  return {};
}

// ---------------------------------------------------------------- settings

const PRIVATE_KEYS = ['smtp_pass', 'visitor_password', 'turnstile_secret'];
async function loadSettings(db) {
  const r = await db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(r.results.map((x) => [x.key, x.value]));
}
async function putSettings(db, pairs) {
  if (!pairs.length) return;
  await db.batch(
    pairs.map(([k, v]) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, String(v)))
  );
}
// Email config lives in Settings (DB), falling back to the Cloudflare secrets.
function mailEnvFrom(env, s) {
  return {
    ...env,
    EMAIL_FROM: s.email_from || env.EMAIL_FROM,
    SMTP_HOST: s.smtp_host || env.SMTP_HOST,
    SMTP_PORT: s.smtp_port || env.SMTP_PORT,
    SMTP_USER: s.smtp_user || env.SMTP_USER,
    SMTP_PASS: s.smtp_pass || env.SMTP_PASS,
  };
}
const siteTitle = (s) => s.site_title || 'My site';

// ---------------------------------------------------------------- visitor password (optional)

async function visitorGate({ request, env, url, db, settings, t }) {
  const ip = 'gate:' + (request.headers.get('CF-Connecting-IP') || 'local');
  if (await rateLimited(db, ip, 10)) return json({ error: t('Too many attempts. Wait 15 minutes.') }, 429);
  const body = await request.json().catch(() => ({}));
  if (!settings.visitor_password || String(body.password || '') !== settings.visitor_password) {
    await countAttempt(db, ip);
    return json({ error: t('Wrong password') }, 401);
  }
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return json({ ok: true }, 200, { 'Set-Cookie': `site_gate=${await gateValue(env, settings)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${90 * 86400}${secure}` });
}

// ---------------------------------------------------------------- auth

const WINDOW = 15 * 60 * 1000;
async function rateLimited(db, key, max) {
  const row = await db.prepare('SELECT fails, last_at FROM login_attempts WHERE ip = ?').bind(key).first();
  return row && row.fails >= max && Date.now() - row.last_at < WINDOW;
}
async function countAttempt(db, key) {
  const now = Date.now();
  const row = await db.prepare('SELECT fails, last_at FROM login_attempts WHERE ip = ?').bind(key).first();
  const fails = row && now - row.last_at < WINDOW ? row.fails + 1 : 1;
  await db
    .prepare('INSERT INTO login_attempts (ip, fails, last_at) VALUES (?, ?, ?) ON CONFLICT(ip) DO UPDATE SET fails = excluded.fails, last_at = excluded.last_at')
    .bind(key, fails, now)
    .run();
}
const normEmail = (e) => String(e || '').trim().toLowerCase();
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// The first admin comes from the ADMIN_EMAIL / ADMIN_PASSWORD_HASH secrets; after that, admins live in the database.
async function bootstrapOwner(env) {
  const any = await env.DB.prepare('SELECT 1 FROM admins LIMIT 1').first();
  if (!any && env.ADMIN_EMAIL && env.ADMIN_PASSWORD_HASH) {
    await env.DB.prepare('INSERT OR IGNORE INTO admins (email, password_hash, notify) VALUES (?, ?, 1)').bind(normEmail(env.ADMIN_EMAIL), env.ADMIN_PASSWORD_HASH).run();
  }
}

async function login({ request, env, url, db, t }) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (await rateLimited(db, ip, 8)) return json({ error: t('Too many attempts. Wait 15 minutes.') }, 429);
  await bootstrapOwner(env);
  const body = await request.json().catch(() => ({}));
  const email = normEmail(body.email);
  const row = await db.prepare('SELECT password_hash FROM admins WHERE email = ?').bind(email).first();
  const ok = row && row.password_hash && (await verifyPassword(String(body.password || ''), row.password_hash));
  if (!ok) {
    await countAttempt(db, ip);
    await new Promise((r) => setTimeout(r, 600));
    return json({ error: t('Wrong email or password') }, 401);
  }
  await db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run();
  return json({ ok: true }, 200, { 'Set-Cookie': await makeSessionCookie(env, url, email) });
}

async function issueToken(db, email, purpose, hours) {
  const token = randomToken();
  await db.batch([
    db.prepare('DELETE FROM auth_tokens WHERE email = ? AND purpose = ?').bind(email, purpose),
    db.prepare('INSERT INTO auth_tokens (token_hash, email, purpose, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), email, purpose, Date.now() + hours * 3600e3),
  ]);
  return token;
}
async function readToken(db, token) {
  if (!token) return null;
  const row = await db.prepare('SELECT email, purpose, expires_at FROM auth_tokens WHERE token_hash = ?').bind(await sha256(String(token))).first();
  return row && row.expires_at > Date.now() ? row : null;
}

function emailLayout(title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f8f7;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#222;line-height:1.55">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e4e7e5;border-radius:12px;padding:28px">
<h1 style="font-family:Georgia,serif;font-size:22px;margin:0 0 16px">${title}</h1>${bodyHtml}</div></body></html>`;
}
const btn = (href, label) =>
  `<p style="margin:24px 0"><a href="${href}" style="background:#2b8a55;color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;display:inline-block;font-weight:600">${label}</a></p>`;
const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function inviteEmail(t, site, origin, link, inviter) {
  const admin = `${origin}/admin`;
  const steps = ['step1', 'step2', 'step3', 'step4', 'step5', 'step6'].map((k) => t(k, { admin: `<a href="${admin}">${admin}</a>` }));
  const subject = t('You are now an admin of {site}', { site });
  const html = emailLayout(
    escHtml(subject),
    `<p>${escHtml(t('{who} has added you as an admin of {site}. Start by choosing a password:', { who: inviter, site }))}</p>
${btn(link, escHtml(t('Choose password')))}
<p style="font-size:13px;color:#5c625f">${escHtml(t('The link is valid for 7 days.'))}</p>
<h2 style="font-family:Georgia,serif;font-size:17px;margin:28px 0 8px">${escHtml(t('How to edit the site'))}</h2>
<ol style="padding-left:20px">${steps.map((s) => `<li style="margin:6px 0">${s}</li>`).join('')}</ol>`
  );
  const text = `${t('{who} has added you as an admin of {site}. Start by choosing a password:', { who: inviter, site })}
${link}
(${t('The link is valid for 7 days.')})

${t('How to edit the site')}:
${steps.map((s, i) => `${i + 1}. ${s.replace(/<[^>]+>/g, '')}`).join('\n')}
`;
  return { subject, html, text };
}

function resetEmail(t, site, link, valid) {
  const html = emailLayout(
    escHtml(t('Reset your password')),
    `<p>${escHtml(t('Someone asked to reset the password for your admin account on {site}. Click the button to choose a new password:', { site }))}</p>
${btn(link, escHtml(t('Choose new password')))}
<p style="font-size:13px;color:#5c625f">${escHtml(t('The link is valid for {valid}. If this was not you, you can ignore this email.', { valid }))}</p>`
  );
  const text = `${t('Someone asked to reset the password for your admin account on {site}. Click the button to choose a new password:', { site })}\n${link}\n\n${t('The link is valid for {valid}. If this was not you, you can ignore this email.', { valid })}`;
  return { subject: t('Reset the password for {site}', { site }), html, text };
}

async function forgotPassword({ request, env, url, db, settings, t }) {
  const ip = 'forgot:' + (request.headers.get('CF-Connecting-IP') || 'local');
  if (await rateLimited(db, ip, 5)) return json({ error: t('Too many attempts. Wait 15 minutes.') }, 429);
  await countAttempt(db, ip);
  await bootstrapOwner(env);
  const body = await request.json().catch(() => ({}));
  const email = normEmail(body.email);
  const row = await db.prepare('SELECT email FROM admins WHERE email = ?').bind(email).first();
  const mail = mailEnvFrom(env, settings);
  if (row) {
    const token = await issueToken(db, email, 'reset', 1);
    const msg = resetEmail(t, siteTitle(settings), `${url.origin}/admin/reset?token=${token}`, t('1 hour'));
    await sendEmail(mail, { to: email, ...msg }).catch(() => {});
  }
  // Same answer either way, so the form doesn't reveal who is an admin.
  return json({ ok: true, emailConfigured: emailConfigured(mail) });
}

async function setPassword({ request, env, url, db, t }) {
  const body = await request.json().catch(() => ({}));
  const tok = await readToken(db, body.token);
  if (!tok) return json({ error: t('The link is invalid or has expired. Ask for a new one.') }, 400);
  const password = String(body.password || '');
  if (password.length < 8) return json({ error: t('The password must be at least 8 characters.') }, 400);
  const exists = await db.prepare('SELECT 1 FROM admins WHERE email = ?').bind(tok.email).first();
  if (!exists) return json({ error: t('The account no longer exists.') }, 400);
  await db.batch([
    db.prepare('UPDATE admins SET password_hash = ? WHERE email = ?').bind(await hashPassword(password), tok.email),
    db.prepare('DELETE FROM auth_tokens WHERE email = ?').bind(tok.email),
  ]);
  return json({ ok: true, email: tok.email }, 200, { 'Set-Cookie': await makeSessionCookie(env, url, tok.email) });
}

// ---------------------------------------------------------------- admins, password, settings

async function adminRoutes({ env, url, parts, method, me, db, body, settings, t }) {
  if (parts[0] === 'password' && parts[1] === 'change' && method === 'POST') {
    const row = await db.prepare('SELECT password_hash FROM admins WHERE email = ?').bind(me).first();
    if (!row || !(await verifyPassword(String(body.current || ''), row.password_hash))) return json({ error: t('The current password is not correct.') }, 400);
    if (String(body.password || '').length < 8) return json({ error: t('The password must be at least 8 characters.') }, 400);
    await db.prepare('UPDATE admins SET password_hash = ? WHERE email = ?').bind(await hashPassword(String(body.password)), me).run();
    return json({ ok: true });
  }

  // My account: the change-notification switch for the admin who is logged in.
  if (parts[0] === 'account') {
    if (method === 'PATCH') {
      if ('notify' in body) await db.prepare('UPDATE admins SET notify = ? WHERE email = ?').bind(body.notify ? 1 : 0, me).run();
      if ('name' in body) await db.prepare('UPDATE admins SET name = ? WHERE email = ?').bind(visitorName(body.name) || null, me).run();
      return json({ ok: true });
    }
    const row = await db.prepare('SELECT notify, name FROM admins WHERE email = ?').bind(me).first();
    return json({ email: me, name: (row && row.name) || '', notify: !!(row && row.notify), email_configured: emailConfigured(mailEnvFrom(env, settings)) });
  }

  // Shared option lists (e.g. Topics, Countries), keyed by the tag column's name as a slug.
  // Values in use in the tables are always offered too; these lists add the ones not used yet.
  if (parts[0] === 'lists' && method === 'PATCH') {
    const lists = {};
    if (body.lists && typeof body.lists === 'object')
      for (const [hub, vals] of Object.entries(body.lists).slice(0, 30))
        if (Array.isArray(vals)) lists[String(hub).slice(0, 60)] = [...new Set(vals.map((v) => String(v).replace(/[,;\n]/g, ' ').trim().slice(0, 80)).filter(Boolean))].slice(0, 2000);
    await putSettings(db, [['lists', JSON.stringify(lists)]]);
    return json({ ok: true });
  }
  // Rename a shared value everywhere it is used (every tag column with that name, in every table).
  if (parts[0] === 'lists' && parts[1] === 'rename' && method === 'POST') {
    const hub = String(body.hub || ''), from = String(body.from || '').trim(), to = String(body.to || '').replace(/[,;\n]/g, ' ').trim().slice(0, 80);
    if (!hub || !from || !to) return json({ error: t('Name is missing') }, 400);
    const slug = (x) => String(x || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
    const lower = (x) => x.normalize('NFC').toLowerCase();
    const secs = (await db.prepare("SELECT id, config FROM sections WHERE kind = 'table'").all()).results;
    let changed = 0;
    for (const sec of secs) {
      const cfg = safeJson(sec.config);
      const keys = (cfg.columns || []).filter((c) => c.type === 'tags' && slug(c.label) === hub).map((c) => c.key);
      if (!keys.length) continue;
      const rows = (await db.prepare('SELECT * FROM table_rows WHERE section_id = ?').bind(sec.id).all()).results;
      const stmts = [];
      for (const row of rows) {
        const data = safeJson(row.data);
        let hit = false;
        for (const k of keys) {
          if (!data[k]) continue;
          const parts2 = String(data[k]).split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
          const next = [...new Set(parts2.map((x) => (lower(x) === lower(from) ? to : x)))];
          if (next.join(', ') !== parts2.join(', ')) (data[k] = next.join(', ')), (hit = true);
        }
        if (!hit) continue;
        changed++;
        stmts.push(db.prepare("UPDATE table_rows SET data = ?, updated_at = datetime('now') WHERE id = ?").bind(JSON.stringify(data), row.id));
        stmts.push(await logChange(db, { section_id: sec.id, row_id: row.id, action: 'edit', before: rowSnapshot(row), after: JSON.stringify({ data, status: row.status }), admin: me }));
      }
      if (stmts.length) await db.batch(stmts);
    }
    const lists = safeJson(settings.lists);
    if (Array.isArray(lists[hub])) lists[hub] = [...new Set(lists[hub].map((x) => (lower(x) === lower(from) ? to : x)))];
    await putSettings(db, [['lists', JSON.stringify(lists)]]);
    return json({ ok: true, changed });
  }

  if (parts[0] === 'settings') {
    const mail = mailEnvFrom(env, settings);
    if (method === 'GET') {
      const out = {};
      for (const [k, v] of Object.entries(settings)) if (!PRIVATE_KEYS.includes(k)) out[k] = v;
      return json({
        ...out,
        site_title: siteTitle(settings),
        language: settings.language || 'en',
        smtp_pass_set: !!(settings.smtp_pass || env.SMTP_PASS),
        turnstile_secret_set: !!(settings.turnstile_secret || env.TURNSTILE_SECRET),
        visitor_password: settings.visitor_password || '',
        email_configured: emailConfigured(mail),
        limits: readLimits(settings),
        limit_defaults: LIMITS,
      });
    }
    if (parts[1] === 'test-email' && method === 'POST') {
      const to = normEmail(body.to) || me;
      try {
        const sent = await sendEmail(mail, {
          to,
          subject: t('Test email from {site}', { site: siteTitle(settings) }),
          html: emailLayout(escHtml(t('Test email')), `<p>${escHtml(t('This is a test. If you can read it, the email settings work.'))}</p>`),
          text: t('This is a test. If you can read it, the email settings work.'),
        });
        return sent ? json({ ok: true, to }) : json({ error: t('No email is configured.') }, 400);
      } catch (err) {
        return json({ error: t(err.message) }, 400);
      }
    }
    if (method === 'PATCH') {
      const sets = [];
      if (typeof body.site_title === 'string' && body.site_title.trim()) sets.push(['site_title', body.site_title.trim().slice(0, 120)]);
      if (body.language === 'en' || body.language === 'sv') sets.push(['language', body.language]);
      if (typeof body.google_sheet === 'string') {
        const id = sheetIdFrom(body.google_sheet);
        if (body.google_sheet.trim() && !id) return json({ error: t('That does not look like a Google Sheet link.') }, 400);
        sets.push(['google_sheet', id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : '']);
      }
      for (const k of ['email_from', 'smtp_host', 'smtp_port', 'smtp_user', 'tagline', 'footer', 'visitor_password', 'turnstile_site_key'])
        if (typeof body[k] === 'string') sets.push([k, body[k].trim().slice(0, 2000)]);
      // Password: only overwrite when a non-empty value is sent; clear_pass removes it.
      if (typeof body.smtp_pass === 'string' && body.smtp_pass) sets.push(['smtp_pass', body.smtp_pass]);
      if (body.clear_pass) sets.push(['smtp_pass', '']);
      if (typeof body.turnstile_secret === 'string' && body.turnstile_secret) sets.push(['turnstile_secret', body.turnstile_secret.trim()]);
      if (body.clear_turnstile) sets.push(['turnstile_secret', ''], ['turnstile_site_key', '']);
      if (body.limits && typeof body.limits === 'object') {
        for (const [k, def] of Object.entries(LIMITS)) {
          const v = parseInt(body.limits[k], 10);
          if (Number.isFinite(v) && v >= 0) sets.push(['limit_' + k, Math.min(v, def.max)]);
        }
      }
      await putSettings(db, sets);
      return json({ ok: true });
    }
  }

  if (parts[0] !== 'admins') return null;
  if (!parts[1] && method === 'GET') {
    const r = await db.prepare('SELECT email, name, password_hash IS NULL AS pending, invited_by, created_at FROM admins ORDER BY created_at').all();
    return json({ me, emailConfigured: emailConfigured(mailEnvFrom(env, settings)), admins: r.results.map((a) => ({ ...a, pending: !!a.pending })) });
  }
  const send = async (email, msg, link) => {
    let sent = false;
    let warning = null;
    try {
      sent = await sendEmail(mailEnvFrom(env, settings), { to: email, ...msg });
    } catch (err) {
      warning = err.message;
    }
    return json({ ok: true, sent, link: sent ? null : link, warning });
  };
  if (!parts[1] && method === 'POST') {
    const email = normEmail(body.email);
    if (!validEmail(email)) return json({ error: t('Enter a valid email address.') }, 400);
    const existing = await db.prepare('SELECT password_hash FROM admins WHERE email = ?').bind(email).first();
    if (existing && existing.password_hash) return json({ error: t('The person is already an admin.') }, 400);
    // With a password: the new admin can log in at once (no email needed; pass the password on yourself).
    if (body.password !== undefined) {
      const name = visitorName(body.name);
      if (!name) return json({ error: t('Name is missing') }, 400);
      if (String(body.password).length < 8) return json({ error: t('The password must be at least 8 characters.') }, 400);
      const hash = await hashPassword(String(body.password));
      if (existing) await db.prepare('UPDATE admins SET password_hash = ?, name = ? WHERE email = ?').bind(hash, name, email).run();
      else await db.prepare('INSERT INTO admins (email, name, password_hash, invited_by) VALUES (?, ?, ?, ?)').bind(email, name, hash, me).run();
      await db.prepare('DELETE FROM auth_tokens WHERE email = ?').bind(email).run();
      return json({ ok: true, created: true });
    }
    if (!existing) await db.prepare('INSERT INTO admins (email, invited_by) VALUES (?, ?)').bind(email, me).run();
    const token = await issueToken(db, email, 'invite', 24 * 7);
    const link = `${url.origin}/admin/reset?token=${token}`;
    return send(email, inviteEmail(t, siteTitle(settings), url.origin, link, me), link);
  }
  if (parts[1] && parts[2] === 'reset' && method === 'POST') {
    const email = normEmail(parts[1]);
    const row = await db.prepare('SELECT password_hash FROM admins WHERE email = ?').bind(email).first();
    if (!row) return json({ error: t('Admin not found.') }, 404);
    const pending = !row.password_hash;
    const token = await issueToken(db, email, pending ? 'invite' : 'reset', pending ? 24 * 7 : 24);
    const link = `${url.origin}/admin/reset?token=${token}`;
    const msg = pending ? inviteEmail(t, siteTitle(settings), url.origin, link, me) : resetEmail(t, siteTitle(settings), link, t('24 hours'));
    return send(email, msg, link);
  }
  if (parts[1] && parts[2] === 'password' && method === 'POST') {
    const email = normEmail(parts[1]);
    if (String(body.password || '').length < 8) return json({ error: t('The password must be at least 8 characters.') }, 400);
    const r = await db.prepare('UPDATE admins SET password_hash = ? WHERE email = ?').bind(await hashPassword(String(body.password)), email).run();
    if (!r.meta.changes) return json({ error: t('Admin not found.') }, 404);
    await db.prepare('DELETE FROM auth_tokens WHERE email = ?').bind(email).run();
    return json({ ok: true });
  }
  if (parts[1] && method === 'DELETE') {
    const email = normEmail(parts[1]);
    if (email === me) return json({ error: t('You cannot remove yourself.') }, 400);
    const active = await db.prepare('SELECT COUNT(*) AS n FROM admins WHERE password_hash IS NOT NULL AND email != ?').bind(email).first();
    if (!active.n) return json({ error: t('There must be at least one admin.') }, 400);
    await db.batch([db.prepare('DELETE FROM auth_tokens WHERE email = ?').bind(email), db.prepare('DELETE FROM admins WHERE email = ?').bind(email)]);
    return json({ ok: true });
  }
  return null;
}

// ---------------------------------------------------------------- sections, pages, history, files

const MAX_PAGE = 300 * 1000; // characters of Markdown per page
const KEEP_REVISIONS = 60; // per page
const REVISION_GAP = 10 * 60; // seconds: autosaves closer together than this by the same admin share one revision

async function saveRevision(db, page, me, kind = 'edit') {
  if (kind === 'edit') {
    const last = await db
      .prepare("SELECT saved_by, strftime('%s','now') - strftime('%s', saved_at) AS age FROM page_revisions WHERE page_id = ? AND kind = 'edit' ORDER BY id DESC LIMIT 1")
      .bind(page.id)
      .first();
    // Skip if this admin saved a revision a few minutes ago (autosave runs every second or two while typing).
    const pageAge = await db.prepare("SELECT strftime('%s','now') - strftime('%s', ?) AS age").bind(page.updated_at).first();
    if (last && last.saved_by === me && last.age < REVISION_GAP && pageAge.age < REVISION_GAP) return [];
  }
  return [
    db.prepare('INSERT INTO page_revisions (page_id, section_id, title, content, kind, saved_by) VALUES (?, ?, ?, ?, ?, ?)').bind(
      page.id,
      page.section_id,
      page.title,
      page.content,
      kind,
      me
    ),
    db
      .prepare(
        "DELETE FROM page_revisions WHERE page_id = ? AND kind = 'edit' AND id NOT IN (SELECT id FROM page_revisions WHERE page_id = ? AND kind = 'edit' ORDER BY id DESC LIMIT ?)"
      )
      .bind(page.id, page.id, KEEP_REVISIONS),
  ];
}

const DEFAULT_TABLE = (t) => ({
  columns: [
    { key: 'name', label: t('Name'), type: 'text', list: true, required: true },
    { key: 'description', label: t('Description'), type: 'long' },
  ],
  title: 'name',
  public_add: true,
  public_edit: true,
  approval: false,
  groups: [],
});

// A calendar is a table with event columns, shown as a list of upcoming and past events.
// Admins' events and events added by people in the network are listed separately.
const CALENDAR_TABLE = (t) => ({
  calendar: true,
  columns: [
    { key: 'title', label: t('Title'), type: 'text', required: true },
    { key: 'date', label: t('Date'), type: 'date', time: true, required: true },
    { key: 'end_date', label: t('End date'), type: 'date', time: true, hint: t('For events over several days') },
    { key: 'image', label: t('Image'), type: 'image' },
    { key: 'description', label: t('Description'), type: 'long' },
    { key: 'link', label: t('Link'), type: 'url' },
  ],
  title: 'title',
  public_add: false,
  public_edit: false,
  approval: false,
  groups: [],
  add_label: t('Add an event'),
  admin_label: t('Events'),
  network_label: t('Related events'),
});

// The next free place in a menu level: pages and sections there share one order.
async function nextSort(db, parentId) {
  const r = await db
    .prepare('SELECT MAX(m) AS m FROM (SELECT MAX(sort) AS m FROM pages WHERE section_id IS ?1 AND is_home = 0 UNION ALL SELECT MAX(sort) FROM sections WHERE parent_id IS ?1)')
    .bind(parentId)
    .first();
  return (r && r.m != null ? r.m : -1) + 1;
}

async function contentRoutes({ env, parts, method, me, db, body, settings, t }) {
  // The menu after a drag: one level's items in their new order, e.g. ["s3", "p12", "s7"]. Items
  // dragged in from elsewhere move into that level. Sections can't go inside another section.
  if (parts[0] === 'nav' && parts[1] === 'order' && method === 'POST') {
    const parent = body.parent_id ? parseInt(body.parent_id, 10) : null;
    if (parent) {
      const p = await db.prepare("SELECT kind, parent_id FROM sections WHERE id = ?").bind(parent).first();
      if (!p || p.kind !== 'pages') return json({ error: 'Not found' }, 404);
    }
    const stmts = [];
    (Array.isArray(body.items) ? body.items : []).slice(0, 500).forEach((it, i) => {
      const m = /^([sp])(\d+)$/.exec(String(it));
      if (!m) return;
      if (m[1] === 'p') stmts.push(db.prepare('UPDATE pages SET sort = ?, section_id = ? WHERE id = ? AND is_home = 0').bind(i, parent, +m[2]));
      else stmts.push(db.prepare("UPDATE sections SET sort = ?, parent_id = ? WHERE id = ? AND (? IS NULL OR kind = 'table')").bind(i, parent, +m[2], parent));
    });
    if (stmts.length) await db.batch(stmts);
    return json({ ok: true });
  }

  if (parts[0] === 'sections') {
    if (parts[1] === 'reorder' && method === 'POST') {
      await db.batch((body.ids || []).map((id, i) => db.prepare('UPDATE sections SET sort = ? WHERE id = ?').bind(i, id)));
      return json({ ok: true });
    }
    if (!parts[1] && method === 'POST') {
      const name = String(body.name || '').trim().slice(0, 120);
      if (!name) return json({ error: t('Name is missing') }, 400);
      const calendar = body.kind === 'calendar';
      const kind = body.kind === 'table' || calendar ? 'table' : 'pages';
      let config = {};
      if (calendar) config = cleanConfig(CALENDAR_TABLE(t));
      else if (kind === 'table') {
        // A table is a tab of the site's Google Sheet: check that it can be read and take its columns.
        const gid = gidFrom(body.tab_url);
        const linked = sheetIdFrom(body.tab_url);
        const sheetId = sheetIdFrom(settings.google_sheet) || linked;
        if (!gid || !sheetId) return json({ error: t('Paste the link to the tab: open the tab in Google Sheets and copy the address from the browser.') }, 400);
        if (linked && sheetIdFrom(settings.google_sheet) && linked !== sheetIdFrom(settings.google_sheet)) return json({ error: t('That tab is in another Google Sheet than the one linked in Settings.') }, 400);
        let tab;
        try {
          tab = await fetchTab(env, sheetId, gid);
        } catch (err) {
          return json({ error: t(err.message) }, 400);
        }
        if (!tab.headers.filter(Boolean).length) return json({ error: t('The tab is empty. Write the column names in its first row.') }, 400);
        const columns = mergeColumns({ columns: [] }, tab.headers).map(({ _i, ...c }) => c);
        if (!settings.google_sheet) await putSettings(db, [['google_sheet', `https://docs.google.com/spreadsheets/d/${sheetId}/edit`]]);
        config = cleanConfig({ columns, title: columns[0] && columns[0].key, sheet: { gid }, public_add: true, public_edit: true, add_label: t('Add to {table}', { table: name }), groups: [] });
      }
      const slug = await uniqueSlug(db, name);
      // Tables and calendars can be made inside a section; sections themselves stay at the top level.
      let parent = kind === 'table' && body.parent_id ? parseInt(body.parent_id, 10) : null;
      if (parent && !(await db.prepare("SELECT 1 FROM sections WHERE id = ? AND kind = 'pages'").bind(parent).first())) parent = null;
      const r = await db
        .prepare('INSERT INTO sections (name, sort, kind, slug, config, parent_id) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(name, await nextSort(db, parent), kind, slug, JSON.stringify(config), parent)
        .run();
      return json({ id: r.meta.last_row_id, slug });
    }
    const id = parseInt(parts[1], 10);
    const sec = await db.prepare('SELECT * FROM sections WHERE id = ?').bind(id).first();
    if (!sec) return json({ error: 'Not found' }, 404);
    if (method === 'PATCH') {
      const stmts = [];
      let slug = sec.slug;
      if (typeof body.name === 'string' && body.name.trim() && body.name.trim() !== sec.name) {
        slug = await uniqueSlug(db, body.name.trim(), { section: id });
        stmts.push(db.prepare('UPDATE sections SET name = ?, slug = ? WHERE id = ?').bind(body.name.trim().slice(0, 120), slug, id));
      }
      if (body.config && typeof body.config === 'object') stmts.push(db.prepare('UPDATE sections SET config = ? WHERE id = ?').bind(JSON.stringify(cleanConfig(body.config)), id));
      if (stmts.length) await db.batch(stmts);
      return json({ ok: true, slug });
    }
    if (method === 'DELETE') {
      // Pages in the section go to Recently deleted, so they can be restored.
      const ps = await db.prepare('SELECT * FROM pages WHERE section_id = ? AND is_home = 0').bind(id).all();
      const stmts = [];
      for (const p of ps.results) stmts.push(...(await saveRevision(db, p, me, 'deleted')));
      stmts.push(
        db.prepare('DELETE FROM pages WHERE section_id = ? AND is_home = 0').bind(id),
        db.prepare('UPDATE pages SET section_id = NULL WHERE section_id = ?').bind(id),
        // Tables and calendars inside it move to the top level rather than being deleted with it.
        db.prepare('UPDATE sections SET parent_id = NULL WHERE parent_id = ?').bind(id),
        db.prepare('DELETE FROM table_rows WHERE section_id = ?').bind(id),
        db.prepare('DELETE FROM row_changes WHERE section_id = ?').bind(id),
        db.prepare('DELETE FROM sections WHERE id = ?').bind(id)
      );
      await db.batch(stmts);
      return json({ ok: true });
    }
  }

  if (parts[0] === 'trash') {
    if (!parts[1] && method === 'GET') {
      const r = await db
        .prepare("SELECT id, page_id, title, saved_by, saved_at, length(content) AS size FROM page_revisions WHERE kind = 'deleted' ORDER BY id DESC LIMIT 100")
        .all();
      return json(r.results);
    }
    if (parts[2] === 'restore' && method === 'POST') {
      const rev = await db.prepare("SELECT * FROM page_revisions WHERE id = ? AND kind = 'deleted'").bind(parseInt(parts[1], 10)).first();
      if (!rev) return json({ error: 'Not found' }, 404);
      const sectionOk = rev.section_id && (await db.prepare('SELECT 1 FROM sections WHERE id = ?').bind(rev.section_id).first());
      const sectionId = sectionOk ? rev.section_id : null;
      const exists = await db.prepare('SELECT 1 FROM pages WHERE id = ?').bind(rev.page_id).first();
      const slug = await uniqueSlug(db, rev.title);
      const max = await db.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM pages WHERE section_id IS ?').bind(sectionId).first();
      // Reuse the old id when it is free, so its history stays attached.
      const insert = exists
        ? db.prepare('INSERT INTO pages (section_id, title, slug, content, sort) VALUES (?, ?, ?, ?, ?)').bind(sectionId, rev.title, slug, rev.content, max.m + 1)
        : db.prepare('INSERT INTO pages (id, section_id, title, slug, content, sort) VALUES (?, ?, ?, ?, ?, ?)').bind(rev.page_id, sectionId, rev.title, slug, rev.content, max.m + 1);
      await db.batch([insert, db.prepare("UPDATE page_revisions SET kind = 'restored' WHERE id = ?").bind(rev.id)]);
      return json({ ok: true, slug });
    }
  }

  if (parts[0] === 'pages') {
    if (parts[1] === 'reorder' && method === 'POST') {
      const sectionId = body.section_id ?? null;
      await db.batch((body.ids || []).map((id, i) => db.prepare('UPDATE pages SET sort = ?, section_id = ? WHERE id = ?').bind(i, sectionId, id)));
      return json({ ok: true });
    }
    if (!parts[1] && method === 'POST') {
      const title = String(body.title || '').trim().slice(0, 200);
      if (!title) return json({ error: t('Name is missing') }, 400);
      const content = String(body.content || '');
      if (content.length > MAX_PAGE) return json({ error: t('The page is too long.') }, 400);
      const sectionId = body.section_id ?? null;
      const slug = await uniqueSlug(db, title);
      const r = await db
        .prepare('INSERT INTO pages (section_id, title, slug, content, sort, options) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(sectionId, title, slug, content, await nextSort(db, sectionId), JSON.stringify(body.options || {}))
        .run();
      return json({ id: r.meta.last_row_id, slug });
    }
    const id = parseInt(parts[1], 10);
    const page = await db.prepare('SELECT * FROM pages WHERE id = ?').bind(id).first();
    if (!page) return json({ error: t('The page does not exist') }, 404);

    if (parts[2] === 'home' && method === 'POST') {
      await db.batch([db.prepare('UPDATE pages SET is_home = 0'), db.prepare('UPDATE pages SET is_home = 1 WHERE id = ?').bind(id)]);
      return json({ ok: true });
    }
    if (parts[2] === 'history' && method === 'GET') {
      const r = await db
        .prepare("SELECT id, title, content, saved_by, saved_at FROM page_revisions WHERE page_id = ? AND kind = 'edit' ORDER BY id DESC LIMIT ?")
        .bind(id, KEEP_REVISIONS)
        .all();
      return json({ current: { title: page.title, content: page.content, updated_at: page.updated_at }, revisions: r.results });
    }
    if (parts[2] === 'restore' && method === 'POST') {
      const rev = await db.prepare('SELECT * FROM page_revisions WHERE id = ? AND page_id = ?').bind(parseInt(body.revision, 10), id).first();
      if (!rev) return json({ error: 'Not found' }, 404);
      const stmts = await saveRevision(db, { ...page, updated_at: '1970-01-01' }, me);
      stmts.push(db.prepare("UPDATE pages SET content = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?").bind(rev.content, await adminName(db, me), id));
      await db.batch(stmts);
      return json({ ok: true });
    }
    if (method === 'PATCH') {
      const stmts = [];
      let slug = page.slug;
      if (typeof body.content === 'string' && body.content.length > MAX_PAGE) return json({ error: t('The page is too long.') }, 400);
      if (typeof body.title === 'string' && body.title.trim() && body.title.trim() !== page.title) {
        const newTitle = body.title.trim().slice(0, 200);
        slug = await uniqueSlug(db, newTitle, { page: id });
        stmts.push(db.prepare('UPDATE pages SET title = ?, slug = ? WHERE id = ?').bind(newTitle, slug, id));
        // Keep [[links]] pointing at the renamed page, like Obsidian does.
        const others = await db.prepare('SELECT id, content FROM pages').all();
        for (const o of others.results) {
          const src = o.id === id && typeof body.content === 'string' ? body.content : o.content;
          const next = rewriteLinks(src, page.title, newTitle);
          if (next !== src) {
            if (o.id === id) body.content = next;
            else stmts.push(db.prepare('UPDATE pages SET content = ? WHERE id = ?').bind(next, o.id));
          }
        }
      }
      if (typeof body.content === 'string' && body.content !== page.content) {
        stmts.push(...(await saveRevision(db, page, me)));
        stmts.push(db.prepare("UPDATE pages SET content = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?").bind(body.content, await adminName(db, me), id));
      }
      if (body.options && typeof body.options === 'object') {
        const merged = { ...JSON.parse(page.options || '{}'), ...body.options };
        stmts.push(db.prepare('UPDATE pages SET options = ? WHERE id = ?').bind(JSON.stringify(merged), id));
      }
      if (body.section_id !== undefined && body.section_id !== page.section_id) {
        const max = await db.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM pages WHERE section_id IS ?').bind(body.section_id).first();
        stmts.push(db.prepare('UPDATE pages SET section_id = ?, sort = ? WHERE id = ?').bind(body.section_id, max.m + 1, id));
      }
      if (stmts.length) await db.batch(stmts);
      return json({ ok: true, slug });
    }
    if (method === 'DELETE') {
      if (page.is_home) return json({ error: t('The home page cannot be deleted') }, 400);
      await db.batch([...(await saveRevision(db, page, me, 'deleted')), db.prepare('DELETE FROM pages WHERE id = ?').bind(id)]);
      return json({ ok: true });
    }
  }

  if (parts[0] === 'files') {
    if (!parts[1] && method === 'GET') {
      const r = await db.prepare('SELECT name, type, size, created_at FROM files ORDER BY created_at DESC').all();
      return json(r.results);
    }
    if (!parts[1] && method === 'POST') return upload(db, body, settings, t);
    if (parts[1] && method === 'DELETE') {
      await db.batch([db.prepare('DELETE FROM file_chunks WHERE name = ?').bind(parts[1]), db.prepare('DELETE FROM files WHERE name = ?').bind(parts[1])]);
      return json({ ok: true });
    }
  }
  return null;
}

async function upload(db, body, settings, t) {
  const form = body.form;
  const file = form && form.get('file');
  if (!file || typeof file === 'string') return json({ error: t('No file') }, 400);
  if (file.size > MAX_FILE) return json({ error: t('The file is too large (max 25 MB)') }, 400);
  // Keep the database well under the free plan's 5 GB.
  const capMb = readLimits(settings).files_mb;
  const used = await db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM files').first();
  if (used.n + file.size > capMb * 1e6) return json({ error: t('File storage is full ({mb} MB). Delete old files first.', { mb: capMb }) }, 400);
  let name = String(form.get('name') || file.name || 'file').replace(/[\\/[\]|#^]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
  const overwrite = form.get('overwrite') === '1';
  if (!overwrite) {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let n = 1;
    while (await db.prepare('SELECT 1 FROM files WHERE name = ?').bind(name).first()) name = `${stem} ${n++}${ext}`;
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  const chunks = Math.max(1, Math.ceil(buf.length / CHUNK));
  await db.batch([
    db.prepare('DELETE FROM file_chunks WHERE name = ?').bind(name),
    db.prepare('INSERT OR REPLACE INTO files (name, type, size, chunks) VALUES (?, ?, ?, ?)').bind(name, file.type || guessType(name), buf.length, chunks),
  ]);
  for (let i = 0; i < chunks; i++) {
    await db.prepare('INSERT INTO file_chunks (name, idx, data) VALUES (?, ?, ?)').bind(name, i, buf.slice(i * CHUNK, (i + 1) * CHUNK)).run();
  }
  return json({ name });
}

export function guessType(name) {
  const ext = name.split('.').pop().toLowerCase();
  return (
    { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' }[ext] ||
    'application/octet-stream'
  );
}

// ---------------------------------------------------------------- built-in tables

const COLUMN_TYPES = ['text', 'long', 'url', 'email', 'tags', 'link', 'date', 'image'];

// Only known keys and sane values are stored, so a table's settings can't grow without bound.
function cleanConfig(c) {
  const keyOf = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'col';
  const seen = new Set();
  // Calendars keep whether an admin or the network added an event in the row itself, not in a column.
  const columns = (Array.isArray(c.columns) ? c.columns : []).filter((col) => !(c.calendar && col.key === SOURCE)).slice(0, 30).map((col) => {
    let key = keyOf(col.key || col.label);
    while (seen.has(key)) key += '_2';
    seen.add(key);
    return {
      key,
      label: String(col.label || key).slice(0, 80),
      type: COLUMN_TYPES.includes(col.type) ? col.type : 'text',
      list: !!col.list,
      required: !!col.required,
      hidden: !!col.hidden,
      link_to: col.type === 'link' ? parseInt(col.link_to, 10) || null : null,
      hint: String(col.hint || '').slice(0, 200),
      ...(col.display === 'text' || col.display === 'badges' ? { display: col.display } : {}),
      ...(col.type === 'tags' && col.map_label ? { map_label: String(col.map_label).slice(0, 40) } : {}),
      ...(col.type === 'date' && col.time ? { time: true } : {}),
      ...(c.sheet && col.column ? { column: String(col.column).slice(0, 120) } : {}),
      ...(parseInt(col.width, 10) > 0 ? { width: Math.max(60, Math.min(800, parseInt(col.width, 10))) } : {}),
      ...(key === EDITED_BY ? { auto: true, type: 'text', required: false } : {}),
    };
  });
  // Every table has a read-only "Edited by" column, filled in by the site with the name of whoever saved the row last.
  if (!c.sheet && !columns.some((x) => x.key === EDITED_BY)) columns.push({ key: EDITED_BY, label: 'Edited by', type: 'text', list: false, required: false, hidden: false, link_to: null, hint: '', auto: true });
  const keys = columns.map((x) => x.key);
  // Columns hidden in the list view, per group button ('' = alphabetical). The sheet always shows all.
  const views = {};
  if (c.views && typeof c.views === 'object')
    for (const [g, v] of Object.entries(c.views))
      if ((g === '' || keys.includes(g)) && v && Array.isArray(v.hidden)) views[g] = { hidden: v.hidden.filter((k) => keys.includes(k)).slice(0, 30) };
  return {
    columns,
    title: keys.includes(c.title) ? c.title : keys[0] || null,
    groups: (Array.isArray(c.groups) ? c.groups : []).filter((g) => g === '' || keys.includes(g)).slice(0, 6),
    public_add: !!c.public_add,
    public_edit: !!c.public_edit,
    approval: !!c.approval,
    intro: String(c.intro || '').slice(0, 2000),
    add_label: String(c.add_label || '').slice(0, 80),
    search_placeholder: String(c.search_placeholder || '').slice(0, 80),
    layout: c.layout === 'list' ? 'list' : 'table',
    ...(c.hide_headers ? { hide_headers: true } : {}),
    views,
    ...(c.sheet && gidFrom('#gid=' + (c.sheet.gid || '')) ? { sheet: { gid: String(c.sheet.gid) } } : {}),
    ...(c.calendar ? { calendar: true, admin_label: String(c.admin_label || 'Events').slice(0, 60), network_label: String(c.network_label || 'Related events').slice(0, 60) } : {}),
  };
}

const EDITED_BY = 'edited_by';
const SOURCE = 'source';
// The name shown for an admin: the name they gave, or the first part of their email.
async function adminName(db, email) {
  if (!email) return null;
  const r = await db.prepare('SELECT name FROM admins WHERE email = ?').bind(email).first();
  return (r && r.name) || email.split('@')[0];
}
// A visitor's name, typed when saving. Required for every change, so the table shows who changed what.
const visitorName = (s) => String(s || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

// Cloudflare Turnstile: free, privacy-friendly human check. Off until a site key and secret are saved in Settings.
async function isHuman(request, env, settings, token) {
  const secret = settings.turnstile_secret || env.TURNSTILE_SECRET;
  if (!secret || !settings.turnstile_site_key) return true;
  if (!token) return false;
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', String(token).slice(0, 2048));
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const out = await r.json();
    return !!out.success;
  } catch {
    return false;
  }
}

// In a calendar, events added by admins can only be changed by admins.
const adminEvent = (sec, row) => !!(sec.config.calendar && safeJson(row.data)[SOURCE] !== 'network');

const rowSnapshot = (r) => (r ? JSON.stringify({ data: safeJson(r.data), status: r.status }) : null);

async function logChange(db, { section_id, row_id, action, before, after, admin, visitor, editor_name }) {
  const name = editor_name || (admin ? await adminName(db, admin) : null);
  return db
    .prepare('INSERT INTO row_changes (section_id, row_id, action, before, after, by_admin, visitor, editor_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(section_id, row_id, action, before ?? null, after ?? null, admin || null, visitor || null, name || null);
}

// ---------------------------------------------------------------- change notifications
// When someone adds, edits or deletes a table row, every admin who turned on "Email me about changes"
// (My account) gets an email, leaving out their own changes. Changes made within a few seconds of each other are bundled into one email, and at most
// NOTIFY_PER_DAY emails are sent a day, so a flood of changes can't flood an inbox (or use up the
// email provider's quota). The change log on the site always has the full list.
const NOTIFY_WAIT = 20000; // ms to wait for more changes before sending (Cloudflare allows ~30 s)
const NOTIFY_PER_DAY = 40;

async function notifyChanges(env, db, settings, t, origin) {
  const mail = mailEnvFrom(env, settings);
  if (!emailConfigured(mail)) return;
  const to = ((await db.prepare('SELECT email FROM admins WHERE notify = 1 AND password_hash IS NOT NULL').all()).results || []).map((r) => r.email);
  if (!to.length) return;
  try {
    await new Promise((r) => setTimeout(r, NOTIFY_WAIT));
    await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('notify_last_id', '0')").run();
    const last = (await db.prepare("SELECT value FROM settings WHERE key = 'notify_last_id'").first())?.value || '0';
    const max = (await db.prepare('SELECT MAX(id) AS m FROM row_changes').first())?.m || 0;
    if (max <= parseInt(last, 10)) return;
    // Claim the changes; if another request got there first, it sends them.
    const claim = await db.prepare("UPDATE settings SET value = ? WHERE key = 'notify_last_id' AND value = ?").bind(String(max), last).run();
    if (!claim.meta.changes) return;
    const day = Math.floor(Date.now() / 864e5);
    const key = 'notify:d:' + day;
    const sent = (await db.prepare('SELECT count FROM rate_counters WHERE key = ?').bind(key).first())?.count || 0;
    if (sent > NOTIFY_PER_DAY) return;
    await db
      .prepare('INSERT INTO rate_counters (key, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = count + 1')
      .bind(key, (day + 2) * 864e5)
      .run();
    const r = await db
      .prepare('SELECT c.*, s.name AS table_name, s.config FROM row_changes c LEFT JOIN sections s ON s.id = c.section_id WHERE c.id > ? AND c.id <= ? ORDER BY c.id')
      .bind(parseInt(last, 10), max)
      .all();
    const list = r.results || [];
    if (!list.length) return;
    const site = siteTitle(settings);
    const verb = { add: t('added'), edit: t('edited'), delete: t('deleted'), approve: t('approved'), undo: t('undid a change to') };
    const lines = list.map((c) => {
      const cfg = safeJson(c.config);
      const before = safeJson(c.before).data || {};
      const after = safeJson(c.after).data || {};
      const name = after[cfg.title] || before[cfg.title] || '?';
      const diff = [];
      for (const col of cfg.columns || []) {
        const a = before[col.key] || '', b = after[col.key] || '';
        if (c.action === 'edit' && a !== b) diff.push(`${col.label}: "${a.slice(0, 80)}" → "${b.slice(0, 80)}"`);
      }
      const who = c.by_admin || t('Visitor {id}', { id: String(c.visitor || '?').slice(0, 6) });
      return { by: c.by_admin, text: `${who} ${verb[c.action] || c.action} "${name}" (${c.table_name || '?'})`, diff };
    });
    const lastOne = sent === NOTIFY_PER_DAY ? `<p><b>${escHtml(t('This is the last notification today. See the change log on the site for further changes.'))}</b></p>` : '';
    for (const addr of to) {
      const mine = lines.filter((l) => l.by !== addr);
      if (!mine.length) continue;
      const subject = t('{n} changes on {site}', { n: mine.length, site });
      const html = emailLayout(
        escHtml(subject),
        `<ul style="padding-left:20px">${mine.slice(0, 50).map((l) => `<li style="margin:6px 0">${escHtml(l.text)}${l.diff.length ? `<br><span style="font-size:13px;color:#5c625f">${l.diff.map(escHtml).join('<br>')}</span>` : ''}</li>`).join('')}</ul>${mine.length > 50 ? `<p>${escHtml(t('…and {n} more.', { n: mine.length - 50 }))}</p>` : ''}
${lastOne ? `<p><b>${escHtml(t('This is the last notification today. See the change log on the site for further changes.'))}</b></p>` : ''}<p style="font-size:13px;color:#5c625f">${escHtml(t('Any change can be undone from the table’s change log (⋯ → Change log) when you are logged in.'))} ${escHtml(t('To stop these emails, untick "Email me about changes" under My account.'))}</p>${btn(origin + '/admin', escHtml(t('Open the site')))}`
      );
      const text = mine.map((l) => [l.text, ...l.diff.map((d) => '  ' + d)].join('\n')).join('\n') + '\n\n' + origin + '/admin';
      await sendEmail(mail, { to: addr, subject, html, text });
    }
  } catch (err) {
    console.error('notify failed', err);
  }
}

async function loadTable(db, id) {
  const sec = await db.prepare("SELECT * FROM sections WHERE id = ? AND kind = 'table'").bind(id).first();
  return sec ? { ...sec, config: safeJson(sec.config) } : null;
}

// Visitors adding or editing rows. Every write is checked against the limits and logged.
async function publicRowWrite({ request, env, url, parts, method, db, settings, t, waitUntil }) {
  const body = await request.json().catch(() => ({}));
  // Honeypot: a hidden field real people never fill in. Pretend it worked.
  if (body.website) return json({ ok: true, pending: true });
  const editor = visitorName(body.editor_name);
  if (editor.length < 2) return json({ error: t('Please type your name before saving.'), need_name: true }, 400);
  const limits = readLimits(settings);
  const visitor = await visitorId(request, env);

  let row = null;
  let sec;
  if (method === 'POST' && !parts[1]) {
    sec = await loadTable(db, parseInt(body.section_id, 10));
    if (!sec) return json({ error: t('The table does not exist.') }, 404);
    if (sec.config.sheet) return json({ error: t('This table is edited in its Google Sheet.') }, 403);
    if (!sec.config.public_add) return json({ error: t('Adding rows is turned off for this table.') }, 403);
  } else if (method === 'DELETE' && parts[1]) {
    row = await db.prepare("SELECT * FROM table_rows WHERE id = ? AND status = 'live'").bind(parseInt(parts[1], 10)).first();
    if (!row) return json({ error: t('The row does not exist.') }, 404);
    sec = await loadTable(db, row.section_id);
    if (!sec || !sec.config.public_edit) return json({ error: t('Editing rows is turned off for this table.') }, 403);
    if (adminEvent(sec, row)) return json({ error: t('Only admins can change this event.') }, 403);
    const blockedDel = await checkPublicWrite(db, visitor, limits, t);
    if (blockedDel) return json({ error: blockedDel }, 429);
    await countPublicWrite(db, visitor);
    await db.batch([
      db.prepare('DELETE FROM table_rows WHERE id = ?').bind(row.id),
      await logChange(db, { section_id: sec.id, row_id: row.id, action: 'delete', before: rowSnapshot(row), after: null, visitor, editor_name: editor }),
    ]);
    waitUntil(notifyChanges(env, db, settings, t, url.origin));
    return json({ ok: true });
  } else if (method === 'PATCH' && parts[1]) {
    row = await db.prepare("SELECT * FROM table_rows WHERE id = ? AND status = 'live'").bind(parseInt(parts[1], 10)).first();
    if (!row) return json({ error: t('The row does not exist.') }, 404);
    sec = await loadTable(db, row.section_id);
    if (!sec || !sec.config.public_edit) return json({ error: t('Editing rows is turned off for this table.') }, 403);
    if (adminEvent(sec, row)) return json({ error: t('Only admins can change this event.') }, 403);
  } else return json({ error: 'Not found' }, 404);

  const blocked = await checkPublicWrite(db, visitor, limits, t);
  if (blocked) return json({ error: blocked }, 429);
  // Human check (Cloudflare Turnstile) before anything new is added, when an admin has set it up.
  if (!row && !(await isHuman(request, env, settings, body.human))) return json({ error: t('Please confirm that you are human and try again.'), need_human: true }, 400);
  // Visitors never see private columns, so an edit by a visitor keeps their stored values.
  const input = { ...(body.data && typeof body.data === 'object' ? body.data : {}) };
  if (row) for (const c of sec.config.columns || []) if (c.hidden) delete input[c.key];
  const clean = cleanRow(sec.config, input, limits, t, row ? safeJson(row.data) : null);
  if (clean.error) return json({ error: clean.error }, 400);
  clean.data[EDITED_BY] = editor;
  if (sec.config.calendar) clean.data[SOURCE] = 'network';
  if (!row && (await tableFull(db, sec.id, limits))) return json({ error: t('The table is full ({n} rows). Ask an admin.', { n: limits.rows_per_table }) }, 400);

  await countPublicWrite(db, visitor);
  // With approval on, new rows wait for an admin. Edits by visitors go live at once (only where an admin
  // allowed public editing) and can be undone from the change log.
  const status = !row && sec.config.approval ? 'pending' : 'live';
  if (!row) {
    const r = await db.prepare('INSERT INTO table_rows (section_id, data, status) VALUES (?, ?, ?)').bind(sec.id, JSON.stringify(clean.data), status).run();
    const id = r.meta.last_row_id;
    await (await logChange(db, { section_id: sec.id, row_id: id, action: 'add', before: null, after: JSON.stringify({ data: clean.data, status }), visitor, editor_name: editor })).run();
    waitUntil(notifyChanges(env, db, settings, t, url.origin));
    return json({ ok: true, id, pending: status === 'pending' });
  }
  await db.batch([
    db.prepare("UPDATE table_rows SET data = ?, updated_at = datetime('now') WHERE id = ?").bind(JSON.stringify(clean.data), row.id),
    await logChange(db, { section_id: sec.id, row_id: row.id, action: 'edit', before: rowSnapshot(row), after: JSON.stringify({ data: clean.data, status: row.status }), visitor, editor_name: editor }),
  ]);
  waitUntil(notifyChanges(env, db, settings, t, url.origin));
  return json({ ok: true, id: row.id });
}

async function tableRoutes({ url, parts, method, me, db, body, settings, t }) {
  const limits = readLimits(settings);
  if (parts[0] === 'rows') {
    if (!parts[1] && method === 'POST') {
      const sec = await loadTable(db, parseInt(body.section_id, 10));
      if (!sec) return json({ error: t('The table does not exist.') }, 404);
      if (sec.config.sheet) return json({ error: t('This table is edited in its Google Sheet.') }, 403);
      const clean = cleanRow(sec.config, body.data, limits, t);
      if (clean.error) return json({ error: clean.error }, 400);
      clean.data[EDITED_BY] = await adminName(db, me);
      if (sec.config.calendar) clean.data[SOURCE] = 'admins';
      if (await tableFull(db, sec.id, limits)) return json({ error: t('The table is full ({n} rows). Ask an admin.', { n: limits.rows_per_table }) }, 400);
      const r = await db.prepare("INSERT INTO table_rows (section_id, data, status) VALUES (?, ?, 'live')").bind(sec.id, JSON.stringify(clean.data)).run();
      await (await logChange(db, { section_id: sec.id, row_id: r.meta.last_row_id, action: 'add', after: JSON.stringify({ data: clean.data, status: 'live' }), admin: me })).run();
      return json({ ok: true, id: r.meta.last_row_id });
    }
    const row = await db.prepare('SELECT * FROM table_rows WHERE id = ?').bind(parseInt(parts[1], 10)).first();
    if (!row) return json({ error: t('The row does not exist.') }, 404);
    const sec = await loadTable(db, row.section_id);
    if (parts[2] === 'approve' && method === 'POST') {
      await db.batch([
        db.prepare("UPDATE table_rows SET status = 'live', updated_at = datetime('now') WHERE id = ?").bind(row.id),
        await logChange(db, { section_id: row.section_id, row_id: row.id, action: 'approve', before: rowSnapshot(row), after: JSON.stringify({ data: safeJson(row.data), status: 'live' }), admin: me }),
      ]);
      return json({ ok: true });
    }
    if (method === 'PATCH') {
      const clean = cleanRow(sec.config, body.data, limits, t, safeJson(row.data));
      if (clean.error) return json({ error: clean.error }, 400);
      clean.data[EDITED_BY] = await adminName(db, me);
      if (sec.config.calendar) clean.data[SOURCE] = safeJson(row.data)[SOURCE] || 'admins';
      await db.batch([
        db.prepare("UPDATE table_rows SET data = ?, updated_at = datetime('now') WHERE id = ?").bind(JSON.stringify(clean.data), row.id),
        await logChange(db, { section_id: row.section_id, row_id: row.id, action: 'edit', before: rowSnapshot(row), after: JSON.stringify({ data: clean.data, status: row.status }), admin: me }),
      ]);
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.batch([
        db.prepare('DELETE FROM table_rows WHERE id = ?').bind(row.id),
        await logChange(db, { section_id: row.section_id, row_id: row.id, action: 'delete', before: rowSnapshot(row), admin: me }),
      ]);
      return json({ ok: true });
    }
  }

  // Bulk import (CSV in the browser → rows here), for moving from a spreadsheet.
  if (parts[0] === 'tables' && parts[2] === 'import' && method === 'POST') {
    const sec = await loadTable(db, parseInt(parts[1], 10));
    if (!sec) return json({ error: t('The table does not exist.') }, 404);
    const incoming = (Array.isArray(body.rows) ? body.rows : []).slice(0, 500);
    const count = await db.prepare('SELECT COUNT(*) AS n FROM table_rows WHERE section_id = ?').bind(sec.id).first();
    const room = Math.max(0, limits.rows_per_table - count.n);
    const stmts = [];
    let skipped = 0;
    for (const data of incoming.slice(0, room)) {
      const clean = cleanRow(sec.config, data, limits, t);
      if (clean.error) {
        skipped++;
        continue;
      }
      stmts.push(db.prepare("INSERT INTO table_rows (section_id, data, status) VALUES (?, ?, 'live')").bind(sec.id, JSON.stringify(clean.data)));
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    return json({ ok: true, added: stmts.length, skipped: skipped + Math.max(0, incoming.length - room) });
  }

  if (parts[0] === 'changes') {
    if (!parts[1] && method === 'GET') {
      const sid = parseInt(url.searchParams.get('section'), 10);
      const visitor = url.searchParams.get('visitor');
      const r = visitor
        ? await db.prepare('SELECT * FROM row_changes WHERE visitor = ? ORDER BY id DESC LIMIT 300').bind(visitor).all()
        : await db.prepare('SELECT * FROM row_changes WHERE section_id = ? ORDER BY id DESC LIMIT 300').bind(sid).all();
      return json(r.results.map((c) => ({ ...c, before: safeJson(c.before), after: safeJson(c.after), undone: !!c.undone })));
    }
    // Undo every change one visitor made (newest first), e.g. after a burst of spam or vandalism.
    if (parts[1] === 'undo-visitor' && method === 'POST') {
      const r = await db.prepare('SELECT * FROM row_changes WHERE visitor = ? AND undone = 0 ORDER BY id DESC LIMIT 300').bind(String(body.visitor || '')).all();
      let undone = 0;
      for (const c of r.results) if (!(await undoChange(db, c, me, t, true)).error) undone++;
      return json({ ok: true, undone });
    }
    if (parts[2] === 'undo' && method === 'POST') {
      const c = await db.prepare('SELECT * FROM row_changes WHERE id = ?').bind(parseInt(parts[1], 10)).first();
      if (!c) return json({ error: 'Not found' }, 404);
      const res = await undoChange(db, c, me, t);
      return res.error ? json({ error: res.error }, 400) : json({ ok: true });
    }
  }
  return null;
}

// Put a row back the way it was before a change. Refuses if the row changed again since,
// unless force is set (used when undoing all of one visitor's changes, newest first).
async function undoChange(db, c, me, t, force = false) {
  if (c.undone) return { error: t('This change was already undone.') };
  const row = await db.prepare('SELECT * FROM table_rows WHERE id = ?').bind(c.row_id).first();
  const now = rowSnapshot(row);
  if (!force && (now || null) !== (c.after ? JSON.stringify(safeJson(c.after)) : null)) {
    // Compare parsed values so key order doesn't matter.
    const a = now ? safeJson(now) : null;
    const b = c.after ? safeJson(c.after) : null;
    if (JSON.stringify(a) !== JSON.stringify(b)) return { error: t('The row has changed since; undo the later changes first.') };
  }
  const before = c.before ? safeJson(c.before) : null;
  const stmts = [];
  if (!before) stmts.push(db.prepare('DELETE FROM table_rows WHERE id = ?').bind(c.row_id));
  else if (!row)
    stmts.push(db.prepare('INSERT INTO table_rows (id, section_id, data, status) VALUES (?, ?, ?, ?)').bind(c.row_id, c.section_id, JSON.stringify(before.data || {}), before.status || 'live'));
  else stmts.push(db.prepare("UPDATE table_rows SET data = ?, status = ?, updated_at = datetime('now') WHERE id = ?").bind(JSON.stringify(before.data || {}), before.status || 'live', c.row_id));
  stmts.push(db.prepare('UPDATE row_changes SET undone = 1 WHERE id = ?').bind(c.id));
  stmts.push(await logChange(db, { section_id: c.section_id, row_id: c.row_id, action: 'undo', before: now, after: c.before, admin: me }));
  await db.batch(stmts);
  return { ok: true };
}
