// The site's API: login, admins, settings, pages, menu sections, Google Sheet tables, calendars and files.
// Visitors can only read (and pass the optional visitor password); everything that changes something needs an admin.
import { sheetIdFrom, gidFrom, fetchTab, mergeColumns } from '../../lib/sheets.js';
import {
  verifyPassword,
  makeSessionCookie,
  clearSessionCookie,
  currentAdmin,
  hashPassword,
  json,
  uniqueSlug,
  getSite,
  rewriteLinks,
  safeJson,
  gateValue,
  passedGate,
} from '../../lib/server.js';
import { makeT } from '../../lib/i18n.js';

const CHUNK = 1000 * 1000; // bytes per stored chunk (D1 rows max out at 2 MB)
const MAX_FILE = 25 * 1000 * 1000;
const FILES_MB = 2000; // all uploaded files together (the free plan's database holds 5 GB)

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
  const ctx = { request, env, url, parts, method, me, db, settings, t };

  try {
    // Simple CSRF guard: browsers can't add custom headers cross-site without a CORS preflight we never allow.
    if (method !== 'GET' && request.headers.get('X-Site') !== '1') return json({ error: 'Bad request' }, 400);

    // ---- public ----
    if (parts[0] === 'gate' && method === 'POST') return visitorGate(ctx);
    if (parts[0] === 'login' && method === 'POST') return login(ctx);
    if (parts[0] === 'logout' && method === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
    if (parts[0] === 'me') return json({ admin, email: me });
    // Everything else is behind the optional visitor password (admins are always let through).
    if (!admin && settings.visitor_password && !(await passedGate(request, env, settings))) return json({ error: 'Password required', gate: true }, 401);
    if (parts[0] === 'site' && method === 'GET') return json(await getSite(env, me));

    // ---- everything below needs admin ----
    if (!admin) return json({ error: t('Not logged in') }, 401);
    ctx.body = method === 'POST' || method === 'PATCH' ? await readBody(request) : {};
    const handled = (await adminRoutes(ctx)) || (await contentRoutes(ctx)) || (await rowRoutes(ctx));
    return handled || json({ error: 'Not found' }, 404);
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
    await env.DB.prepare('INSERT OR IGNORE INTO admins (email, password_hash) VALUES (?, ?)').bind(normEmail(env.ADMIN_EMAIL), env.ADMIN_PASSWORD_HASH).run();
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

// ---------------------------------------------------------------- admins, password, settings

async function adminRoutes({ parts, method, me, db, body, settings, t }) {
  if (parts[0] === 'password' && parts[1] === 'change' && method === 'POST') {
    const row = await db.prepare('SELECT password_hash FROM admins WHERE email = ?').bind(me).first();
    if (!row || !(await verifyPassword(String(body.current || ''), row.password_hash))) return json({ error: t('The current password is not correct.') }, 400);
    if (String(body.password || '').length < 8) return json({ error: t('The password must be at least 8 characters.') }, 400);
    await db.prepare('UPDATE admins SET password_hash = ? WHERE email = ?').bind(await hashPassword(String(body.password)), me).run();
    return json({ ok: true });
  }

  // Your own name, shown as "Edited by" on pages and events.
  if (parts[0] === 'account' && method === 'PATCH') {
    if ('name' in body) await db.prepare('UPDATE admins SET name = ? WHERE email = ?').bind(cleanName(body.name) || null, me).run();
    return json({ ok: true });
  }

  if (parts[0] === 'settings') {
    if (method === 'GET')
      return json({
        site_title: siteTitle(settings),
        language: settings.language || 'en',
        google_sheet: settings.google_sheet || '',
        visitor_password: settings.visitor_password || '',
        tagline: settings.tagline || '',
        footer: settings.footer || '',
        map_title: settings.map_title || '',
      });
    if (method === 'PATCH') {
      const sets = [];
      if (typeof body.site_title === 'string' && body.site_title.trim()) sets.push(['site_title', body.site_title.trim().slice(0, 120)]);
      if (body.language === 'en' || body.language === 'sv') sets.push(['language', body.language]);
      if (typeof body.google_sheet === 'string') {
        const id = sheetIdFrom(body.google_sheet);
        if (body.google_sheet.trim() && !id) return json({ error: t('That does not look like a Google Sheet link.') }, 400);
        sets.push(['google_sheet', id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : '']);
      }
      for (const k of ['tagline', 'footer', 'visitor_password', 'map_title']) if (typeof body[k] === 'string') sets.push([k, body[k].trim().slice(0, 2000)]);
      await putSettings(db, sets);
      return json({ ok: true });
    }
  }

  if (parts[0] !== 'admins') return null;
  if (!parts[1] && method === 'GET') {
    const r = await db.prepare('SELECT email, name, created_at FROM admins WHERE password_hash IS NOT NULL ORDER BY created_at').all();
    return json({ me, admins: r.results });
  }
  // A new admin gets a password from the admin who adds them, and can log in at once.
  if (!parts[1] && method === 'POST') {
    const email = normEmail(body.email);
    if (!validEmail(email)) return json({ error: t('Enter a valid email address.') }, 400);
    const existing = await db.prepare('SELECT password_hash FROM admins WHERE email = ?').bind(email).first();
    if (existing && existing.password_hash) return json({ error: t('The person is already an admin.') }, 400);
    const name = cleanName(body.name);
    if (!name) return json({ error: t('Name is missing') }, 400);
    if (String(body.password || '').length < 8) return json({ error: t('The password must be at least 8 characters.') }, 400);
    const hash = await hashPassword(String(body.password));
    if (existing) await db.prepare('UPDATE admins SET password_hash = ?, name = ? WHERE email = ?').bind(hash, name, email).run();
    else await db.prepare('INSERT INTO admins (email, name, password_hash, invited_by) VALUES (?, ?, ?, ?)').bind(email, name, hash, me).run();
    return json({ ok: true, created: true });
  }
  if (parts[1] && parts[2] === 'password' && method === 'POST') {
    const email = normEmail(parts[1]);
    if (String(body.password || '').length < 8) return json({ error: t('The password must be at least 8 characters.') }, 400);
    const r = await db.prepare('UPDATE admins SET password_hash = ? WHERE email = ?').bind(await hashPassword(String(body.password)), email).run();
    if (!r.meta.changes) return json({ error: t('Admin not found.') }, 404);
    return json({ ok: true });
  }
  if (parts[1] && method === 'DELETE') {
    const email = normEmail(parts[1]);
    if (email === me) return json({ error: t('You cannot remove yourself.') }, 400);
    const active = await db.prepare('SELECT COUNT(*) AS n FROM admins WHERE password_hash IS NOT NULL AND email != ?').bind(email).first();
    if (!active.n) return json({ error: t('There must be at least one admin.') }, 400);
    await db.prepare('DELETE FROM admins WHERE email = ?').bind(email).run();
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

// A calendar is a list of events that admins add on the site (stored in the database, not the sheet).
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
  groups: [],
  add_label: t('Add an event'),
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
        config = cleanConfig({ columns, sheet: { gid }, add_label: t('Add to {table}', { table: name }), groups: [] });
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
    if (!parts[1] && method === 'POST') return upload(db, body, t);
    if (parts[1] && method === 'DELETE') {
      await db.batch([db.prepare('DELETE FROM file_chunks WHERE name = ?').bind(parts[1]), db.prepare('DELETE FROM files WHERE name = ?').bind(parts[1])]);
      return json({ ok: true });
    }
  }
  return null;
}

async function upload(db, body, t) {
  const form = body.form;
  const file = form && form.get('file');
  if (!file || typeof file === 'string') return json({ error: t('No file') }, 400);
  if (file.size > MAX_FILE) return json({ error: t('The file is too large (max 25 MB)') }, 400);
  // Keep the database well under the free plan's 5 GB.
  const capMb = FILES_MB;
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

// ---------------------------------------------------------------- table settings and calendar events

const COLUMN_TYPES = ['text', 'long', 'url', 'email', 'tags', 'link', 'date', 'image'];
const EDITED_BY = 'edited_by';

// Only known keys and sane values are stored, so a table's settings can't grow without bound.
function cleanConfig(c) {
  const keyOf = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'col';
  const seen = new Set();
  const columns = (Array.isArray(c.columns) ? c.columns : []).filter((col) => col.key !== 'source').slice(0, 30).map((col) => {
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
      ...(col.page_hidden ? { page_hidden: true } : {}),
      ...(col.type === 'tags' && col.map_label ? { map_label: String(col.map_label).slice(0, 40) } : {}),
      ...(col.type === 'date' && col.time ? { time: true } : {}),
      ...(c.sheet && col.column ? { column: String(col.column).slice(0, 120) } : {}),
      ...(parseInt(col.width, 10) > 0 ? { width: Math.max(60, Math.min(800, parseInt(col.width, 10))) } : {}),
      ...(key === EDITED_BY ? { auto: true, type: 'text', required: false } : {}),
    };
  });
  // A calendar has a read-only "Edited by" column, filled in with the name of the admin who saved the event last.
  if (c.calendar && !columns.some((x) => x.key === EDITED_BY)) columns.push({ key: EDITED_BY, label: 'Edited by', type: 'text', list: false, required: false, hidden: false, link_to: null, hint: '', auto: true });
  const keys = columns.map((x) => x.key);
  return {
    columns,
    title: keys.includes(c.title) ? c.title : keys[0] || null,
    groups: (Array.isArray(c.groups) ? c.groups : []).filter((g) => g === '' || keys.includes(g)).slice(0, 6),
    intro: String(c.intro || '').slice(0, 2000),
    add_label: String(c.add_label || '').slice(0, 80),
    search_placeholder: String(c.search_placeholder || '').slice(0, 80),
    layout: c.layout === 'list' ? 'list' : 'table',
    ...(c.hide_headers ? { hide_headers: true } : {}),
    ...(c.private ? { private: true } : {}),
    ...(c.unlisted ? { unlisted: true } : {}),
    ...(c.sheet && gidFrom('#gid=' + (c.sheet.gid || '')) ? { sheet: { gid: String(c.sheet.gid) } } : {}),
    ...(c.calendar ? { calendar: true } : {}),
  };
}

// The name shown for an admin: the name they gave, or the first part of their email.
async function adminName(db, email) {
  if (!email) return null;
  const r = await db.prepare('SELECT name FROM admins WHERE email = ?').bind(email).first();
  return (r && r.name) || email.split('@')[0];
}
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const MAX_CELL = 10000;

// Keeps only the calendar's own columns, trims and checks each value. Returns { data } or { error }.
function cleanRow(config, input, t, previous = null) {
  const data = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const col of config.columns || []) {
    if (col.auto) continue;
    let v = src[col.key];
    if (v === undefined && previous) v = previous[col.key];
    v = String(v ?? '').replace(CONTROL, '').replace(/\r\n?/g, '\n');
    v = col.type === 'long' ? v.trim() : v.replace(/\s+/g, ' ').trim();
    if (v.length > MAX_CELL) return { error: t('"{col}" is too long (max {n} characters).', { col: col.label, n: MAX_CELL }) };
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

// Calendar events: added, edited and deleted by admins. Sheet tables are edited in the sheet.
async function rowRoutes({ parts, method, me, db, body, t }) {
  if (parts[0] !== 'rows') return null;
  const loadTable = async (id) => {
    const sec = await db.prepare("SELECT * FROM sections WHERE id = ? AND kind = 'table'").bind(id).first();
    return sec ? { ...sec, config: safeJson(sec.config) } : null;
  };
  if (!parts[1] && method === 'POST') {
    const sec = await loadTable(parseInt(body.section_id, 10));
    if (!sec) return json({ error: t('The table does not exist.') }, 404);
    if (sec.config.sheet) return json({ error: t('This table is edited in its Google Sheet.') }, 403);
    const clean = cleanRow(sec.config, body.data, t);
    if (clean.error) return json({ error: clean.error }, 400);
    clean.data[EDITED_BY] = await adminName(db, me);
    const r = await db.prepare("INSERT INTO table_rows (section_id, data, status) VALUES (?, ?, 'live')").bind(sec.id, JSON.stringify(clean.data)).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const row = await db.prepare('SELECT * FROM table_rows WHERE id = ?').bind(parseInt(parts[1], 10)).first();
  if (!row) return json({ error: t('The row does not exist.') }, 404);
  if (method === 'PATCH') {
    const sec = await loadTable(row.section_id);
    const clean = cleanRow(sec.config, body.data, t, safeJson(row.data));
    if (clean.error) return json({ error: clean.error }, 400);
    clean.data[EDITED_BY] = await adminName(db, me);
    await db.prepare("UPDATE table_rows SET data = ?, updated_at = datetime('now') WHERE id = ?").bind(JSON.stringify(clean.data), row.id).run();
    return json({ ok: true });
  }
  if (method === 'DELETE') {
    await db.prepare('DELETE FROM table_rows WHERE id = ?').bind(row.id).run();
    return json({ ok: true });
  }
  return null;
}
