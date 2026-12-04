// Injects site data and per-page <title>/meta into the HTML shell so pages render instantly and share nicely.
// Also shows the optional visitor password page (Settings → Visitor password).
import { getSite, currentAdmin, passedGate } from '../lib/server.js';
import { ASSET_VERSION } from '../lib/version.js';

const ASSET = /\.(js|css|svg|png|jpe?g|webp|ico|txt|json|map|woff2?)$/i;

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/files/') || ASSET.test(url.pathname)) {
    return next();
  }
  const res = await next();
  if (!(res.headers.get('Content-Type') || '').includes('text/html')) return res;

  const admin = await currentAdmin(request, env);
  const slug = decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, ''));

  // Optional visitor password: everything except the admin login stays behind it.
  if (!admin && !slug.startsWith('admin')) {
    const gate = await env.DB.prepare("SELECT value FROM settings WHERE key = 'visitor_password'").first();
    if (gate && gate.value) {
      const settings = { visitor_password: gate.value };
      if (!(await passedGate(request, env, settings))) {
        const t = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('site_title', 'language')").all();
        const s = Object.fromEntries(t.results.map((r) => [r.key, r.value]));
        return gatePage(s.site_title || 'My site', s.language || 'en');
      }
    }
  }

  const site = await getSite(env, admin);
  const [first, second] = slug.split('/');
  const page = !slug ? site.pages.find((p) => p.is_home) : site.pages.find((p) => p.slug.toLowerCase() === slug.toLowerCase());
  const section = !page && first ? site.sections.find((s) => s.kind === 'table' && (s.slug || '').toLowerCase() === first.toLowerCase()) : null;
  let title = site.title;
  let desc = '';
  if (page) {
    if (!page.is_home) title = `${page.title} - ${site.title}`;
    desc = describe(page.content);
  } else if (section) {
    title = `${section.name} - ${site.title}`;
    desc = describe(section.config.intro || '');
  }
  const data = JSON.stringify(site).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
  const known = !slug || page || section || slug.startsWith('admin') || first === 'tags' || slug === 'map' || slug === 'lists';
  if (slug === 'map') title = `Full map - ${site.title}`;
  const status = known ? 200 : 404;

  const out = new HTMLRewriter()
    .on('html', { element(el) { el.setAttribute('lang', site.lang); } })
    .on('title', { element(el) { el.setInnerContent(title); } })
    .on('meta[name="description"]', { element(el) { el.setAttribute('content', desc); } })
    .on('meta[property="og:title"]', { element(el) { el.setAttribute('content', title); } })
    .on('meta[property="og:description"]', { element(el) { el.setAttribute('content', desc); } })
    .on('head', { element(el) { el.append(`<script>window.__SITE__=${data}</script>`, { html: true }); } })
    // Versioned script and style links, so browsers fetch the new files right after a deploy.
    .on('script[src^="/"]', { element(el) { el.setAttribute('src', el.getAttribute('src') + '?v=' + ASSET_VERSION); } })
    .on('link[rel="stylesheet"][href^="/"]', { element(el) { el.setAttribute('href', el.getAttribute('href') + '?v=' + ASSET_VERSION); } })
    .transform(res);
  const headers = new Headers(out.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(out.body, { status, headers });
}

function describe(md) {
  return String(md || '')
    .replace(/^---[\s\S]*?\n---\n/, '')
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function gatePage(siteTitle, lang) {
  const sv = lang === 'sv';
  const T = {
    lead: sv ? 'Sajten är lösenordsskyddad.' : 'This site is password protected.',
    label: sv ? 'Lösenord' : 'Password',
    go: sv ? 'Öppna' : 'Enter',
    wrong: sv ? 'Fel lösenord' : 'Wrong password',
  };
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(siteTitle)}</title><link rel="stylesheet" href="/style.css"></head>
<body><div class="login-wrap"><form class="login" id="f"><h1>${esc(siteTitle)}</h1><p>${T.lead}</p>
<label for="p">${T.label}</label><input id="p" type="password" autocomplete="current-password" required autofocus>
<div class="err" id="e" role="alert"></div><button class="btn primary" type="submit">${T.go}</button></form></div>
<script>
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await fetch('/api/gate', { method: 'POST', headers: { 'X-Site': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: document.getElementById('p').value }) });
  if (r.ok) location.reload(); else document.getElementById('e').textContent = ${JSON.stringify(T.wrong)};
});
</script></body></html>`;
  return new Response(html, { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
