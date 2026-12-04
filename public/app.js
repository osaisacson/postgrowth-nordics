/* The public site and the admin editor. Plain JS, no build step.
   Texts are written in English and translated with t() (see i18n.js). */
(function () {
  'use strict';

  // ---------------------------------------------------------------- state
  const S = {
    site: window.__SITE__ || null,
    editing: null, // page id being edited
    dirty: false,
    openSections: loadOpen(),
    graphMode: 'local',
  };
  const app = document.getElementById('app');
  window.t = (k, v) => t(k, v);

  // Translate an English UI text into the site's language (Settings → Language).
  function t(key, vars) {
    const lang = (S.site && S.site.lang) || 'en';
    let s = (lang !== 'en' && window.I18N && window.I18N[lang] && window.I18N[lang][key]) || key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
    return s;
  }

  // ---------------------------------------------------------------- utils
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs)
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
        else n.setAttribute(k, v === true ? '' : v);
      }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const norm = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  const svg = (paths, extra = '') =>
    el('span', { html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${paths}</svg>`, style: { display: 'inline-flex' } });
  const ICON = {
    chev: '<path d="m9 6 6 6-6 6"/>',
    dots: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    expand: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
    global: '<circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="6" r="2.2"/><circle cx="12" cy="18" r="2.2"/><path d="M7.6 7.6 10.6 16M16.4 7.6 13.4 16M8.2 6h7.6"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    quote: '<path d="M3 21c3 0 7-1 7-8V5H3v7h4c0 3-1 5-4 5"/><path d="M14 21c3 0 7-1 7-8V5h-7v7h4c0 3-1 5-4 5"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    hr: '<path d="M3 12h18"/>',
  };
  function iconBtn(icon, title, onclick, cls = '') {
    return el('button', { class: 'icon-btn ' + cls, type: 'button', title, 'aria-label': title, onclick }, svg(ICON[icon]));
  }
  // Admins edit a text where it is shown: click it, type, and press Enter (Escape cancels).
  function editable(node, value, save, { placeholder = '' } = {}) {
    if (!S.site.admin) return node;
    node.classList.add('editable');
    node.title = t('Click to edit');
    if (!value && placeholder) (node.textContent = placeholder), node.classList.add('editable-empty');
    node.addEventListener('click', (e) => {
      if (node.isContentEditable) return;
      e.preventDefault();
      e.stopPropagation();
      node.classList.remove('editable-empty');
      node.textContent = value;
      node.contentEditable = 'plaintext-only';
      node.focus();
      document.getSelection().selectAllChildren(node);
      const done = async (keep) => {
        node.contentEditable = 'false';
        node.removeEventListener('blur', onBlur);
        const v = node.textContent.trim();
        if (!keep || v === value) {
          node.textContent = value || placeholder;
          if (!value && placeholder) node.classList.add('editable-empty');
          return;
        }
        try {
          await save(v);
        } catch (ex) {
          node.textContent = value;
          toast(ex.message, true);
        }
      };
      const onBlur = () => done(true);
      node.addEventListener('blur', onBlur);
      node.onkeydown = (k) => {
        if (k.key === 'Enter') k.preventDefault(), node.blur();
        if (k.key === 'Escape') node.removeEventListener('blur', onBlur), done(false), node.blur();
      };
    });
    return node;
  }
  const saveSetting = async (key, v) => {
    await api('settings', { method: 'PATCH', body: { [key]: v } });
    await reload();
    render();
  };
  const renameSection = async (sec, name) => {
    const r = await api('sections/' + sec.id, { method: 'PATCH', body: { name } });
    await reload();
    if (currentRoute().table) history.replaceState(null, '', '/' + r.slug);
    render();
  };
  function loadOpen() {
    try { return new Set(JSON.parse(localStorage.getItem('site-open') || '[]')); } catch { return new Set(); }
  }
  function saveOpen() {
    try { localStorage.setItem('site-open', JSON.stringify([...S.openSections])); } catch {}
  }
  function toast(msg, err) {
    const t = el('div', { class: 'toast' + (err ? ' err' : '') }, msg);
    document.body.append(t);
    setTimeout(() => t.remove(), err ? 4500 : 2200);
  }

  async function api(path, opts = {}) {
    const init = { method: opts.method || 'GET', headers: { 'X-Site': '1' }, credentials: 'same-origin' };
    if (opts.form) init.body = opts.form;
    else if (opts.body !== undefined) {
      init.body = JSON.stringify(opts.body);
      init.headers['Content-Type'] = 'application/json';
    }
    const res = await fetch('/api/' + path, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('Something went wrong ({n})', { n: res.status }));
    return data;
  }
  async function reload() {
    S.site = await api('site');
  }

  // ---------------------------------------------------------------- lookups
  const pages = () => S.site.pages;
  const sections = () => S.site.sections;
  const home = () => pages().find((p) => p.is_home) || pages()[0];
  const pageUrl = (p) => (p.is_home ? '/' : '/' + encodeURIComponent(p.slug).replace(/%2F/g, '/'));
  function byName(name) {
    const n = norm(name);
    return pages().find((p) => norm(p.title) === n) || pages().find((p) => norm(p.slug) === n) || null;
  }
  const pageSections = () => sections().filter((s) => s.kind !== 'table');
  const tables = () => sections().filter((s) => s.kind === 'table');
  const secUrl = (s) => '/' + encodeURIComponent(s.slug || '');
  const slugText = (s) =>
    String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
  const splitList = (s) => String(s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);

  // Index of table rows ("entries"), shared tags and the links between them. Rebuilt whenever the site data is reloaded.
  let IDX = null;
  let IDX_FOR = null;
  function idx() {
    if (IDX && IDX_FOR === S.site) return IDX;
    const entries = new Map(); // row id -> entry
    const bySec = new Map(); // section id -> entries in row order
    const byTitle = new Map(); // normalized title -> first live entry
    const tags = new Map(); // 'tag:<hub>/<value>' -> tag
    const links = []; // [from node id, to node id]
    for (const sec of tables()) bySec.set(sec.id, []);
    for (const r of S.site.rows || []) {
      const sec = bySec.has(r.section_id) ? sections().find((s) => s.id === r.section_id) : null;
      if (!sec) continue;
      const title = (r.data[sec.config.title] || '').trim();
      if (!title) continue;
      const list = bySec.get(sec.id);
      const base = slugText(title);
      let slug = base;
      for (let n = 2; list.some((e) => e.slug === slug); n++) slug = base + '-' + n;
      const e = { id: 'r' + r.id, row: r, sec, title, slug, url: secUrl(sec) + '/' + slug, pending: r.status === 'pending' };
      list.push(e);
      entries.set(r.id, e);
      if (!e.pending && !byTitle.has(norm(title))) byTitle.set(norm(title), e);
    }
    for (const e of entries.values()) {
      if (e.pending) continue;
      for (const col of e.sec.config.columns || []) {
        const v = e.row.data[col.key];
        if (!v) continue;
        if (col.type === 'tags')
          for (const val of splitList(v)) {
            const hub = slugText(col.label);
            const id = 'tag:' + hub + '/' + slugText(val);
            if (!tags.has(id)) tags.set(id, { id, hub, hubLabel: col.label, value: val, url: '/tags/' + hub + '/' + slugText(val), entries: new Set() });
            tags.get(id).entries.add(e.id);
            links.push([e.id, id]);
          }
        if (col.type === 'link')
          for (const val of splitList(v)) {
            const target = (bySec.get(col.link_to) || []).find((x) => !x.pending && norm(x.title) === norm(val));
            if (target && target !== e) links.push([e.id, target.id]);
          }
      }
    }
    IDX = { entries, bySec, byTitle, tags, links };
    IDX_FOR = S.site;
    return IDX;
  }
  // Shared option lists (like the old "Lists" sheet): one list per tag column name, e.g. Topics or Country.
  // A list holds the values an admin added on the Lists page, plus every value already in use.
  function sharedLists() {
    let saved = {};
    try { saved = JSON.parse((S.site.settings && S.site.settings.lists) || '{}') || {}; } catch {}
    const out = {};
    for (const sec of tables()) for (const c of sec.config.columns || []) if (c.type === 'tags') out[slugText(c.label)] ||= { label: c.label, saved: [], used: [] };
    for (const [hub, vals] of Object.entries(saved)) if (out[hub]) out[hub].saved = vals.slice();
    for (const tg of idx().tags.values()) if (out[tg.hub]) out[tg.hub].used.push(tg.value);
    for (const l of Object.values(out)) {
      const seen = new Set();
      l.values = [...l.saved, ...l.used].filter((v) => !seen.has(norm(v)) && seen.add(norm(v))).sort((a, b) => a.localeCompare(b, S.site.lang));
    }
    return out;
  }
  function colOptions(c) {
    if (c.type === 'link') return (idx().bySec.get(c.link_to) || []).filter((x) => !x.pending).map((x) => x.title).sort((a, b) => a.localeCompare(b, S.site.lang));
    if (c.type === 'tags') return (sharedLists()[slugText(c.label)] || { values: [] }).values;
    return [];
  }
  // A drop-down under a tag or link field: pick an existing value or keep typing a new one.
  // Several values are separated by commas; the list suggests for the part after the last comma.
  function attachPicker(input, c) {
    let menu = null, items = [], at = -1;
    const parts = () => input.value.split(',');
    const current = () => parts().pop().trim();
    const close = () => { menu?.remove(); menu = null; at = -1; };
    const choose = (v) => {
      const p = parts(); p.pop();
      input.value = [...p.map((x) => x.trim()).filter(Boolean), v].join(', ') + ', ';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      open();
    };
    const open = () => {
      const q = norm(current());
      const chosen = new Set(parts().slice(0, -1).map((x) => norm(x.trim())));
      const all = colOptions(c).filter((o) => !chosen.has(norm(o)));
      items = all.filter((o) => !q || norm(o).includes(q)).slice(0, 60);
      close();
      const typed = current();
      const isNew = typed && !colOptions(c).some((o) => norm(o) === norm(typed));
      if (!items.length && !isNew) return;
      menu = el('ul', { class: 'picker', role: 'listbox' });
      items.forEach((o, i) => menu.append(el('li', { role: 'option', onmousedown: (e) => { e.preventDefault(); choose(o); } }, o)));
      if (isNew && c.type === 'tags') menu.append(el('li', { class: 'picker-new', onmousedown: (e) => { e.preventDefault(); choose(typed); } }, t('Add new: {value}', { value: typed })));
      const r = input.getBoundingClientRect();
      Object.assign(menu.style, { left: r.left + 'px', top: r.bottom + 2 + 'px', minWidth: Math.max(r.width, 180) + 'px' });
      document.body.append(menu);
    };
    const mark = () => menu && [...menu.children].forEach((li, i) => li.classList.toggle('on', i === at));
    input.setAttribute('autocomplete', 'off');
    input.addEventListener('focus', () => { if (input.readOnly) return; open(); window.addEventListener('scroll', close, true); });
    input.addEventListener('input', (e) => { if (e.isTrusted) open(); });
    input.addEventListener('blur', () => {
      close();
      window.removeEventListener('scroll', close, true);
      input.value = input.value.replace(/[,\s]+$/, '');
    });
    input.addEventListener('keydown', (e) => {
      if (!menu) return;
      const n = menu.children.length;
      if (e.key === 'ArrowDown') { at = (at + 1) % n; mark(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { at = (at - 1 + n) % n; mark(); e.preventDefault(); }
      else if (e.key === 'Escape') { close(); e.stopPropagation(); }
      else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); e.stopPropagation(); menu.children[at].dispatchEvent(new MouseEvent('mousedown')); }
    });
  }
  const entryByName = (name) => idx().byTitle.get(norm(name)) || null;
  const entryById = (id) => (String(id).startsWith('r') ? idx().entries.get(parseInt(String(id).slice(1), 10)) : null);
  const hasFile = (name) => S.site.files.some((f) => norm(f) === norm(name));
  const fileUrl = (name) => '/files/' + encodeURIComponent(S.site.files.find((f) => norm(f) === norm(name)) || name);
  const isFileName = (name) => /\.(png|jpe?g|gif|webp|svg|bmp|avif|pdf|mp4|webm|mp3|m4a|wav|ogg)$/i.test(name);
  const isImage = (name) => /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(name);

  function parseTarget(inner) {
    let [target, ...rest] = inner.split('|');
    const alias = rest.join('|').trim();
    let anchor = '';
    const hashAt = target.indexOf('#');
    if (hashAt >= 0) {
      anchor = target.slice(hashAt + 1).trim();
      target = target.slice(0, hashAt);
    }
    target = target.trim();
    const name = target.split('/').pop().replace(/\.md$/i, '').trim();
    return { target, name, alias, anchor };
  }

  // Outgoing links per page, for the graph and backlinks.
  function linkIndex() {
    const out = new Map();
    const ghosts = new Map();
    const re = /(!?)\[\[([^\]\n]+?)\]\]/g;
    for (const p of pages()) {
      const set = new Set();
      const body = stripMeta(p.content);
      let m;
      while ((m = re.exec(body))) {
        const { name } = parseTarget(m[2]);
        if (!name || isFileName(name)) continue;
        const target = byName(name);
        const entry = !target && entryByName(name);
        if (target) {
          if (target.id !== p.id) set.add('p' + target.id);
        } else if (entry) {
          set.add(entry.id);
        } else {
          const gid = 'g:' + norm(name);
          ghosts.set(gid, name);
          set.add(gid);
        }
      }
      out.set('p' + p.id, set);
    }
    return { out, ghosts };
  }

  // ---------------------------------------------------------------- markdown
  const R = { toc: [], ids: new Map(), depth: 0 };
  function stripMeta(md) {
    return String(md || '')
      .replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
      .replace(/%%[\s\S]*?%%/g, '');
  }
  function headingId(text) {
    let base = String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rubrik';
    let id = base, n = 1;
    while (R.ids.has(id)) id = `${base}-${n++}`;
    R.ids.set(id, true);
    return id;
  }

  marked.use({
    gfm: true,
    breaks: true,
    extensions: [
      {
        name: 'wikilink',
        level: 'inline',
        start(src) {
          const i = src.search(/!?\[\[/);
          return i < 0 ? undefined : i;
        },
        tokenizer(src) {
          const m = /^(!?)\[\[([^\]\n]+?)\]\]/.exec(src);
          if (m) return { type: 'wikilink', raw: m[0], embed: !!m[1], inner: m[2] };
        },
        renderer(tok) {
          return renderWikilink(tok.inner, tok.embed);
        },
      },
      {
        name: 'highlight',
        level: 'inline',
        start(src) {
          const i = src.indexOf('==');
          return i < 0 ? undefined : i;
        },
        tokenizer(src) {
          const m = /^==(?=\S)([^=\n]+?)==/.exec(src);
          if (m) return { type: 'highlight', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
        },
        renderer(tok) {
          return '<mark>' + this.parser.parseInline(tok.tokens) + '</mark>';
        },
      },
    ],
    renderer: {
      heading(text, level, raw) {
        const id = headingId(raw);
        if (R.depth === 0) R.toc.push({ id, level, text: raw.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/[*_`]/g, '') });
        return `<h${level} id="${id}">${text}</h${level}>\n`;
      },
      link(href, title, text) {
        const ext = /^https?:\/\//i.test(href || '');
        const t = title ? ` title="${esc(title)}"` : '';
        return `<a href="${esc(href || '')}"${t}${ext ? ' class="external" target="_blank" rel="noopener"' : ''}>${text}</a>`;
      },
    },
  });

  function renderWikilink(inner, embed) {
    const { target, name, alias, anchor } = parseTarget(inner);
    if (embed) {
      if (isFileName(name)) {
        if (!hasFile(name)) return `<span class="missing-file">[${esc(t('missing file'))}: ${esc(name)}]</span>`;
        const url = fileUrl(name);
        if (isImage(name)) {
          let size = '';
          const m = /^(\d+)(?:x(\d+))?$/.exec(alias);
          if (m) size = ` width="${m[1]}"` + (m[2] ? ` height="${m[2]}"` : '');
          const alt = m ? name : alias || name;
          return `<img src="${url}" alt="${esc(alt)}"${size} loading="lazy">`;
        }
        if (/\.pdf$/i.test(name)) return `<iframe class="pdf-embed" src="${url}" title="${esc(name)}"></iframe><a href="${url}" target="_blank" rel="noopener">${esc(name)}</a>`;
        if (/\.(mp4|webm)$/i.test(name)) return `<video src="${url}" controls style="max-width:100%"></video>`;
        if (/\.(mp3|m4a|wav|ogg)$/i.test(name)) return `<audio src="${url}" controls></audio>`;
      }
      const p = byName(name);
      if (p && R.depth < 1) {
        R.depth++;
        const html = marked.parse(stripMeta(p.content));
        R.depth--;
        return `<div class="note-embed"><a class="note-embed-title internal" href="${pageUrl(p)}">${esc(p.title)}</a>${html}</div>`;
      }
    }
    const label = esc(alias || (anchor && !target ? anchor : inner.split('|')[0].split('/').pop()));
    if (!target && anchor) return `<a class="internal" href="#${esc(headingIdPreview(anchor))}">${label}</a>`;
    if (isFileName(name)) {
      return hasFile(name)
        ? `<a class="internal" href="${fileUrl(name)}" target="_blank" rel="noopener">${label}</a>`
        : `<span class="missing-file">${label}</span>`;
    }
    const p = byName(name);
    if (p) return `<a class="internal" href="${pageUrl(p)}${anchor ? '#' + esc(headingIdPreview(anchor)) : ''}">${label}</a>`;
    const entry = entryByName(name);
    if (entry) return `<a class="internal" href="${esc(entry.url)}">${label}</a>`;
    const tbl = tables().find((s) => norm(s.name) === norm(name));
    if (tbl) return `<a class="internal" href="${esc(secUrl(tbl))}">${label}</a>`;
    const admin = S.site.admin;
    return `<span class="unresolved${admin ? ' can-create' : ''}" data-create="${esc(name)}"${admin ? ' title="' + esc(t('Click to create the page')) + '"' : ''}>${label}</span>`;
  }
  function headingIdPreview(text) {
    return String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function renderMarkdown(md) {
    R.toc = [];
    R.ids = new Map();
    R.depth = 0;
    const html = marked.parse(stripMeta(md));
    return { html, toc: R.toc.slice() };
  }

  // ---------------------------------------------------------------- routing
  function currentRoute() {
    const path = decodeURIComponent(location.pathname.replace(/^\/+|\/+$/g, ''));
    if (path === 'admin') return { admin: true };
    if (path === 'admin/reset') return { reset: true };
    if (!path) return { page: home() };
    if (path === 'map') return { map: true };
    if (path === 'lists' && S.site.admin) return { lists: true };
    const pg = pages().find((p) => p.slug === path) || pages().find((p) => p.slug.toLowerCase() === path.toLowerCase());
    if (pg) return { page: pg };
    const [a, b, c] = path.split('/');
    if (a === 'tags' && b && c) {
      const tag = idx().tags.get('tag:' + b + '/' + c);
      return tag ? { tag } : { missing: path };
    }
    if (a === 'tags' && b) return { hub: b };
    const sec = tables().find((x) => (x.slug || '').toLowerCase() === a.toLowerCase());
    if (sec && !b) return { table: sec };
    // Calendars: events are added and edited on a page, like an Obsidian note.
    if (sec && b === 'new' && sec.config.calendar) return { eventNew: sec };
    if (sec && b) {
      const e = (idx().bySec.get(sec.id) || []).find((x) => x.slug === b);
      if (e && sec.config.calendar && new URLSearchParams(location.search).has('edit')) return { eventEdit: e };
      return e ? { entry: e } : { missing: path };
    }
    return { page: byName(path) || null, missing: path };
  }

  async function navigate(url, { replace = false } = {}) {
    if (S.dirty && !(await confirmDlg(t('Unsaved changes'), t('You have changes that are not saved. Leave the page anyway?'), t('Leave')))) return;
    S.dirty = false;
    S.editing = null;
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
    render();
    const hash = location.hash.slice(1);
    if (hash) document.getElementById(decodeURIComponent(hash))?.scrollIntoView();
    else window.scrollTo(0, 0);
  }
  window.addEventListener('popstate', () => {
    S.editing = null;
    S.dirty = false;
    render();
  });
  window.addEventListener('beforeunload', (e) => {
    if (S.dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (a && a.getAttribute('href') && !a.target && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
      const href = a.getAttribute('href');
      if (href.startsWith('/') && !href.startsWith('/files/') && !href.startsWith('//')) {
        e.preventDefault();
        document.body.classList.remove('nav-open');
        const [path, hash] = href.split('#');
        if (path === location.pathname && hash) {
          document.getElementById(decodeURIComponent(hash))?.scrollIntoView({ behavior: 'smooth' });
          history.replaceState(null, '', href);
        } else navigate(href);
        return;
      }
      if (href.startsWith('#')) {
        e.preventDefault();
        document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ behavior: 'smooth' });
        history.replaceState(null, '', href);
      }
    }
    const un = e.target.closest('.unresolved.can-create');
    if (un && !e.target.closest('.preview')) createPageFlow(un.dataset.create);
  });

  // ---------------------------------------------------------------- render
  function render() {
    closeMenus();
    if (!S.site) return;
    const route = currentRoute();
    if (route.reset) return renderReset();
    if (route.admin) {
      if (S.site.admin) return navigate('/', { replace: true });
      return renderLogin();
    }
    const page = route.page;
    const heading = route.eventNew ? t('New event') : route.eventEdit ? route.eventEdit.title : route.map ? t('Full map') : route.lists ? t('Shared lists') : page ? (page.is_home ? null : page.title) : route.table ? route.table.name : route.entry ? route.entry.title : route.tag ? route.tag.value : null;
    document.title = heading ? `${heading} - ${S.site.title}` : S.site.title;
    const editing = page && S.editing === page.id && S.site.admin;
    const wide = !!(route.table || route.hub || route.map || route.lists);

    const layout = el('div', { class: 'layout' + (editing ? ' editing' : '') + (wide ? ' wide' : '') });
    const topbar = el(
      'div',
      { class: 'topbar' },
      iconBtn('menu', t('Menu'), () => document.body.classList.add('nav-open')),
      el('a', { href: '/' }, S.site.title)
    );
    const scrim = el('div', { class: 'scrim', onclick: () => document.body.classList.remove('nav-open') });
    layout.append(renderLeft(page, route));
    const center = el('main', { class: 'center' });
    const inner = el('div', { class: 'center-inner' });
    center.append(inner);
    const right = el('aside', { class: 'right' });
    layout.append(center, right);

    if (route.eventNew || route.eventEdit) {
      renderEventEditor(inner, route.eventNew || route.eventEdit.sec, route.eventEdit || null);
    } else if (route.map) {
      renderMap(inner);
    } else if (route.lists) {
      renderLists(inner);
    } else if (route.table) {
      renderTable(inner, route.table);
    } else if (route.entry) {
      renderEntry(inner, right, route.entry);
    } else if (route.tag) {
      renderTag(inner, right, route.tag);
    } else if (route.hub) {
      renderHub(inner, route.hub);
    } else if (!page) {
      inner.append(el('h1', { class: 'page-title' }, t('Page not found')), el('p', {}, t('The page you are looking for does not exist.') + ' ', el('a', { href: '/' }, t('Go to the home page'))));
      if (S.site.admin && route.missing) inner.append(el('p', {}, el('button', { class: 'btn primary', onclick: () => createPageFlow(route.missing) }, t('Create the page "{name}"', { name: route.missing }))));
    } else if (editing) {
      renderEditor(inner, page);
    } else {
      renderPage(inner, right, page);
    }
    const footer = (S.site.settings && S.site.settings.footer) || '';
    if (footer || S.site.admin) inner.append(editable(el('footer', { class: 'site-footer' }, footer), footer, (v) => saveSetting('footer', v), { placeholder: t('Add a footer, e.g. a contact address') }));
    app.replaceChildren(topbar, scrim, layout);
  }

  // ---------- left nav
  function renderLeft(page, route = currentRoute()) {
    const left = el('aside', { class: 'left' });
    left.append(el('a', { class: 'site-title', href: '/' }, S.site.title));
    const tagline = (S.site.settings && S.site.settings.tagline) || '';
    if (tagline) left.append(editable(el('div', { class: 'tagline' }, tagline), tagline, (v) => saveSetting('tagline', v)));
    const nav = el('nav', { class: 'nav', 'aria-label': t('Sections') });
    const admin = S.site.admin;
    const h = home();
    if (h) nav.append(el('div', { class: 'nav-section' }, el('div', { class: 'nav-row' }, el('a', { class: 'nav-table' + (page && page.id === h.id ? ' active' : ''), href: '/' }, h.title))));

    // The menu: sections (folders), pages, tables and calendars. Each level keeps one shared order,
    // and admins drag items to reorder them or to move them into or out of a section.
    const itemsIn = (parentId) =>
      [
        ...sections().filter((x) => (x.parent_id ?? null) === parentId).map((x) => ({ key: 's' + x.id, sort: x.sort, sec: x })),
        ...pages().filter((p) => (p.section_id ?? null) === parentId && !p.is_home).map((p) => ({ key: 'p' + p.id, sort: p.sort, page: p })),
      ].sort((x, y) => x.sort - y.sort || (x.sec ? 0 : 1) - (y.sec ? 0 : 1) || parseInt(x.key.slice(1), 10) - parseInt(y.key.slice(1), 10));
    const isFolder = (it) => it.sec && it.sec.kind !== 'table';
    const dragRow = (row, it, parentId) => {
      if (!admin) return row;
      row.draggable = true;
      row.dataset.key = it.key;
      row.addEventListener('dragstart', (e) => {
        S.dragging = { key: it.key, folder: isFolder(it) };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', it.key);
        e.stopPropagation();
      });
      row.addEventListener('dragend', () => {
        S.dragging = null;
        document.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into'));
      });
      const zone = (e) => {
        const d = S.dragging;
        if (!d || d.key === it.key) return null;
        const r = row.getBoundingClientRect();
        const y = (e.clientY - r.top) / r.height;
        if (isFolder(it) && !d.folder && y > 0.25 && y < 0.75) return 'into';
        if (d.folder && parentId !== null) return null; // sections stay at the top level
        return y < 0.5 ? 'before' : 'after';
      };
      row.addEventListener('dragover', (e) => {
        const z = zone(e);
        if (!z) return;
        e.preventDefault();
        e.stopPropagation();
        row.classList.remove('drop-before', 'drop-after', 'drop-into');
        row.classList.add('drop-' + z);
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after', 'drop-into'));
      row.addEventListener('drop', async (e) => {
        const z = zone(e);
        row.classList.remove('drop-before', 'drop-after', 'drop-into');
        if (!z) return;
        e.preventDefault();
        e.stopPropagation();
        const key = S.dragging.key;
        S.dragging = null;
        const into = z === 'into' ? it.sec.id : parentId;
        const keys = itemsIn(into).map((x) => x.key).filter((k) => k !== key);
        if (z === 'into') keys.push(key);
        else keys.splice(keys.indexOf(it.key) + (z === 'after' ? 1 : 0), 0, key);
        if (z === 'into') S.openSections.add(it.sec.id), saveOpen();
        try {
          await api('nav/order', { method: 'POST', body: { parent_id: into, items: keys } });
        } catch (ex) {
          toast(ex.message, true);
        }
        await reload();
        render();
      });
      return row;
    };
    const addMenu = (anchor, parentId) =>
      showMenu(anchor, [
        ...(parentId === null ? [{ text: t('Section'), run: () => addItem('section', null) }] : []),
        { text: t('Text'), run: () => addItem('text', parentId) },
        { text: t('Table'), run: () => addItem('table', parentId) },
        { text: t('Calendar'), run: () => addItem('calendar', parentId) },
      ]);
    const addRow = (parentId) =>
      el('div', { class: 'nav-row nav-add' }, el('button', { type: 'button', class: 'nav-add-btn', title: parentId === null ? t('Add to the menu') : t('Add to this section'), 'aria-label': parentId === null ? t('Add to the menu') : t('Add to this section'), onclick: (e) => addMenu(e.currentTarget, parentId) }, svg(ICON.plus, 'width="14" height="14"')));
    const leafRow = (it, parentId, nested) => {
      const cls = nested ? 'nav-page' : 'nav-table';
      if (it.page) {
        const p = it.page;
        return dragRow(el('div', { class: 'nav-row' }, el('a', { class: cls + (page && page.id === p.id ? ' active' : ''), href: pageUrl(p) }, p.title)), it, parentId);
      }
      const sec = it.sec;
      const active = (route.table && route.table.id === sec.id) || (route.entry && route.entry.sec.id === sec.id);
      const pending = admin ? (idx().bySec.get(sec.id) || []).filter((e) => e.pending).length : 0;
      const row = el('div', { class: 'nav-row' }, el('a', { class: cls + (active ? ' active' : ''), href: secUrl(sec) }, sec.name, pending ? el('span', { class: 'count', title: t('Waiting for approval') }, pending) : null));
      if (admin) row.append(el('div', { class: 'row-actions' }, iconBtn('dots', t('More options'), (e) => tableMenu(e.currentTarget, sec))));
      return dragRow(row, it, parentId);
    };
    for (const it of itemsIn(null)) {
      if (!isFolder(it)) {
        nav.append(el('div', { class: 'nav-section' }, leafRow(it, null, false)));
        continue;
      }
      const sec = it.sec;
      const kids = itemsIn(sec.id);
      const containsCurrent = (page && page.section_id === sec.id) || kids.some((k) => k.sec && ((route.table && route.table.id === k.sec.id) || (route.entry && route.entry.sec.id === k.sec.id)));
      const open = S.openSections.has(sec.id) || containsCurrent;
      const box = el('div', { class: 'nav-section' + (open ? ' open' : '') });
      const toggle = el(
        'button',
        {
          class: 'nav-toggle',
          type: 'button',
          'aria-expanded': open ? 'true' : 'false',
          onclick: () => {
            const isOpen = box.classList.toggle('open');
            toggle.setAttribute('aria-expanded', isOpen);
            if (isOpen) S.openSections.add(sec.id);
            else S.openSections.delete(sec.id);
            saveOpen();
          },
        },
        el('span', { class: 'chev', html: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">${ICON.chev}</svg>` }),
        el('span', {}, sec.name)
      );
      const row = el('div', { class: 'nav-row' }, toggle);
      if (admin) row.append(el('div', { class: 'row-actions' }, iconBtn('dots', t('More options'), (e) => sectionMenu(e.currentTarget, sec, pages().filter((p) => p.section_id === sec.id)))));
      const list = el('div', { class: 'nav-pages' });
      for (const k of kids) list.append(leafRow(k, sec.id, true));
      if (admin) list.append(addRow(sec.id));
      box.append(dragRow(row, it, null), list);
      nav.append(box);
    }
    if (admin) nav.append(addRow(null));
    nav.append(el('div', { class: 'nav-section nav-extra' }, el('div', { class: 'nav-row' }, el('a', { class: 'nav-table' + (route.map ? ' active' : ''), href: '/map' }, t('Full map')))));
    left.append(nav);

    if (admin) {
      left.append(
        el(
          'div',
          { class: 'admin-foot' },
          el('span', { class: 'badge' }, t('Admin')),
          el('button', { type: 'button', onclick: manageAdmins }, t('Admins')),
          S.site.settings.google_sheet ? null : el('button', { type: 'button', onclick: () => navigate('/lists') }, t('Shared lists')),
          el('button', { type: 'button', onclick: showTrash }, t('Recently deleted')),
          el('button', { type: 'button', onclick: myAccount }, t('My account')),
          el('button', { type: 'button', onclick: siteSettings }, t('Settings')),
          el('button', { type: 'button', onclick: logout }, t('Log out'))
        )
      );
    }
    return left;
  }

  function inlineInput(container, placeholder, onSubmit, initial = '') {
    container.querySelector('.inline-input')?.remove();
    const input = el('input', { class: 'inline-input', placeholder, value: initial });
    let busy = false;
    const done = async (commit) => {
      if (busy) return;
      const v = input.value.trim();
      if (!commit || !v) return input.remove();
      busy = true;
      try {
        await onSubmit(v);
      } catch (err) {
        toast(err.message, true);
        busy = false;
        input.focus();
      }
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
    });
    input.addEventListener('blur', () => setTimeout(() => !busy && done(!!input.value.trim()), 100));
    container.append(input);
    input.focus();
    input.select();
  }

  // ---------- page view
  function renderPage(inner, right, page) {
    const { html, toc } = renderMarkdown(page.content);
    const head = el('div', { class: 'page-head' }, editable(el('h1', { class: 'page-title' }, page.title), page.title, async (title) => {
      const r = await api('pages/' + page.id, { method: 'PATCH', body: { title } });
      await reload();
      if (!page.is_home) history.replaceState(null, '', '/' + r.slug);
      render();
    }));
    if (S.site.admin) {
      head.append(
        el(
          'div',
          { class: 'page-tools' },
          el('button', { class: 'btn', type: 'button', onclick: () => startEdit(page) }, svg(ICON.edit, 'width="15" height="15"'), t('Edit')),
          el('button', { class: 'btn', type: 'button', title: t('Page settings'), 'aria-label': t('Page settings'), onclick: (e) => pageOptionsMenu(e.currentTarget, page) }, svg(ICON.dots, 'width="16" height="16"'))
        )
      );
    }
    const article = el('article', { class: 'markdown', html });
    inner.append(head, article);
    if (page.updated_by) inner.append(lastEdited(page.updated_by, page.updated_at));

    const { out } = linkIndex();
    if (page.options.backlinks) {
      const back = pages().filter((p) => p.id !== page.id && out.get('p' + p.id)?.has('p' + page.id));
      if (back.length)
        inner.append(el('section', { class: 'backlinks' }, el('h4', {}, t('Links here')), back.map((p) => el('a', { href: pageUrl(p) }, p.title))));
    }

    // Only show the graph when this page links somewhere or is linked to.
    if (graphData(page, 'local').nodes.length > 1) right.append(renderGraphCard(page));
    if (toc.length && page.options.toc !== false) {
      const min = Math.min(...toc.map((t) => t.level));
      const nav = el(
        'nav',
        { class: 'toc', 'aria-label': t('Contents') },
        toc.map((t) => el('a', { href: '#' + t.id, 'data-id': t.id, style: { marginLeft: (t.level - min) * 14 + 'px' } }, t.text))
      );
      right.append(nav);
      requestAnimationFrame(() => trackToc(nav, article));
    }
  }

  function trackToc(nav, article) {
    const heads = [...article.querySelectorAll('h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]')];
    if (!heads.length) return;
    const update = () => {
      let active = heads[0];
      for (const h of heads) if (h.getBoundingClientRect().top < 120) active = h;
      nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.id === active.id));
    };
    update();
    const onScroll = () => {
      if (!nav.isConnected) return window.removeEventListener('scroll', onScroll);
      update();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // ---------- graph
  // Graph colours for table rows (one per table) and tags; pages use the theme's node colour.
  const TABLE_COLORS = ['#1f5c40', '#43a06b', '#79c08f', '#2f7d55', '#5a8f6e', '#9bcfaa'];
  const tableColor = (sec) => TABLE_COLORS[Math.max(0, tables().indexOf(sec)) % TABLE_COLORS.length];

  // `center` is a page object, or a node id ('r12' for a row, 'tag:topics/energy' for a tag).
  // Ways to look at the full map: one per tag column (e.g. Country, Topics). Each shows only its own
  // tags. Links between rows show where the linked table has that tag column too, and written pages
  // (like the home page) only in the first way. Tag columns found in more of the tables that others link to come first.
  function mapLenses() {
    const lenses = new Map();
    const linkedTo = new Set();
    for (const sec of tables()) for (const c of cols(sec)) if (c.type === 'link' && c.link_to) linkedTo.add(c.link_to);
    for (const sec of tables())
      for (const c of cols(sec)) {
        if (c.type !== 'tags' || (c.hidden && !S.site.admin)) continue;
        const hub = slugText(c.label);
        const l = lenses.get(hub) || { hub, label: '', secs: new Set(), rank: 0 };
        if (!l.label || c.map_label) l.label = c.map_label || t('By {name}', { name: c.label.toLowerCase() });
        l.secs.add(sec.id);
        if (linkedTo.has(sec.id) && !l.secs.has('x' + sec.id)) l.rank -= 1; // tables others link to (like places) first
        lenses.set(hub, l);
      }
    return [...lenses.values()].sort((a, b) => a.rank - b.rank);
  }

  function graphData(center, mode, lens) {
    const { out, ghosts } = linkIndex();
    const I = idx();
    const links = [];
    for (const [src, set] of out) for (const target of set) links.push({ source: src, target });
    for (const [a, b] of I.links) links.push({ source: a, target: b });
    const label = (id) => {
      if (id.startsWith('g:')) return ghosts.get(id);
      if (id.startsWith('tag:')) return I.tags.get(id)?.value || id;
      if (id.startsWith('r')) return entryById(id)?.title || id;
      const p = pages().find((p) => 'p' + p.id === id);
      return p ? (p.is_home ? S.site.title : p.title) : id;
    };
    const color = (id) => {
      if (id.startsWith('tag:')) return '#a8d5b5';
      const e = id.startsWith('r') && entryById(id);
      return e ? tableColor(e.sec) : null;
    };
    let ids;
    const cur = typeof center === 'string' ? center : center ? 'p' + center.id : null;
    const lens0 = home() && cur === 'p' + home().id ? mapLenses()[0] : null;
    if (mode === 'local' && lens0) {
      // The home page's small graph: the network in the middle with its countries (or other first tags) around it.
      ids = new Set([cur]);
      links.length = 0;
      for (const id of I.tags.keys()) if (id.startsWith('tag:' + lens0.hub + '/')) ids.add(id), links.push({ source: cur, target: id });
    } else if (mode === 'local' && cur) {
      ids = new Set([cur]);
      for (const l of links) {
        if (l.source === cur) ids.add(l.target);
        if (l.target === cur) ids.add(l.source);
      }
    } else if (lens) {
      const first = mapLenses()[0]?.hub === lens.hub;
      const keep = links.filter((l) => {
        const a = l.source, b = l.target;
        if (b.startsWith('g:')) return false; // [[links]] to table names, not real pages
        if (b.startsWith('tag:')) return b.startsWith('tag:' + lens.hub + '/');
        if (a.startsWith('r') && b.startsWith('r')) return lens.secs.has(entryById(b)?.sec.id);
        return first; // links from written pages
      });
      // In the first view the home page is the centre, linked to each of its tags (e.g. every country).
      if (first && home()) for (const id of I.tags.keys()) if (id.startsWith('tag:' + lens.hub + '/')) keep.push({ source: 'p' + home().id, target: id });
      links.length = 0;
      links.push(...keep);
      ids = new Set();
      if (first) for (const p of pages()) ids.add('p' + p.id);
      for (const e of I.entries.values()) if (!e.pending && lens.secs.has(e.sec.id)) ids.add(e.id);
      for (const l of keep) ids.add(l.source), ids.add(l.target);
      for (const id of [...ids]) if (id.startsWith('tag:') && !id.startsWith('tag:' + lens.hub + '/')) ids.delete(id);
    } else {
      ids = new Set([...pages().map((p) => 'p' + p.id), ...ghosts.keys(), ...[...I.entries.values()].filter((e) => !e.pending).map((e) => e.id), ...I.tags.keys()]);
    }
    return {
      nodes: [...ids].map((id) => {
        const n = { id, label: label(id), ghost: id.startsWith('g:'), color: color(id), home: !!home() && id === 'p' + home().id };
        // In a view of one tag column other than the first (e.g. "by topic"), its tags are purple.
        if (lens && id.startsWith('tag:') && mapLenses()[0]?.hub !== lens.hub) (n.color = '#b9a0dc'), (n.textColor = '#6b3fa0');
        return n;
      }),
      links: links.filter((l) => ids.has(l.source) && ids.has(l.target)),
      current: cur,
    };
  }
  function openNode(n) {
    const p = pages().find((p) => 'p' + p.id === n.id);
    if (p) return navigate(pageUrl(p));
    const e = entryById(n.id);
    if (e) return navigate(e.url);
    const tag = idx().tags.get(n.id);
    if (tag) navigate(tag.url);
  }
  function renderGraphCard(page) {
    const card = el('div', { class: 'graph-card' });
    const canvas = el('canvas', { 'aria-label': t('Graph of linked pages'), role: 'img' });
    let graph;
    const toggle = iconBtn('global', t('Show the whole graph'), () => {
      S.graphMode = S.graphMode === 'local' ? 'global' : 'local';
      graph.radial = S.graphMode === 'local' && page && page === home();
      toggle.classList.toggle('on', S.graphMode === 'global');
      toggle.title = S.graphMode === 'local' ? t('Show the whole graph') : t('Show local graph');
      const d = graphData(page, S.graphMode);
      graph.setData(d.nodes, d.links, d.current);
    }, S.graphMode === 'global' ? 'on' : '');
    const tools = el('div', { class: 'graph-tools' }, toggle, iconBtn('expand', t('Full map'), () => navigate('/map')));
    card.append(tools, canvas);
    requestAnimationFrame(() => {
      const d = graphData(page, S.graphMode);
      graph = new PGSGraph(canvas, { ...d, radial: S.graphMode === 'local' && page && page === home(), onClick: openNode });
    });
    return card;
  }
  function openGraphModal(page) {
    const card = el('div', { class: 'graph-card' });
    const canvas = el('canvas');
    let graph;
    let mode = 'global';
    const lenses = mapLenses();
    let lens = lenses.length > 1 ? lenses[0] : null;
    const redraw = () => {
      const d = graphData(page, mode, mode === 'global' ? lens : null);
      graph.setData(d.nodes, d.links, d.current);
    };
    const lensBar =
      lenses.length > 1
        ? el(
            'div',
            { class: 'segmented map-lens', role: 'group' },
            lenses.map((l) =>
              el('button', { type: 'button', 'aria-pressed': String(l === lens), onclick: (e) => {
                lens = l;
                mode = 'global';
                toggle.classList.add('on');
                lensBar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
                redraw();
              } }, l.label)
            )
          )
        : null;
    const toggle = iconBtn('global', t('Show local graph'), () => {
      mode = mode === 'local' ? 'global' : 'local';
      toggle.classList.toggle('on', mode === 'global');
      if (lensBar) lensBar.hidden = mode !== 'global';
      redraw();
    }, 'on');
    const close = () => {
      modal.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => e.key === 'Escape' && close();
    card.append(el('div', { class: 'graph-tools' }, toggle, iconBtn('close', t('Close'), close)), lensBar, canvas);
    const modal = el('div', { class: 'graph-modal', onclick: (e) => e.target === modal && close() }, card);
    document.body.append(modal);
    document.addEventListener('keydown', onKey);
    requestAnimationFrame(() => {
      const d = graphData(page, mode, lens);
      graph = new PGSGraph(canvas, {
        ...d,
        labelZoom: 0.4,
        onClick: (n) => {
          close();
          openNode(n);
        },
      });
    });
  }

  // ---------------------------------------------------------------- menus & dialogs
  function closeMenus() {
    document.querySelectorAll('.menu').forEach((m) => m.remove());
  }
  function showMenu(anchor, items) {
    closeMenus();
    // No separator at the ends or twice in a row.
    items = items.filter((it, i, a) => it !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));
    while (items[items.length - 1] === '-') items.pop();
    const menu = el('div', { class: 'menu', role: 'menu' });
    for (const it of items) {
      if (it === '-') menu.append(el('div', { class: 'sep' }));
      else if (it.label && !it.run) menu.append(el('div', { class: 'label' }, it.label));
      else
        menu.append(
          el(
            'button',
            {
              type: 'button',
              role: it.check !== undefined ? 'menuitemcheckbox' : 'menuitem',
              'aria-checked': it.check !== undefined ? String(!!it.check) : null,
              class: it.danger ? 'danger' : '',
              onclick: () => {
                closeMenus();
                Promise.resolve(it.run()).catch((err) => toast(err.message, true));
              },
            },
            it.check !== undefined ? el('span', { class: 'check' + (it.check ? ' on' : '') }) : null,
            it.text
          )
        );
    }
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    let left = Math.min(r.right - mw, window.innerWidth - mw - 8);
    if (left < 8) left = Math.min(r.left, window.innerWidth - mw - 8);
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4);
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = top + 'px';
    menu.querySelector('button')?.focus();
    setTimeout(() => {
      const off = (e) => {
        if (!menu.contains(e.target)) {
          menu.remove();
          document.removeEventListener('pointerdown', off);
        }
      };
      document.addEventListener('pointerdown', off);
      menu.addEventListener('keydown', (e) => e.key === 'Escape' && menu.remove());
    });
  }

  function dialog({ title, text, link, input, select, confirm = t('OK'), danger = false }) {
    return new Promise((resolve) => {
      const inp = input ? el('input', { value: input.value || '', placeholder: input.placeholder || '', type: input.type || 'text' }) : null;
      const sel = select ? el('select', {}, select.options.map((o) => el('option', { value: o.value, selected: o.value === select.value }, o.label))) : null;
      const dlg = el('dialog', { class: 'dlg' });
      const form = el(
        'form',
        { method: 'dialog' },
        el('h3', {}, title),
        text ? el('p', {}, text) : null,
        link ? el('p', {}, el('a', { href: link.href, target: '_blank', rel: 'noopener' }, link.text + ' ↗')) : null,
        inp,
        sel,
        el(
          'div',
          { class: 'actions' },
          el('button', { class: 'btn', type: 'button', onclick: () => dlg.close('cancel') }, t('Cancel')),
          el('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), value: 'ok', type: 'submit' }, confirm)
        )
      );
      dlg.append(form);
      dlg.addEventListener('close', () => {
        const ok = dlg.returnValue === 'ok';
        dlg.remove();
        if (!ok) return resolve(null);
        resolve(inp ? inp.value.trim() || null : sel ? sel.value : true);
      });
      document.body.append(dlg);
      dlg.showModal();
      (inp || sel)?.focus();
      inp?.select();
    });
  }
  const confirmDlg = (title, text, confirm, danger) => dialog({ title, text, confirm, danger });

  // Visitors give their name before their first change; it is remembered on this device and saved in the
  // table's "Edited by" column. Admins are named by their account. Returns null if the visitor cancels.
  const NAME_KEY = 'pgs:editor-name';
  const savedName = () => { try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; } };
  const keepName = (v) => { try { v ? localStorage.setItem(NAME_KEY, v) : localStorage.removeItem(NAME_KEY); } catch {} };
  let askingName = null;
  async function editorName() {
    if (S.site.admin) return null;
    if (savedName().trim().length >= 2) return savedName().trim();
    askingName ||= dialog({ title: t('Your name'), text: t('Changes here are open to everyone, so we show who made each one. Your name is saved with the row in the "Edited by" column.'), input: { placeholder: t('Your name') }, confirm: t('Save') }).finally(() => (askingName = null));
    const v = await askingName;
    if (!v || v.trim().length < 2) return undefined;
    keepName(v.trim());
    return v.trim();
  }
  // Cloudflare Turnstile: a quick human check before a visitor adds something new. It usually passes on its
  // own; if Cloudflare is unsure it shows a box to tick. Off when no site key is saved in Settings.
  let turnstileLoading = null;
  async function humanToken() {
    const key = S.site.settings && S.site.settings.turnstile_site_key;
    if (!key || S.site.admin) return null;
    turnstileLoading ||= new Promise((ok, fail) => {
      const sc = el('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true });
      sc.onload = ok;
      sc.onerror = () => { turnstileLoading = null; fail(new Error(t('The human check could not load. Check your connection and try again.'))); };
      document.head.append(sc);
    });
    await turnstileLoading;
    return new Promise((resolve, reject) => {
      const holder = el('div', {});
      const box = el('div', { class: 'human-check', role: 'dialog', 'aria-label': t('Human check') }, el('p', {}, t('Checking that you are human…')), holder);
      document.body.append(box);
      const done = (fn) => (v) => { setTimeout(() => box.remove(), 50); fn(v); };
      window.turnstile.render(holder, {
        sitekey: key,
        appearance: 'interaction-only',
        language: S.site.lang === 'sv' ? 'sv' : 'en',
        callback: done(resolve),
        'error-callback': done(() => reject(new Error(t('The human check failed. Please try again.')))),
        'timeout-callback': done(() => reject(new Error(t('The human check timed out. Please try again.')))),
      });
    });
  }

  // A small "Last edited by ..." line under pages and tables.
  const lastEdited = (name, at) => (at ? el('p', { class: 'modified' }, name ? t('Last edited by {name}, {date}', { name, date: formatDate(at) }) : t('Last changed {date}', { date: formatDate(at) })) : null);

  async function move(list, item, dir, endpoint, extra = {}) {
    const ids = list.map((x) => x.id);
    const i = ids.indexOf(item.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await api(endpoint, { method: 'POST', body: { ids, ...extra } });
    await reload();
    render();
  }

  function sectionMenu(anchor, sec, secPages) {
    const all = sections();
    showMenu(anchor, [
      {
        text: t('Rename…'),
        run: async () => {
          const name = await dialog({ title: t('Rename the section'), input: { value: sec.name }, confirm: t('Save') });
          if (!name) return;
          await api('sections/' + sec.id, { method: 'PATCH', body: { name } });
          await reload();
          render();
        },
      },
      '-',
      {
        text: t('Delete the section'),
        danger: true,
        run: async () => {
          const n = secPages.length;
          const ok = await confirmDlg(
            t('Delete "{name}"?', { name: sec.name }),
            n ? t(n === 1 ? 'The section and its 1 page will be deleted.' : 'The section and its {n} pages will be deleted.', { n }) : t('The section is empty and will be deleted.'),
            t('Delete'),
            true
          );
          if (!ok) return;
          await api('sections/' + sec.id, { method: 'DELETE' });
          await reload();
          const r = currentRoute();
          if (!r.page) navigate('/', { replace: true });
          else render();
        },
      },
    ]);
  }

  async function renamePage(p) {
    const title = await dialog({ title: t('Rename the page'), text: t('Links to the page are updated automatically.'), input: { value: p.title }, confirm: t('Save') });
    if (!title || title === p.title) return;
    const r = await api('pages/' + p.id, { method: 'PATCH', body: { title } });
    await reload();
    const cur = currentRoute().page;
    if (!cur || cur.id === p.id) history.replaceState(null, '', p.is_home ? '/' : '/' + r.slug);
    render();
  }
  async function movePageToSection(p) {
    const opts = pageSections().map((s) => ({ value: String(s.id), label: s.name }));
    if (!opts.length) return toast(t('Create a section first'), true);
    const v = await dialog({ title: t('Move to section'), select: { options: opts, value: String(p.section_id) }, confirm: t('Move') });
    if (!v) return;
    await api('pages/' + p.id, { method: 'PATCH', body: { section_id: parseInt(v, 10) } });
    S.openSections.add(parseInt(v, 10));
    saveOpen();
    await reload();
    render();
  }
  async function deletePage(p) {
    const ok = await confirmDlg(t('Delete "{name}"?', { name: p.title }), t('The page will be deleted. Admins can restore it from Recently deleted. Links to it show as empty links.'), t('Delete'), true);
    if (!ok) return;
    await api('pages/' + p.id, { method: 'DELETE' });
    await reload();
    if (!currentRoute().page) navigate('/', { replace: true });
    else render();
  }
  function pageMenu(anchor, p) {
    const siblings = pages().filter((x) => x.section_id === p.section_id && !x.is_home);
    showMenu(anchor, [
      { text: t('Rename…'), run: () => renamePage(p) },
      { text: t('Move to section…'), run: () => movePageToSection(p) },
      '-',
      { text: t('Delete the page'), danger: true, run: () => deletePage(p) },
    ]);
  }
  function pageOptionsMenu(anchor, p) {
    const setOpt = async (key, val) => {
      await api('pages/' + p.id, { method: 'PATCH', body: { options: { [key]: val } } });
      await reload();
      render();
    };
    const items = [
      { text: t('History…'), run: () => showHistory(p) },
      '-',
      { text: t('Table of contents'), check: p.options.toc !== false, run: () => setOpt('toc', p.options.toc === false) },
      { text: t('Show "Links here"'), check: !!p.options.backlinks, run: () => setOpt('backlinks', !p.options.backlinks) },
    ];
    if (!p.is_home) {
      items.push(
        '-',
        {
          text: t('Make home page'),
          run: async () => {
            const ok = await confirmDlg(t('Make this the home page?'), t('"{name}" is shown when someone opens the home page.', { name: p.title }), t('Yes'));
            if (!ok) return;
            await api('pages/' + p.id + '/home', { method: 'POST' });
            await reload();
            navigate('/', { replace: true });
          },
        },
        '-',
        { text: t('Delete the page'), danger: true, run: () => deletePage(p) }
      );
    }
    showMenu(anchor, items);
  }

  async function createPageFlow(title) {
    if (!S.site.admin) return;
    const cur = currentRoute().page;
    const v = await dialog({
      title: t('Create the page "{name}"', { name: title }),
      text: t('Choose where in the menu the page goes.'),
      select: { options: [{ value: 'top', label: t('Top of the menu') }, ...pageSections().map((s) => ({ value: String(s.id), label: s.name }))], value: cur?.section_id ? String(cur.section_id) : 'top' },
      confirm: t('Create'),
    });
    if (!v) return;
    const r = await api('pages', { method: 'POST', body: { title, section_id: v === 'top' ? null : parseInt(v, 10) } });
    await reload();
    S.editing = r.id;
    history.pushState(null, '', '/' + r.slug);
    render();
  }

  async function siteSettings() {
    let s;
    try {
      s = await api('settings');
    } catch (ex) {
      return toast(ex.message, true);
    }
    const dlg = el('dialog', { class: 'dlg dlg-wide' });
    const field = (label, input, hint) => el('div', { class: 'field' }, el('label', {}, label), input, hint ? el('small', {}, hint) : null);
    const from = el('input', { type: 'email', value: s.email_from, placeholder: 'name@example.org' });
    const host = el('input', { value: s.smtp_host, placeholder: t('e.g. smtp.gmail.com') });
    const port = el('input', { value: s.smtp_port || '465', placeholder: '465' });
    const user = el('input', { value: s.smtp_user, placeholder: t('login name / email'), autocomplete: 'off' });
    const pass = el('input', { type: 'password', placeholder: s.smtp_pass_set ? t('•••••••• (saved, leave empty to keep)') : t('password / app password'), autocomplete: 'new-password' });
    const title = el('input', { value: s.site_title || '', required: true });
    const lang = el('select', {}, el('option', { value: 'en' }, 'English'), el('option', { value: 'sv' }, 'Svenska'));
    lang.value = s.language || 'en';
    const gate = el('input', { value: s.visitor_password || '', autocomplete: 'off' });
    const gsheet = el('input', { value: s.google_sheet || '', placeholder: 'https://docs.google.com/spreadsheets/d/…', autocomplete: 'off' });
    const visitorWrites = tables().some((x) => !x.config.sheet && (x.config.public_add || x.config.public_edit));
    const tsKey = el('input', { value: s.turnstile_site_key || '', placeholder: '0x4AAAA…', autocomplete: 'off' });
    const tsSecret = el('input', { type: 'password', placeholder: s.turnstile_secret_set ? t('•••••••• (saved, leave empty to keep)') : '0x4AAAA…', autocomplete: 'new-password' });
    const lim = s.limits || {};
    const limitInputs = {};
    const limitField = (k, label) => {
      limitInputs[k] = el('input', { type: 'number', min: 0, value: lim[k] ?? '' });
      return field(label, limitInputs[k]);
    };
    const err = el('div', { class: 'err' });
    const testNote = el('div', { class: 'admin-note' });

    const collect = () => ({
      site_title: title.value,
      language: lang.value,
      visitor_password: gate.value,
      limits: Object.fromEntries(Object.entries(limitInputs).map(([k, i]) => [k, i.value])),
      email_from: from.value,
      smtp_host: host.value,
      smtp_port: port.value,
      smtp_user: user.value,
      ...(pass.value ? { smtp_pass: pass.value } : {}),
      google_sheet: gsheet.value,
      turnstile_site_key: tsKey.value,
      ...(tsSecret.value ? { turnstile_secret: tsSecret.value } : {}),
    });
    const save = async () => {
      await api('settings', { method: 'PATCH', body: collect() });
      pass.value = '';
      await reload();
    };

    const testBtn = el(
      'button',
      {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          testNote.replaceChildren(t('Saving and sending…'));
          try {
            await save();
            const r = await api('settings/test-email', { method: 'POST', body: { to: S.site.me } });
            testNote.replaceChildren(el('span', { style: { color: 'var(--accent-hover)' } }, t('Test email sent to {to}. Check the inbox (and the spam folder).', { to: r.to })));
          } catch (ex) {
            testNote.replaceChildren(el('span', { class: 'err' }, ex.message));
          }
        },
      },
      t('Save and send test email')
    );
    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = '';
          try {
            await save();
            render();
            dlg.close();
            toast(t('Settings saved'));
          } catch (ex) {
            err.textContent = ex.message;
          }
        },
      },
      el('h3', {}, t('Settings')),
      field(t('Site name'), title, t('Shown at the top of the menu and in the browser tab.')),
      field(t('Language'), lang, t('The language of menus and buttons. Your own texts are not translated.')),
      field(t('Google Sheet'), gsheet, t('The open Google Sheet that holds the tables, one tab per table. Share it as "Anyone with the link can edit" so people can add themselves.')),
      field(t('Visitor password'), gate, t('Leave empty for a public site. If set, visitors must type it once before they can see anything.')),
      // Limits and the human check only matter where visitors change things on the site itself (not in the Google Sheet).
      ...(visitorWrites ? [
      el('h4', { class: 'settings-sub' }, t('Limits')),
      el('p', { class: 'settings-intro' }, t('Protect the site from floods of rows. When a limit is reached, visitors are told to try later; admins are never limited. The site runs on Cloudflare’s free plan, which stops rather than charges when its own limits are reached.')),
      el('div', { class: 'limit-grid' },
        limitField('visitor_hour', t('Changes per visitor per hour')),
        limitField('visitor_day', t('Changes per visitor per day')),
        limitField('site_day', t('Changes by all visitors per day')),
        limitField('rows_per_table', t('Rows per table')),
        limitField('field_chars', t('Characters per cell')),
        limitField('files_mb', t('Uploaded files, MB in total'))
      ),
      el('h4', { class: 'settings-sub' }, t('Human check')),
      el('p', { class: 'settings-intro' }, t('Cloudflare Turnstile checks that visitors are human before they add something new, usually without them noticing. It is free. Create a widget at dash.cloudflare.com → Turnstile for this site’s address, then paste its two keys here. Leave empty to turn the check off.')),
      field(t('Site key'), tsKey),
      field(t('Secret key'), tsSecret, t('Stored in the site’s database and never shown to visitors.'))
      ] : []),
      el('h4', { class: 'settings-sub' }, t('Email')),
      el('p', { class: 'settings-intro' }, t('Used to send invitations and password resets. Fill in your email provider’s SMTP details.')),
      field(t('Sender address'), from, t('The address emails are sent from.')),
      field(t('SMTP server'), host),
      field(t('Port'), port, t('Usually 465.')),
      field(t('Username'), user),
      field(t('Password'), pass, t('For Gmail: create an app password in your Google account. Stored in the site’s database.')),
      testNote,
      err,
      el('div', { class: 'actions' }, testBtn, el('span', { style: { flex: 1 } }), el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, t('Cancel')), el('button', { class: 'btn primary', type: 'submit' }, t('Save')))
    );
    dlg.append(el('div', { class: 'dlg-body' }, form));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    title.focus();
  }
  async function logout() {
    if (S.dirty && !(await confirmDlg(t('Unsaved changes'), t('Log out anyway?'), t('Log out')))) return;
    await api('logout', { method: 'POST' });
    S.dirty = false;
    S.editing = null;
    await reload();
    render();
  }

  // ---------------------------------------------------------------- login
  function authCard(...kids) {
    app.replaceChildren(el('div', { class: 'login-wrap' }, ...kids));
  }

  function renderForgot(prefill = '') {
    document.title = t('Forgot password') + ' - ' + S.site.title;
    const err = el('div', { class: 'err', role: 'alert' });
    const email = el('input', { type: 'email', id: 'email', autocomplete: 'username', required: true, value: prefill });
    const btn = el('button', { class: 'btn primary', type: 'submit' }, t('Send link'));
    const form = el(
      'form',
      {
        class: 'login',
        onsubmit: async (e) => {
          e.preventDefault();
          btn.disabled = true;
          err.textContent = '';
          try {
            await api('password/forgot', { method: 'POST', body: { email: email.value } });
            authCard(
              el(
                'div',
                { class: 'login' },
                el('h1', {}, t('Check your email')),
                el('p', {}, t('If {email} is an admin, we have sent a link to choose a new password. The link is valid for one hour.', { email: email.value })),
                el('a', { class: 'back', href: '/admin' }, t('← Back to login'))
              )
            );
          } catch (ex) {
            err.textContent = ex.message;
            btn.disabled = false;
          }
        },
      },
      el('h1', {}, t('Forgot your password?')),
      el('p', {}, t('Enter your email address and we will send a link where you choose a new password.')),
      el('label', { for: 'email' }, t('Email')),
      email,
      err,
      btn,
      el('a', { class: 'back', href: '/admin' }, t('← Back to login'))
    );
    authCard(form);
    email.focus();
  }

  async function renderReset() {
    const token = new URLSearchParams(location.search).get('token');
    document.title = t('Choose password') + ' - ' + S.site.title;
    let info;
    try {
      info = await api('password/check?token=' + encodeURIComponent(token || ''));
    } catch (ex) {
      authCard(
        el(
          'div',
          { class: 'login' },
          el('h1', {}, t('The link does not work')),
          el('p', {}, ex.message),
          el('button', { class: 'btn primary', type: 'button', onclick: () => renderForgot() }, t('Ask for a new link')),
          el('a', { class: 'back', href: '/' }, t('← To the site'))
        )
      );
      return;
    }
    const err = el('div', { class: 'err', role: 'alert' });
    const pass = el('input', { type: 'password', id: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
    const pass2 = el('input', { type: 'password', id: 'password2', autocomplete: 'new-password', required: true, minlength: 8 });
    const btn = el('button', { class: 'btn primary', type: 'submit' }, t('Save and log in'));
    const form = el(
      'form',
      {
        class: 'login',
        onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = '';
          if (pass.value !== pass2.value) return (err.textContent = t('The passwords do not match.'));
          btn.disabled = true;
          try {
            await api('password/set', { method: 'POST', body: { token, password: pass.value } });
            await reload();
            navigate('/', { replace: true });
            toast(info.purpose === 'invite' ? t('Welcome! You are logged in as admin.') : t('The password has been changed.'));
          } catch (ex) {
            err.textContent = ex.message;
            btn.disabled = false;
          }
        },
      },
      el('h1', {}, info.purpose === 'invite' ? t('Welcome!') : t('Choose a new password')),
      el('p', {}, `${info.email} · ${S.site.title}`),
      el('input', { type: 'email', autocomplete: 'username', value: info.email, style: { display: 'none' }, readonly: true }),
      el('label', { for: 'password' }, t('Password (at least 8 characters)')),
      pass,
      el('label', { for: 'password2' }, t('Repeat the password')),
      pass2,
      err,
      btn
    );
    authCard(form);
    pass.focus();
  }

  function renderLogin() {
    document.title = t('Log in') + ' - ' + S.site.title;
    const err = el('div', { class: 'err', role: 'alert' });
    const email = el('input', { type: 'email', id: 'email', autocomplete: 'username', required: true });
    const pass = el('input', { type: 'password', id: 'password', autocomplete: 'current-password', required: true });
    const btn = el('button', { class: 'btn primary', type: 'submit' }, t('Log in'));
    const form = el(
      'form',
      {
        class: 'login',
        onsubmit: async (e) => {
          e.preventDefault();
          btn.disabled = true;
          err.textContent = '';
          try {
            await api('login', { method: 'POST', body: { email: email.value, password: pass.value } });
            await reload();
            navigate('/', { replace: true });
          } catch (ex) {
            err.textContent = ex.message;
            btn.disabled = false;
          }
        },
      },
      el('h1', {}, t('Log in')),
      el('p', {}, S.site.title + ' · admin'),
      el('label', { for: 'email' }, t('Email')),
      email,
      el('label', { for: 'password' }, t('Password')),
      pass,
      err,
      btn,
      S.site.settings.email ? el('a', { class: 'back', href: '#', onclick: (e) => { e.preventDefault(); renderForgot(email.value); } }, t('Forgot your password?')) : el('p', { class: 'muted' }, t('Forgot your password? Ask another admin to set a new one under Admins.')),
      el('a', { class: 'back', href: '/' }, t('← To the site'))
    );
    authCard(form);
    email.focus();
  }

  // ---------------------------------------------------------------- admins & password
  function showInviteResult(note, r, email, isInvite) {
    note.replaceChildren();
    if (r.sent) {
      note.append(isInvite ? t('Invitation sent to {email}.', { email }) : t('A reset link has been sent to {email}.', { email }));
      return;
    }
    const link = el('input', { value: r.link, readonly: true, onclick: (ev) => ev.target.select() });
    note.append(
      el(
        'p',
        {},
        r.warning ? t('The email could not be sent ({w}).', { w: r.warning }) + ' ' : t('Sending email is not set up yet.') + ' ',
        t('Send this link to {email} yourself:', { email })
      ),
      link
    );
  }

  async function manageAdmins() {
    let data;
    try {
      data = await api('admins');
    } catch (ex) {
      return toast(ex.message, true);
    }
    const dlg = el('dialog', { class: 'dlg dlg-wide' });
    const list = el('div', { class: 'admin-list' });
    const note = el('div', { class: 'admin-note' });
    // A readable random password the admin can copy and pass on.
    const makePassword = () => {
      const words = 'abcdefghijkmnpqrstuvwxyz23456789';
      const b = crypto.getRandomValues(new Uint8Array(12));
      return [...b].map((x) => words[x % words.length]).join('').replace(/(.{4})(?=.)/g, '$1-');
    };
    const setPassword = async (a) => {
      const pw = await dialog({ title: t('New password for {email}', { email: a.email }), text: t('At least 8 characters. Send it to the person yourself; they can change it under My account.'), input: { value: makePassword() }, confirm: t('Save') });
      if (!pw) return;
      try {
        await api('admins/' + encodeURIComponent(a.email) + '/password', { method: 'POST', body: { password: pw } });
        toast(t('Password saved'));
      } catch (ex) {
        toast(ex.message, true);
      }
    };
    const draw = () => {
      list.replaceChildren(
        ...data.admins.map((a) =>
          el(
            'div',
            { class: 'admin-row' },
            el('div', {}, el('div', { class: 'admin-email' }, a.name || a.email, a.email === data.me ? el('small', {}, ' (' + t('you') + ')') : null), a.name ? el('small', {}, a.email) : null),
            el(
              'div',
              { class: 'admin-actions' },
              a.email === data.me ? null : el('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); setPassword(a).then(manageAdmins); } }, t('Set password…')),
              a.email === data.me
                ? null
                : el(
                    'button',
                    {
                      class: 'btn danger',
                      type: 'button',
                      onclick: async () => {
                        dlg.close();
                        const ok = await confirmDlg(t('Remove {email}?', { email: a.email }), t('The person can no longer log in as admin.'), t('Delete'), true);
                        if (ok) {
                          try {
                            await api('admins/' + encodeURIComponent(a.email), { method: 'DELETE' });
                            toast(t('Admin removed'));
                          } catch (ex) {
                            toast(ex.message, true);
                          }
                        }
                        manageAdmins();
                      },
                    },
                    t('Delete')
                  )
            )
          )
        )
      );
    };
    draw();
    const nameIn = el('input', { type: 'text', placeholder: t('Name'), 'aria-label': t('Name'), required: true, maxlength: 60 });
    const emailIn = el('input', { type: 'email', placeholder: 'name@example.org', 'aria-label': t('Email of new admin'), required: true });
    const pwIn = el('input', { type: 'text', value: makePassword(), 'aria-label': t('Password'), required: true, minlength: 8, autocomplete: 'off' });
    const addBtn = el('button', { class: 'btn primary', type: 'submit' }, t('Add admin'));
    const form = el(
      'form',
      {
        class: 'admin-add-grid',
        onsubmit: async (e) => {
          e.preventDefault();
          addBtn.disabled = true;
          note.replaceChildren();
          try {
            const email = emailIn.value.trim();
            const password = pwIn.value;
            await api('admins', { method: 'POST', body: { name: nameIn.value, email, password } });
            data = await api('admins');
            draw();
            note.append(
              el('p', {}, t('{name} can log in now at {url} with this email and password. Send them the password yourself:', { name: nameIn.value.trim(), url: location.origin + '/admin' })),
              el('div', { class: 'copy-row' }, el('code', {}, password), el('button', { class: 'btn', type: 'button', onclick: () => navigator.clipboard?.writeText(password).then(() => toast(t('Copied'))) }, t('Copy')))
            );
            nameIn.value = '';
            emailIn.value = '';
            pwIn.value = makePassword();
          } catch (ex) {
            note.append(el('span', { class: 'err' }, ex.message));
          }
          addBtn.disabled = false;
        },
      },
      el('label', {}, el('span', {}, t('Name')), nameIn),
      el('label', {}, el('span', {}, t('Email')), emailIn),
      el('label', {}, el('span', {}, t('Password')), el('div', { class: 'copy-row' }, pwIn, el('button', { class: 'btn', type: 'button', title: t('Make a new random password'), onclick: () => (pwIn.value = makePassword()) }, t('New')))),
      el('div', { class: 'actions' }, addBtn)
    );
    dlg.append(
      el(
        'div',
        { class: 'dlg-body' },
        el('h3', {}, t('Admins')),
        list,
        el('h4', {}, t('Add an admin')),
        el('p', { class: 'settings-intro' }, t('The new admin can log in straight away. Their name is shown as "Last edited by" on what they change.')),
        form,
        note,
        el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, t('Close')))
      )
    );
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    nameIn.focus();
  }

  // My account: personal settings for the admin who is logged in.
  async function myAccount() {
    let a;
    try {
      a = await api('account');
    } catch (ex) {
      return toast(ex.message, true);
    }
    const dlg = el('dialog', { class: 'dlg dlg-wide' });
    const box = el('input', { type: 'checkbox' });
    box.checked = a.notify;
    const nameIn = el('input', { id: 'acct-name', type: 'text', value: a.name || '', placeholder: a.email.split('@')[0], maxlength: 60 });
    nameIn.addEventListener('change', async () => {
      try {
        await api('account', { method: 'PATCH', body: { name: nameIn.value } });
        toast(t('Saved'));
      } catch (ex) {
        toast(ex.message, true);
      }
    });
    const note = el('small', {});
    const setNote = () =>
      note.replaceChildren(
        a.email_configured
          ? t('You get an email when someone adds, edits or deletes a row in any table (not for your own changes). Changes close together come in one email, at most 40 a day.')
          : t('Email is not set up for this site yet, so nothing can be sent. Fill in Settings → Email first.')
      );
    setNote();
    box.addEventListener('change', async () => {
      try {
        await api('account', { method: 'PATCH', body: { notify: box.checked } });
        toast(box.checked ? t('You will get an email about changes') : t('Change emails turned off'));
      } catch (ex) {
        box.checked = !box.checked;
        toast(ex.message, true);
      }
    });
    dlg.append(
      el(
        'div',
        { class: 'dlg-body' },
        el('h3', {}, t('My account')),
        el('p', { class: 'settings-intro' }, a.email),
        el('div', { class: 'field' }, el('label', { for: 'acct-name' }, t('Your name')), nameIn, el('small', {}, t('Shown as "Last edited by" on pages and table rows you change.'))),
        el('label', { class: 'check-row' }, box, el('span', {}, t('Email me about changes'), note)),
        el(
          'div',
          { class: 'actions' },
          el('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); changePassword(); } }, t('Change password')),
          el('span', { style: { flex: 1 } }),
          el('button', { class: 'btn primary', type: 'button', onclick: () => dlg.close() }, t('Close'))
        )
      )
    );
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  async function changePassword() {
    const dlg = el('dialog', { class: 'dlg' });
    const cur = el('input', { type: 'password', autocomplete: 'current-password', placeholder: t('Current password'), required: true });
    const p1 = el('input', { type: 'password', autocomplete: 'new-password', placeholder: t('New password (at least 8 characters)'), required: true, minlength: 8 });
    const p2 = el('input', { type: 'password', autocomplete: 'new-password', placeholder: t('Repeat new password'), required: true, minlength: 8 });
    const err = el('div', { class: 'err' });
    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = '';
          if (p1.value !== p2.value) return (err.textContent = t('The passwords do not match.'));
          try {
            await api('password/change', { method: 'POST', body: { current: cur.value, password: p1.value } });
            dlg.close();
            toast(t('Password changed'));
          } catch (ex) {
            err.textContent = ex.message;
          }
        },
      },
      el('h3', {}, t('Change password')),
      el('input', { type: 'email', autocomplete: 'username', value: S.site.me || '', style: { display: 'none' }, readonly: true }),
      cur,
      p1,
      p2,
      err,
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, t('Cancel')), el('button', { class: 'btn primary', type: 'submit' }, t('Save')))
    );
    dlg.append(form);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    cur.focus();
  }

  // ---------------------------------------------------------------- editor
  function startEdit(p) {
    S.editing = p.id;
    render();
    window.scrollTo(0, 0);
  }

  let editorScript = null;
  function loadEditor() {
    if (window.PGSEditor) return Promise.resolve();
    if (!editorScript)
      editorScript = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = '/editor.js' + ((document.querySelector('script[src*="/app.js?v="]')?.src.match(/\?v=.*/) || [''])[0]);
        s.onload = resolve;
        s.onerror = () => reject(new Error(t('Could not load the editor')));
        document.head.append(s);
      });
    return editorScript;
  }

  function renderEditor(inner, page) {
    const titleInput = el('input', { class: 'title-input page-title', value: page.title, 'aria-label': t('Page name') });
    const state = el('span', { class: 'save-state' }, t('Saved'));
    const fileInput = el('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true, style: { display: 'none' } });
    const host = el('div', { class: 'cm-host markdown' });
    let ed = null;

    let saveTimer = null;
    let saving = Promise.resolve();
    const setState = (t) => (state.textContent = t);
    const save = () => {
      clearTimeout(saveTimer);
      if (!S.dirty || !ed) return saving;
      const content = ed.getValue();
      setState(t('Saving…'));
      saving = saving
        .then(() => api('pages/' + page.id, { method: 'PATCH', body: { content } }))
        .then(() => {
          page.content = content;
          if (ed.getValue() === content) {
            S.dirty = false;
            setState(t('Saved'));
          }
        })
        .catch((err) => {
          setState(t('Could not save'));
          toast(err.message, true);
        });
      return saving;
    };

    const done = async () => {
      await save();
      if (S.dirty) return;
      S.editing = null;
      await reload().catch(() => {});
      render();
    };

    const renameFromInput = async () => {
      const t = titleInput.value.trim();
      if (!t) return (titleInput.value = page.title);
      if (t === page.title) return;
      try {
        await save();
        const r = await api('pages/' + page.id, { method: 'PATCH', body: { title: t } });
        await reload();
        page.title = t;
        history.replaceState(null, '', page.is_home ? '/' : '/' + r.slug);
        const fresh = pages().find((p) => p.id === page.id);
        if (ed && fresh.content !== ed.getValue()) ed.setValue(fresh.content);
        page.content = fresh.content;
        S.dirty = false;
        setState(t('Saved'));
        document.querySelector('.left').replaceWith(renderLeft(fresh));
      } catch (err) {
        toast(err.message, true);
      }
    };
    titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        ed && ed.focus();
      }
    });
    titleInput.addEventListener('change', renameFromInput);

    async function uploadAndInsert(files, insert) {
      for (const f of files) {
        try {
          setState(t('Uploading…'));
          const name = await uploadFile(f);
          insert(`![[${name}]]\n`);
        } catch (err) {
          toast(err.message, true);
          setState(t('Unsaved'));
        }
      }
    }
    fileInput.addEventListener('change', () => {
      uploadAndInsert([...fileInput.files], (t) => ed.insert(t));
      fileInput.value = '';
    });

    const head = el(
      'div',
      { class: 'page-head editor-top' },
      titleInput,
      el(
        'div',
        { class: 'page-tools' },
        state,
        el('button', { class: 'btn', type: 'button', title: t('Add image or PDF'), 'aria-label': t('Add image or PDF'), onclick: () => fileInput.click() }, svg(ICON.image, 'width="15" height="15"')),
        el('button', { class: 'btn primary', type: 'button', onclick: done }, t('Done'))
      )
    );
    inner.append(head, host, fileInput, el('div', { class: 'hint', html: t('Type <code>[[</code> to link to a page or an entry. Drag in or paste images. Saves automatically.') }));

    loadEditor()
      .then(() => {
        ed = PGSEditor.create(host, {
          doc: page.content,
          placeholder: t('Start writing…'),
          fileUrl: (name) => fileUrl(name),
          hasFile: (name) => hasFile(name),
          pageExists: (name) => !!byName(name) || !!entryByName(name),
          completions: (embed) => {
            const pg = pages().filter((p) => p.id !== page.id).map((p) => ({ value: p.title, hint: sections().find((s) => s.id === p.section_id)?.name || '' }));
            const fl = S.site.files.map((f) => ({ value: f, hint: t('file') }));
            const en = [...idx().byTitle.values()].map((e) => ({ value: e.title, hint: e.sec.name }));
            const tb = tables().map((s) => ({ value: s.name, hint: t('table') }));
            return embed ? [...fl, ...pg] : [...pg, ...tb, ...en, ...fl];
          },
          onChange: () => {
            S.dirty = true;
            setState(t('Unsaved'));
            clearTimeout(saveTimer);
            saveTimer = setTimeout(save, 1200);
          },
          onSave: save,
          onFiles: (files, insert) => uploadAndInsert(files, insert),
        });
        ed.focus();
      })
      .catch((err) => toast(err.message, true));
  }

  async function uploadFile(file) {
    let f = file;
    let name = file.name || 'fil';
    if (/^image\.(png|jpe?g|gif|webp)$/i.test(name) || !file.name) {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      name = `Pasted image ${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
    }
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size > 2.5e6) {
      const shrunk = await shrinkImage(file);
      if (shrunk) {
        f = shrunk;
        name = name.replace(/\.[^.]+$/, '') + '.webp';
      }
    }
    if (f.size > 25e6) throw new Error(t('The file is too large (max 25 MB)'));
    const form = new FormData();
    form.append('file', f, name);
    form.append('name', name);
    const r = await api('files', { method: 'POST', form });
    if (!S.site.files.includes(r.name)) S.site.files.push(r.name);
    return r.name;
  }
  function shrinkImage(file) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const max = 2400;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        c.toBlob((b) => resolve(b && b.size < file.size ? b : null), 'image/webp', 0.88);
      };
      img.onerror = () => resolve(null);
      img.src = URL.createObjectURL(file);
    });
  }

  // ================================================================ built-in tables
  // A table section holds rows that visitors can add (and, if allowed, edit) through a form.
  // Columns, who may add or edit, and approval are set per table by admins (⋯ → Table settings).

  function safeUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (/^www\./i.test(u)) u = 'https://' + u;
    if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(u)) u = 'mailto:' + u;
    try {
      const p = new URL(u);
      return ['http:', 'https:', 'mailto:'].includes(p.protocol) ? p.href : '';
    } catch {
      return '';
    }
  }
  const linkLabel = (href) => {
    try {
      const p = new URL(href);
      return p.protocol === 'mailto:' ? p.pathname : (p.hostname + p.pathname).replace(/^www\./, '').replace(/\/$/, '');
    } catch {
      return href;
    }
  };
  const cols = (sec) => sec.config.columns || [];
  const colOf = (sec, key) => cols(sec).find((c) => c.key === key);
  const visibleCols = (sec) => cols(sec).filter((c) => !c.hidden || S.site.admin);
  const tableState = {}; // section id -> { query, group }
  const sheetState = {}; // section id -> { query, sort, desc }

  // One cell value as DOM: links, tags as pills, links to other rows.
  const imageSrc = (v) => (/^https:\/\//i.test(v) ? v : v && hasFile(v) ? fileUrl(v) : null);
  function valueNode(e, col, { pills = false, max = 0 } = {}) {
    const v = e.row.data[col.key] || '';
    if (!v) return null;
    if (col.type === 'url')
      return el('span', {}, v.split(/[\s,]+/).filter(Boolean).map(safeUrl).filter(Boolean).map((u, i) => [i ? ', ' : '', el('a', { href: u, target: '_blank', rel: 'noopener', class: 'external' }, linkLabel(u))]));
    if (col.type === 'email') {
      const u = safeUrl(v);
      return u ? el('a', { href: u }, v) : el('span', {}, v);
    }
    if (col.type === 'tags' || col.type === 'link') {
      let vals = splitList(v);
      const more = max && vals.length > max ? vals.length - max : 0;
      if (max) vals = vals.slice(0, max);
      const items = vals.map((val) => {
        let href = null;
        if (col.type === 'tags') href = '/tags/' + slugText(col.label) + '/' + slugText(val);
        else {
          const target = (idx().bySec.get(col.link_to) || []).find((x) => !x.pending && norm(x.title) === norm(val));
          if (target) href = target.url;
        }
        if (pills) return href ? el('a', { class: 'pill', href }, val) : el('span', { class: 'pill' }, val);
        return href ? el('a', { href }, val) : el('span', {}, val);
      });
      if (pills) return el('span', { class: 'pills' }, items, more ? el('span', { class: 'pill pill-more' }, '+' + more) : null);
      return el('span', {}, items.map((n, i) => [i ? ', ' : '', n]));
    }
    if (col.type === 'long') {
      // Admins' calendar events can only be written by admins, so they get the full page Markdown (embeds and all).
      const trusted = e.sec.config.calendar && e.row.data.source !== 'network';
      return el('div', { class: 'long-text markdown', html: trusted ? renderMarkdown(v).html : richHtml(v) });
    }
    if (col.type === 'date') return el('span', {}, formatWhen(v));
    if (col.type === 'image') {
      const src = imageSrc(v);
      return src ? el('img', { class: 'cell-img', src, alt: '', loading: 'lazy' }) : null;
    }
    if (col.auto && col.key === 'source') return el('span', {}, sourceLabel(e.sec, v));
    return el('span', {}, v);
  }

  function groupEntries(sec, list, key) {
    const byTitle = (a, b) => a.title.localeCompare(b.title, S.site.lang);
    if (!key) return [['', list.slice().sort(byTitle)]];
    const groups = new Map();
    const other = t('Other');
    for (const e of list) {
      const keys = splitList(e.row.data[key]);
      for (const k of keys.length ? keys : [other]) {
        const found = [...groups.keys()].find((g) => norm(g) === norm(k)) || k;
        if (!groups.has(found)) groups.set(found, []);
        groups.get(found).push(e);
      }
    }
    return [...groups.entries()]
      .sort((a, b) => (a[0] === other) - (b[0] === other) || a[0].localeCompare(b[0], S.site.lang))
      .map(([k, es]) => [k, es.sort(byTitle)]);
  }

  // ---------- rich text in "Long text (rich)" columns
  // Stored as a small, safe subset of Markdown: **bold**, *italic*, [links](https://...), lists and paragraphs.
  // Anyone can write in tables, so this never lets raw HTML through.
  // [[Internal links]] work as on pages (to pages, table rows and files); the editor keeps them as typed.
  function richHtml(md, { editing = false } = {}) {
    const e = (x) => esc(x);
    const inline = (txt) => txt.split(/(\[\[[^\]\n]+\]\])/).map((part, i) => (i % 2 ? (editing ? e(part) : renderWikilink(part.slice(2, -2), false)) : plain(part))).join('');
    const plain = (txt) => {
      let h = e(txt);
      h = h.replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g, (m, label, url) => `<a href="${url}" target="_blank" rel="noopener nofollow" class="external">${label}</a>`);
      h = h.replace(/(^|[\s(])((?:https?:\/\/)[^\s<)]+)/g, (m, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener nofollow" class="external">${url.replace(/^https?:\/\/(www\.)?/, '')}</a>`);
      h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      h = h.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>');
      h = h.replace(/(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
      return h;
    };
    return String(md || '')
      .replace(/\r\n?/g, '\n')
      .split(/\n{2,}/)
      .map((block) => {
        const lines = block.split('\n').filter((l) => l.trim());
        if (!lines.length) return '';
        if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) return '<ul>' + lines.map((l) => '<li>' + inline(l.replace(/^\s*[-*•]\s+/, '')) + '</li>').join('') + '</ul>';
        if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) return '<ol>' + lines.map((l) => '<li>' + inline(l.replace(/^\s*\d+[.)]\s+/, '')) + '</li>').join('') + '</ol>';
        return '<p>' + lines.map(inline).join('<br>') + '</p>';
      })
      .join('');
  }
  // The editor's HTML back to that Markdown subset.
  function htmlToMd(root) {
    const walk = (n) => {
      if (n.nodeType === 3) return n.nodeValue.replace(/ /g, ' ');
      if (n.nodeType !== 1) return '';
      const tag = n.tagName.toLowerCase();
      const kids = () => [...n.childNodes].map(walk).join('');
      if (tag === 'br') return '\n';
      if (tag === 'b' || tag === 'strong') { const k = kids(); return k.trim() ? `**${k.trim()}**` : k; }
      if (tag === 'i' || tag === 'em') { const k = kids(); return k.trim() ? `*${k.trim()}*` : k; }
      if (tag === 'a') { const href = n.getAttribute('href') || ''; const k = kids(); return /^(https?:|mailto:)/i.test(href) ? `[${k || href}](${href})` : k; }
      if (tag === 'ul' || tag === 'ol') return '\n\n' + [...n.children].map((li, i) => (tag === 'ol' ? `${i + 1}. ` : '- ') + walk(li).replace(/\n+/g, ' ').trim()).join('\n') + '\n\n';
      if (tag === 'p' || tag === 'div' || /^h\d$/.test(tag)) return '\n\n' + kids() + '\n\n';
      return kids();
    };
    return walk(root).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // A small editor that opens under a long-text cell: bold, italic, link and lists, like a word processor.
  function richEditor(textarea) {
    let pop = null;
    let quiet = false;
    const close = () => {
      if (!pop) return;
      pop.remove();
      pop = null;
      document.removeEventListener('mousedown', outside, true);
      quiet = true;
      textarea.focus();
      quiet = false;
      textarea.blur(); // leaving the cell saves the row
    };
    const outside = (ev) => { if (pop && !pop.contains(ev.target) && ev.target !== textarea) close(); };
    const open = () => {
      if (pop || quiet || textarea.readOnly) return;
      const area = el('div', { class: 'rich-area markdown', contenteditable: 'true', html: richHtml(textarea.value, { editing: true }), role: 'textbox', 'aria-multiline': 'true', 'aria-label': textarea.getAttribute('aria-label') });
      const sync = () => { textarea.value = htmlToMd(area); };
      const cmd = (name, arg) => (ev) => { ev.preventDefault(); area.focus(); document.execCommand(name, false, arg); sync(); };
      const linkBtn = async (ev) => {
        ev.preventDefault();
        const sel = window.getSelection();
        const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
        document.removeEventListener('mousedown', outside, true);
        const url = await dialog({ title: t('Add a link'), input: { placeholder: 'https://' }, confirm: t('Add') });
        document.addEventListener('mousedown', outside, true);
        if (!url) return area.focus();
        const href = /^(https?:|mailto:)/i.test(url) ? url : 'https://' + url;
        area.focus();
        if (range) { sel.removeAllRanges(); sel.addRange(range); }
        if (range && !range.collapsed) document.execCommand('createLink', false, href);
        else document.execCommand('insertHTML', false, `<a href="${esc(href)}">${esc(url)}</a>`);
        sync();
      };
      const b = (label, title, fn, cls = '') => el('button', { type: 'button', class: 'rich-btn ' + cls, title, 'aria-label': title, onmousedown: fn }, label);
      pop = el(
        'div',
        { class: 'rich-pop' },
        el('div', { class: 'rich-bar' },
          b('B', t('Bold'), cmd('bold'), 'b'),
          b('I', t('Italic'), cmd('italic'), 'i'),
          b(t('Link'), t('Add a link'), linkBtn),
          b('• ' + t('List'), t('Bulleted list'), cmd('insertUnorderedList')),
          b('1. ' + t('List'), t('Numbered list'), cmd('insertOrderedList')),
          el('span', { style: { flex: 1 } }),
          el('button', { type: 'button', class: 'btn primary tiny', onmousedown: (ev) => { ev.preventDefault(); sync(); close(); } }, t('Done'))
        ),
        area
      );
      area.addEventListener('input', sync);
      area.addEventListener('paste', (ev) => { ev.preventDefault(); document.execCommand('insertText', false, ev.clipboardData.getData('text/plain')); });
      area.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); sync(); close(); }
        if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') linkBtn(ev);
      });
      const r = textarea.getBoundingClientRect();
      const w = Math.min(Math.max(r.width, 440), innerWidth - 16);
      Object.assign(pop.style, { left: Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px', top: Math.min(r.top, innerHeight - 320) + 'px', width: w + 'px' });
      document.body.append(pop);
      document.addEventListener('mousedown', outside, true);
      area.focus();
      const sel = window.getSelection();
      sel.selectAllChildren(area);
      sel.collapseToEnd();
    };
    textarea.addEventListener('focus', open);
  }

  // ---------- shared option lists (/lists, admins only)
  // Like the old "Lists" sheet: one column of options per tag column name (Topics, Country, ...).
  // Everyone picks from these when filling in a table, and can type a new value, which then joins the list.
  function renderLists(inner) {
    inner.append(
      el('h1', { class: 'page-title' }, t('Shared lists')),
      el('p', { class: 'lead' }, t('The options people can pick from in tag columns. A column with the same name in several tables shares one list. New values typed into a table are added here automatically. Renaming a value here changes it in every row that uses it.'))
    );
    const lists = sharedLists();
    const status = el('p', { class: 'sheet-status', 'aria-live': 'polite' });
    inner.append(status);
    const say = (m, err) => { status.textContent = m; status.classList.toggle('err', !!err); };
    const savedAll = () => Object.fromEntries(Object.entries(sharedLists()).map(([h, l]) => [h, l.saved]));
    const uses = (hub, v) => [...idx().tags.values()].find((x) => x.hub === hub && norm(x.value) === norm(v))?.entries.size || 0;
    const run = async (fn) => {
      say(t('Saving…'));
      try { await fn(); await reload(); render(); } catch (ex) { say(ex.message, true); }
    };
    const grid = el('div', { class: 'lists-grid' });
    inner.append(grid);
    if (!Object.keys(lists).length) grid.append(el('p', {}, t('There are no tag columns yet. Give a table column the type "Tags" and its list shows here.')));
    for (const [hub, l] of Object.entries(lists)) {
      const tbody = el('tbody');
      for (const v of l.values) {
        const n = uses(hub, v);
        const input = el('input', { class: 'cell', value: v, 'aria-label': l.label });
        input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
        input.addEventListener('change', () => {
          const to = input.value.trim();
          if (!to || to === v) return (input.value = v);
          run(async () => {
            if (n) await api('lists/rename', { method: 'POST', body: { hub, from: v, to } });
            const all = savedAll();
            const cur = all[hub] || [];
            all[hub] = cur.some((x) => norm(x) === norm(v)) ? cur.map((x) => (norm(x) === norm(v) ? to : x)) : [...cur, to];
            await api('lists', { method: 'PATCH', body: { lists: all } });
          });
        });
        const del = n
          ? el('span', { class: 'muted small', title: t('Used in {n} rows. Rename it, or remove it from those rows, to take it off the list.', { n }) }, String(n))
          : iconBtn('close', t('Remove from the list'), () =>
              run(async () => {
                const all = savedAll();
                all[hub] = (all[hub] || []).filter((x) => norm(x) !== norm(v));
                await api('lists', { method: 'PATCH', body: { lists: all } });
              })
            );
        tbody.append(el('tr', {}, el('td', {}, input), el('td', { class: 'row-tail' }, del)));
      }
      const add = el('input', { class: 'cell', placeholder: t('Add an option…'), 'aria-label': t('Add an option…') });
      const addIt = () => {
        const v = add.value.trim();
        if (!v || l.values.some((x) => norm(x) === norm(v))) return (add.value = '');
        run(async () => {
          const all = savedAll();
          all[hub] = [...(all[hub] || []), v];
          await api('lists', { method: 'PATCH', body: { lists: all } });
          setTimeout(() => document.querySelector(`#list-${hub} tr.row-new .cell`)?.focus(), 50);
        });
      };
      add.addEventListener('keydown', (e) => e.key === 'Enter' && addIt());
      add.addEventListener('change', addIt);
      tbody.append(el('tr', { class: 'row-new' }, el('td', {}, add), el('td', { class: 'row-tail' })));
      grid.append(
        el('div', { class: 'list-col', id: 'list-' + hub },
          el('div', { class: 'sheet-wrap' }, el('table', { class: 'sheet' },
            el('thead', {}, el('tr', {}, el('th', {}, l.label), el('th', { class: 'muted small', title: t('Rows using it') }, '#'))),
            tbody)))
      );
    }
    if (location.hash) requestAnimationFrame(() => document.getElementById('list-' + location.hash.slice(1))?.scrollIntoView({ block: 'start' }));
  }

  // ---------- the full map page (/map) and the site search in the menu
  function renderMap(inner) {
    inner.append(
      el('h1', { class: 'page-title' }, t('Full map')),
      el('p', { class: 'lead' }, t('Everything in the network and how it connects. Drag to move, scroll or pinch to zoom, click to open.'))
    );
    const lenses = mapLenses();
    let lens = lenses.length > 1 ? lenses[0] : null;
    const card = el('div', { class: 'graph-card map-card' });
    const canvas = el('canvas', { 'aria-label': t('Full map'), role: 'img' });
    let graph;
    const centre = home() ? 'p' + home().id : null;
    if (lenses.length > 1)
      inner.append(
        el(
          'div',
          { class: 'segmented map-switch', role: 'group' },
          lenses.map((l) =>
            el('button', { type: 'button', 'aria-pressed': String(l === lens), onclick: (e) => {
              lens = l;
              e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
              const d = graphData(centre, 'global', lens);
              graph.radial = lens === lenses[0];
              graph.setData(d.nodes, d.links, d.current);
            } }, l.label)
          )
        )
      );
    card.append(canvas);
    inner.append(card);
    requestAnimationFrame(() => {
      const d = graphData(centre, 'global', lens);
      graph = new PGSGraph(canvas, { ...d, labelZoom: 0.4, radial: !lens || lens === lenses[0], spacious: true, onClick: openNode });
    });
  }

  function siteSearch() {
    const wrap = el('div', { class: 'site-search' });
    const input = el('input', { type: 'search', class: 'site-search-input', placeholder: t('Search…'), 'aria-label': t('Search the site') });
    const list = el('ul', { class: 'search-results', hidden: true });
    let hits = [];
    const run = () => {
      const q = norm(input.value);
      if (!q) {
        list.hidden = true;
        return;
      }
      const words = q.split(' ');
      const match = (txt) => words.every((w) => norm(txt).includes(w));
      hits = [
        ...pages().filter((p) => match(p.title + ' ' + p.content)).map((p) => ({ title: p.title, sub: '', url: pageUrl(p) })),
        ...[...idx().entries.values()].filter((e) => !e.pending && match(visibleCols(e.sec).map((c) => e.row.data[c.key] || '').join(' '))).map((e) => ({ title: e.title, sub: e.sec.name, url: e.url })),
        ...[...idx().tags.values()].filter((x) => match(x.value)).map((x) => ({ title: x.value, sub: x.hubLabel, url: x.url })),
      ].slice(0, 10);
      list.replaceChildren(
        ...(hits.length
          ? hits.map((h) => el('li', {}, el('a', { href: h.url, onclick: () => (input.value = '') }, h.title), h.sub ? el('span', { class: 'muted' }, ' · ' + h.sub) : null))
          : [el('li', { class: 'muted' }, t('Nothing found'))])
      );
      list.hidden = false;
    };
    input.addEventListener('input', run);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && hits[0]) {
        input.value = '';
        list.hidden = true;
        navigate(hits[0].url);
      }
      if (e.key === 'Escape') {
        input.value = '';
        list.hidden = true;
      }
    });
    input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 200));
    wrap.append(input, list);
    return wrap;
  }

  // ---------- tables: a styled view (default) and an editable sheet (?sheet)
  // Both share one list of columns: adding, renaming or moving a column in the sheet changes the view too.
  // Hiding a column only affects the view, and is remembered separately for each group button.
  const isSheet = () => new URLSearchParams(location.search).has('sheet');
  const caret = '<path d="m6 9 6 6 6-6"/>';
  ICON.grid = '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 10h17M3.5 15h17M9.5 4.5v15"/>';

  async function saveConfig(sec, change) {
    const cfg = JSON.parse(JSON.stringify(sec.config));
    change(cfg);
    await api('sections/' + sec.id, { method: 'PATCH', body: { config: cfg } });
    await reload();
    render();
  }
  const groupsOf = (cfg) => {
    const g = [...(cfg.groups || [])];
    return g.length ? g : [''];
  };
  // Columns hidden in the view for one group button. Until an admin hides something there, a grouping
  // uses the alphabetical view's choice, and that one starts from the columns not marked "list".
  // Columns left out of the table: the ones an admin hid, and the column the rows are grouped by
  // (its value is already the group heading). Hidden columns still show on each row's page.
  function hiddenIn(sec, g) {
    const out = new Set(cols(sec).filter((c) => !c.list && c.key !== sec.config.title).map((c) => c.key));
    const gc = g && colOf(sec, g);
    if (gc && gc.key !== sec.config.title) out.add(gc.key);
    return out;
  }
  const asBadges = (c) => (c.display ? c.display === 'badges' : c.type === 'tags' || c.type === 'link');

  function tableHead(inner, sec, sheet) {
    const admin = S.site.admin;
    const cfg = sec.config;
    const head = el('div', { class: 'page-head' }, editable(el('h1', { class: 'page-title' }, sec.name), sec.name, (name) => renameSection(sec, name)));
    const tools = el('div', { class: 'page-tools' });
    if (cfg.sheet) {
      // Tables from the Google Sheet: people add and edit rows in the sheet's tab.
      if (sec.sheet_url) tools.append(el('a', { class: 'btn primary', href: sec.sheet_url, target: '_blank', rel: 'noopener', title: t('Opens the Google Sheet') }, svg(ICON.plus, 'width="15" height="15"'), addLabel(sec)));
    } else if (!cfg.calendar || cfg.public_add || admin)
      tools.append(
        sheet
          ? el('a', { class: 'btn', href: secUrl(sec) }, svg(ICON.list, 'width="15" height="15"'), t('Back to the list'))
          : el('a', { class: 'btn' + (cfg.public_add || cfg.public_edit || admin ? ' primary' : ''), href: secUrl(sec) + (cfg.calendar ? '/new' : '?sheet') }, svg(cfg.public_add || admin ? ICON.plus : ICON.grid, 'width="15" height="15"'), addLabel(sec))
      );
    if (admin && !sheet && cfg.calendar)
      tools.append(
        iconBtn('edit', t('Change the button text'), async () => {
          const v = await dialog({ title: t('Button text'), text: cfg.sheet ? t('The button opens the table’s tab in the Google Sheet, where people add and edit rows.') : '', input: { value: addLabel(sec) }, confirm: t('Save') });
          if (v != null) await saveConfig(sec, (x) => (x.add_label = v.trim()));
        }, 'pen')
      );
    if (admin) tools.append(el('button', { class: 'btn', type: 'button', title: t('Page options'), 'aria-label': t('Page options'), onclick: (e) => tableMenu(e.currentTarget, sec) }, svg(ICON.dots, 'width="16" height="16"')));
    head.append(tools);
    inner.append(head);
    if (cfg.intro && !sheet) inner.append(el('div', { class: 'markdown table-intro', html: renderMarkdown(cfg.intro).html }));
  }

  const addLabel = (sec) => (sec.config.add_label || '').replace(/[.…]+$/, '') || (sec.config.public_add || S.site.admin ? t('Add to {table}', { table: sec.name }) : t('Open as sheet'));

  function renderTable(inner, sec) {
    if (isSheet() && !sec.config.sheet) return renderSheet(inner, sec);
    if (sec.config.calendar) return renderCalendar(inner, sec);
    const cfg = sec.config;
    const admin = S.site.admin;
    const st = (tableState[sec.id] ||= { query: '', group: 0 });
    const all = idx().bySec.get(sec.id) || [];
    const groups = groupsOf(cfg);
    if (st.group >= groups.length) st.group = 0;
    const groupKey = groups[st.group] || '';
    const hidden = hiddenIn(sec, groupKey);
    let shownCols = visibleCols(sec).filter((c) => !hidden.has(c.key) && !c.auto);
    if (!shownCols.length && cols(sec).length) shownCols = [colOf(sec, cfg.title) || cols(sec)[0]];
    tableHead(inner, sec, false);
    if (sec.sheet_error)
      inner.append(el('p', { class: 'notice' }, admin ? [t('The Google Sheet tab could not be read: {error}', { error: sec.sheet_error }), ' ', el('a', { href: '#', onclick: (ev) => { ev.preventDefault(); linkTab(sec); } }, t('Link the tab again…'))] : t('This list could not be loaded right now. Please try again in a minute.')));

    const pending = all.filter((e) => e.pending);
    if (admin && pending.length) {
      const box = el('div', { class: 'pending-box' }, el('h3', {}, t('Waiting for approval ({n})', { n: pending.length })));
      for (const e of pending)
        box.append(
          el(
            'div',
            { class: 'pending-row' },
            el('a', { href: e.url }, e.title),
            el('span', { class: 'muted' }, shownCols.filter((c) => c.key !== cfg.title).map((c) => e.row.data[c.key]).filter(Boolean).join(' · ')),
            el('span', { style: { flex: 1 } }),
            el('button', { class: 'btn primary', type: 'button', onclick: () => approveRow(e) }, t('Approve')),
            el('button', { class: 'btn danger', type: 'button', onclick: () => deleteRow(e) }, t('Delete'))
          )
        );
      inner.append(box);
    }

    const live = all.filter((e) => !e.pending);
    const search = el('input', { class: 'table-search', type: 'search', placeholder: cfg.search_placeholder || t('Search…'), value: st.query, 'aria-label': t('Search') });
    inner.append(
      admin
        ? el('div', { class: 'search-wrap' }, search, iconBtn('edit', t('Change the search box text'), async () => {
            const v = await dialog({ title: t('Search box text'), input: { value: cfg.search_placeholder || t('Search…') }, confirm: t('Save') });
            if (v) await saveConfig(sec, (x) => (x.search_placeholder = v));
          }, 'pen'))
        : search
    );
    // Group buttons. Admins choose them with the pen next to the bar.
    const groupName = (g) => (g ? colOf(sec, g)?.label || g : t('Alphabetically'));
    const pen = admin ? iconBtn('edit', t('Choose how the table can be grouped'), () => editGroups(sec)) : null;
    if (groups.length > 1 || admin)
      inner.append(
        el(
          'div',
          { class: 'group-bar' },
          admin ? el('span', { class: 'group-label' }, t('Group')) : groups.length > 1 ? el('span', { class: 'group-label' }, t('Group')) : null,
          groups.length > 1
            ? el('div', { class: 'segmented', role: 'group' }, groups.map((g, i) => el('button', { type: 'button', 'aria-pressed': String(i === st.group), onclick: () => { st.group = i; render(); } }, groupName(g))))
            : el('span', { class: 'muted' }, groupKey ? t('By {name}', { name: groupName(groupKey) }) : t('Not grouped')),
          pen
        )
      );
    // Admins: how the table looks, for everyone (admins included).
    const mode = cfg.layout === 'list' ? 'list' : cfg.hide_headers ? 'nohead' : 'head';
    if (admin)
      inner.append(
        el(
          'div',
          { class: 'group-bar admin-bar' },
          el('span', { class: 'group-label' }, t('Visual options')),
          el(
            'div',
            { class: 'segmented', role: 'group' },
            [['head', t('Column headers')], ['nohead', t('No column headers')], ['list', t('Plain list')]].map(([m, label]) =>
              el('button', { type: 'button', 'aria-pressed': String(m === mode), onclick: () => m !== mode && saveConfig(sec, (x) => ((x.layout = m === 'list' ? 'list' : 'table'), (x.hide_headers = m === 'nohead'))) }, label)
            )
          )
        )
      );
    // Admins: columns hidden in this view, one click to show them again.
    // Admins: the columns. With headers, only the hidden ones are listed (to show again); without
    // headers, every column is listed too, with its menu, since there is no header to click.
    const hiddenCols = admin && mode !== 'list' ? visibleCols(sec).filter((c) => hidden.has(c.key) && c.key !== groupKey && !c.auto) : [];
    const listedCols = admin && mode === 'nohead' ? shownCols : [];
    if (hiddenCols.length || listedCols.length)
      inner.append(
        el(
          'div',
          { class: 'hidden-cols' },
          listedCols.length ? el('span', { class: 'muted' }, t('Columns:')) : null,
          listedCols.map((c) => el('button', { type: 'button', class: 'chip-btn solid', title: t('Column options'), onclick: (e) => viewColumnMenu(e.currentTarget, sec, c) }, c.label, svg(caret, 'width="11" height="11"'))),
          hiddenCols.length ? el('span', { class: 'muted' }, listedCols.length ? t('Hidden:') : t('Hidden columns:')) : null,
          hiddenCols.map((c) =>
            el('button', { type: 'button', class: 'chip-btn', title: t('Show "{name}" in the table', { name: c.label }), onclick: () => setHidden(sec, c.key, false) }, svg(ICON.plus, 'width="11" height="11"'), c.label)
          )
        )
      );
    const box = el('div', { class: 'groups' });
    inner.append(box);
    if (sec.last_edit) inner.append(lastEdited(sec.last_edit.name, sec.last_edit.at));

    const th = (c) => {
      const cell = el('th', { scope: 'col' }, el('span', {}, c.label));
      if (admin) cell.append(el('button', { type: 'button', class: 'col-caret', title: t('Column options'), 'aria-label': t('Column options'), onclick: (e) => viewColumnMenu(e.currentTarget, sec, c) }, svg(caret, 'width="13" height="13"')));
      return cell;
    };
    const draw = () => {
      const q = norm(st.query);
      const shown = live.filter((e) => !q || q.split(' ').every((w) => norm(visibleCols(sec).map((c) => e.row.data[c.key] || '').join(' ')).includes(w)));
      box.replaceChildren();
      if (!shown.length) return box.append(el('p', { class: 'muted' }, live.length ? t('Nothing matches that search.') : t('Nothing here yet.')));
      const grouped = groupEntries(sec, shown, groupKey);
      if (cfg.layout === 'list') {
        for (const [name, es] of grouped) {
          if (name) box.append(el('h2', { class: 'group-title' }, name));
          box.append(el('ul', { class: 'plain-list' }, es.map((e) => el('li', { 'data-href': e.url }, el('a', { class: 'row-link', href: e.url }, e.title)))));
        }
        return;
      }
      // One table with one header row; each group is a divider row in it, so the columns line up
      // across groups and the headers are not repeated.
      const span = shownCols.length;
      box.append(
        el(
          'div',
          { class: 'table-wrap' },
          el(
            'table',
            { class: 'data' + (grouped.some(([n]) => n) ? ' grouped' : '') + (cfg.hide_headers ? ' no-head' : '') },
            cfg.hide_headers ? null : el('thead', {}, el('tr', {}, shownCols.map(th))),
            grouped.map(([name, es]) =>
              el(
                'tbody',
                {},
                name ? el('tr', { class: 'group-row' }, el('th', { colspan: span, scope: 'rowgroup' }, name)) : null,
                es.map((e) =>
                  el(
                    'tr',
                    { 'data-href': e.url },
                    shownCols.map((c) => el('td', {}, c.key === cfg.title ? el('a', { class: 'row-link', href: e.url }, e.title) : valueNode(e, c, { pills: asBadges(c) })))
                  )
                )
              )
            )
          )
        )
      );
      // Narrow screens: compact cards instead of the table.
      const meta = shownCols.filter((c) => c.key !== cfg.title && !asBadges(c) && c.type !== 'long');
      const chip = shownCols.find((c) => c.key !== cfg.title && asBadges(c));
      const cards = el('div', { class: 'cards-block' });
      for (const [name, es] of grouped) {
        if (name) cards.append(el('h2', { class: 'group-title' }, name));
        cards.append(
          el(
            'ul',
            { class: 'cards' },
            es.map((e) =>
              el(
                'li',
                { class: 'card', 'data-href': e.url },
                el('a', { class: 'card-title', href: e.url }, e.title),
                el('span', { class: 'card-meta' }, meta.map((c) => e.row.data[c.key]).filter(Boolean).join(' · ')),
                chip ? valueNode(e, chip, { pills: true, max: 3 }) : null
              )
            )
          )
        );
      }
      box.append(cards);
    };
    search.addEventListener('input', () => {
      st.query = search.value;
      draw();
    });
    draw();
  }

  // ---------- calendar events: add and edit on a page, like an Obsidian note
  // Title as the heading, an optional image, the other fields as properties, then the description
  // in the same editor as pages ([[links]] with suggestions).
  function renderEventEditor(inner, sec, entry) {
    const cfg = sec.config;
    const admin = S.site.admin;
    if (entry && !admin && entry.row.data.source !== 'network') {
      inner.append(el('p', { class: 'notice' }, t('Only admins can change this event.')));
      return;
    }
    if (!entry && !admin && !cfg.public_add) {
      inner.append(el('p', { class: 'notice' }, t('Only admins can add events here.')));
      return;
    }
    const data = { ...(entry ? entry.row.data : {}) };
    const titleCol = colOf(sec, cfg.title) || cols(sec)[0];
    const longCol = cols(sec).find((c) => c.type === 'long');
    const imgCol = cols(sec).find((c) => c.type === 'image');
    const propCols = cols(sec).filter((c) => c !== titleCol && c !== longCol && c !== imgCol && !c.auto && (!c.hidden || admin));
    const dirty = () => (S.dirty = true);

    const title = el('input', { class: 'title-input page-title', value: data[titleCol.key] || '', placeholder: t('Event title'), 'aria-label': titleCol.label });
    title.addEventListener('input', dirty);

    // Optional image: admins upload or paste a link, visitors paste a link.
    const imgBox = el('div', { class: 'event-image-edit' });
    const fileIn = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const drawImg = () => {
      const src = imgCol && imageSrc(data[imgCol.key] || '');
      imgBox.replaceChildren(
        ...(src ? [el('img', { class: 'entry-img', src, alt: '' })] : []),
        el('div', { class: 'image-tools' },
          admin ? el('button', { class: 'btn', type: 'button', onclick: () => fileIn.click() }, svg(ICON.image, 'width="15" height="15"'), src ? t('Change image') : t('Add image')) : null,
          el('button', { class: 'btn', type: 'button', onclick: async () => {
            const v = await dialog({ title: t('Image link'), text: t('A link to an image on the web, starting with https://'), input: { value: /^https:/.test(data[imgCol.key] || '') ? data[imgCol.key] : '', placeholder: 'https://' }, confirm: t('Save') });
            if (v) { data[imgCol.key] = v.trim(); dirty(); drawImg(); }
          } }, admin ? t('Image link…') : src ? t('Change image link') : t('Add image link')),
          src ? el('button', { class: 'btn', type: 'button', onclick: () => { data[imgCol.key] = ''; dirty(); drawImg(); } }, t('Remove image')) : null)
      );
    };
    fileIn.addEventListener('change', async () => {
      if (!fileIn.files[0]) return;
      try {
        data[imgCol.key] = await uploadFile(fileIn.files[0]);
        dirty();
        drawImg();
      } catch (ex) {
        toast(ex.message, true);
      }
      fileIn.value = '';
    });
    if (imgCol) drawImg();

    // Properties, like Obsidian's: one row per field.
    const props = el('dl', { class: 'props props-edit' });
    const getters = {};
    for (const c of propCols) {
      let field;
      if (c.type === 'date') {
        const [d, tm] = String(data[c.key] || '').split(' ');
        const di = el('input', { type: 'date', value: d || '', 'aria-label': c.label });
        const ti = c.time ? el('input', { type: 'time', value: tm || '', 'aria-label': t('Time (optional)'), title: t('Time (optional)') }) : null;
        getters[c.key] = () => (di.value ? di.value + (ti && ti.value ? ' ' + ti.value : '') : '');
        field = el('span', { class: 'prop-date' }, di, ti);
      } else {
        const input = el('input', { type: c.type === 'url' ? 'url' : c.type === 'email' ? 'email' : 'text', value: data[c.key] || '', placeholder: c.type === 'url' ? 'https://' : c.hint || '', 'aria-label': c.label });
        if (c.type === 'tags' || c.type === 'link') attachPicker(input, c);
        getters[c.key] = () => input.value;
        field = input;
      }
      field.addEventListener('input', dirty);
      props.append(el('dt', {}, c.label + (c.required ? ' *' : '')), el('dd', {}, field));
    }

    const host = el('div', { class: 'cm-host markdown event-desc-edit' });
    let ed = null;
    const status = el('span', { class: 'save-state' });
    const save = async () => {
      const out = { [titleCol.key]: title.value.trim() };
      for (const [k, get] of Object.entries(getters)) out[k] = get();
      if (imgCol) out[imgCol.key] = data[imgCol.key] || '';
      if (longCol) out[longCol.key] = ed ? ed.getValue() : data[longCol.key] || '';
      if (!out[titleCol.key]) return toast(t('Give the event a title.'), true);
      const editor_name = await editorName();
      if (editor_name === undefined) return toast(t('Type your name to save.'), true);
      status.textContent = t('Saving…');
      try {
        const r = entry
          ? await api('rows/' + entry.row.id, { method: 'PATCH', body: { data: out, editor_name } })
          : await api('rows', { method: 'POST', body: { section_id: sec.id, data: out, editor_name, human: await humanToken() } });
        S.dirty = false;
        await reload();
        const fresh = idx().entries.get(r.id || (entry && entry.row.id));
        navigate(fresh ? fresh.url : secUrl(sec), { replace: true });
      } catch (ex) {
        status.textContent = '';
        toast(ex.message, true);
      }
    };
    const cancel = () => { S.dirty = false; navigate(entry ? entry.url : secUrl(sec), { replace: true }); };

    inner.append(
      el('p', { class: 'crumb' }, el('a', { href: secUrl(sec) }, sec.name)),
      el('div', { class: 'page-head editor-top' }, title,
        el('div', { class: 'page-tools' }, status,
          el('button', { class: 'btn', type: 'button', onclick: cancel }, t('Cancel')),
          el('button', { class: 'btn primary', type: 'button', onclick: save }, entry ? t('Save') : t('Add event')))),
      imgCol ? imgBox : null,
      fileIn,
      props,
      longCol ? host : null,
      el('p', { class: 'hint' }, admin ? t('Type [[ to link to a page, a person or a node. Drag in or paste images.') : [t('Type [[ to link to a page, a person or a node.'), ' ', t('What you write is public.')])
    );
    if (longCol)
      loadEditor()
        .then(() => {
          ed = PGSEditor.create(host, {
            doc: data[longCol.key] || '',
            placeholder: t('Describe the event…'),
            fileUrl: (name) => fileUrl(name),
            hasFile: (name) => hasFile(name),
            pageExists: (name) => !!byName(name) || !!entryByName(name),
            completions: (embed) => {
              const pg = pages().map((p) => ({ value: p.title, hint: sections().find((x) => x.id === p.section_id)?.name || '' }));
              const fl = S.site.files.map((f) => ({ value: f, hint: t('file') }));
              const en = [...idx().byTitle.values()].map((x) => ({ value: x.title, hint: x.sec.name }));
              const tb = tables().map((x) => ({ value: x.name, hint: t('table') }));
              return embed ? (admin ? [...fl, ...pg] : []) : [...pg, ...tb, ...en];
            },
            onChange: dirty,
            onSave: save,
            onFiles: admin
              ? async (files, insert) => {
                  for (const f of files) {
                    try {
                      insert(`![[${await uploadFile(f)}]]\n`);
                    } catch (ex) {
                      toast(ex.message, true);
                    }
                  }
                }
              : null,
          });
        })
        .catch((ex) => toast(ex.message, true));
    if (!entry) title.focus();
  }

  // ---------- calendars: a list of upcoming and past events
  function renderCalendar(inner, sec) {
    const cfg = sec.config;
    const admin = S.site.admin;
    tableHead(inner, sec, false);
    const dateCol = cols(sec).find((c) => c.type === 'date');
    const endCol = cols(sec).filter((c) => c.type === 'date')[1];
    const imgCol = cols(sec).find((c) => c.type === 'image');
    const longCol = cols(sec).find((c) => c.type === 'long');
    const urlCol = cols(sec).find((c) => c.type === 'url');
    const all = (idx().bySec.get(sec.id) || []).filter((e) => !e.pending || admin);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const when = (e) => parseWhen(dateCol && e.row.data[dateCol.key]);
    const until = (e) => parseWhen(endCol && e.row.data[endCol.key]) || when(e);
    const isPast = (e) => { const u = until(e); return u ? u.date < today : false; };
    const sortKey = (e) => (when(e) ? when(e).date.getTime() : Infinity);

    const card = (e) => {
      const w = when(e);
      const end = endCol && parseWhen(e.row.data[endCol.key]);
      const sameDay = end && w && end.date.toDateString() === w.date.toDateString();
      let range = '';
      if (w) {
        const day = (d) => d.toLocaleDateString(LOCALE(), { weekday: 'short', day: 'numeric', month: 'short' });
        range = day(w.date) + (w.time ? ', ' + w.time : '');
        if (end && sameDay && end.time) range += '–' + end.time;
        else if (end && !sameDay) range += ' – ' + day(end.date) + (end.time ? ', ' + end.time : '');
        if (w.date.getFullYear() !== today.getFullYear()) range += ' ' + w.date.getFullYear();
      }
      const img = imgCol && imageSrc(e.row.data[imgCol.key]);
      const url = urlCol && safeUrl(String(e.row.data[urlCol.key] || '').split(/[\s,]+/)[0]);
      return el(
        'li',
        { class: 'event' + (isPast(e) ? ' past' : ''), 'data-href': e.url },
        el('div', { class: 'event-date', 'aria-hidden': 'true' },
          w ? [el('span', { class: 'ev-month' }, w.date.toLocaleDateString(LOCALE(), { month: 'short' }).replace('.', '')), el('span', { class: 'ev-day' }, String(w.date.getDate())), el('span', { class: 'ev-wd' }, w.date.toLocaleDateString(LOCALE(), { weekday: 'short' }).replace('.', ''))] : el('span', { class: 'ev-day' }, '?')),
        el('div', { class: 'event-body' },
          el('a', { class: 'event-title', href: e.url }, e.title),
          range ? el('div', { class: 'event-when' }, range) : null,
          longCol && e.row.data[longCol.key] ? el('div', { class: 'event-desc long-text', html: richHtml(e.row.data[longCol.key]) }) : null,
          url ? el('a', { class: 'event-link external', href: url, target: '_blank', rel: 'noopener' }, t('More information')) : null),
        img ? el('img', { class: 'event-img', src: img, alt: '', loading: 'lazy' }) : null
      );
    };
    const block = (title, list, note) => {
      const up = list.filter((e) => !isPast(e)).sort((a, b) => sortKey(a) - sortKey(b));
      const past = list.filter(isPast).sort((a, b) => sortKey(b) - sortKey(a));
      const box = el('section', { class: 'cal-block' }, el('h2', { class: 'group-title' }, title));
      if (note) box.append(el('p', { class: 'cal-note' }, note));
      box.append(up.length ? el('ul', { class: 'events' }, up.map(card)) : el('p', { class: 'muted' }, t('No upcoming events.')));
      if (past.length) box.append(el('details', { class: 'cal-past' }, el('summary', {}, t('Past events ({n})', { n: past.length })), el('ul', { class: 'events' }, past.map(card))));
      return box;
    };
    const fromPublic = all.filter((e) => e.row.data.source === 'network');
    if (!cfg.public_add && !fromPublic.length) {
      // Admins only: one list, no sub-headings.
      const b = block('', all);
      b.querySelector('h2').remove();
      inner.append(b);
      if (sec.last_edit) inner.append(lastEdited(sec.last_edit.name, sec.last_edit.at));
      return;
    }
    inner.append(
      block(cfg.admin_label || t('Events'), all.filter((e) => e.row.data.source !== 'network')),
      block(cfg.network_label || t('Related events'), all.filter((e) => e.row.data.source === 'network'), cfg.public_add ? [t('Added by the public.'), ' ', el('a', { href: secUrl(sec) + '/new' }, t('Add an event'))] : null)
    );
    if (sec.last_edit) inner.append(lastEdited(sec.last_edit.name, sec.last_edit.at));
  }

  const setHidden = (sec, key, hide) =>
    saveConfig(sec, (cfg) => {
      cfg.columns.find((y) => y.key === key).list = !hide;
      cfg.views = {};
    });

  // Which columns the table can be grouped by, and in what order; the first is how the table opens.
  function editGroups(sec) {
    const cfg = sec.config;
    const cands = cfg.columns.filter((c) => ['text', 'tags', 'link', 'date'].includes(c.type) && !c.auto && c.key !== cfg.title).map((c) => c.key);
    const cur = (cfg.groups || []).filter((g) => g === '' || cands.includes(g));
    let items = [...cur, ...[...cands, ''].filter((k) => !cur.includes(k))].map((k) => ({ k, on: cur.includes(k) }));
    if (!cur.length) items = items.map((x) => ({ ...x, on: x.k === '' }));
    const dlg = el('dialog', { class: 'dlg' });
    const list = el('div', { class: 'group-pick' });
    const draw = () =>
      list.replaceChildren(
        ...items.map((x, i) =>
          el(
            'div',
            { class: 'group-pick-row' },
            el('label', {}, el('input', { type: 'checkbox', checked: x.on, onchange: (e) => (x.on = e.target.checked) }), x.k ? colOf(sec, x.k)?.label || x.k : t('Alphabetically (no groups)')),
            el('button', { type: 'button', class: 'icon-btn', title: t('Move up'), 'aria-label': t('Move up'), disabled: i === 0, onclick: () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); } }, '↑'),
            el('button', { type: 'button', class: 'icon-btn', title: t('Move down'), 'aria-label': t('Move down'), disabled: i === items.length - 1, onclick: () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; draw(); } }, '↓')
          )
        )
      );
    draw();
    dlg.append(
      el(
        'form',
        { method: 'dialog' },
        el('h3', {}, t('Group the table')),
        el('p', {}, t('Each ticked column becomes a button above the table. The first one is how the table opens.')),
        list,
        el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, t('Cancel')), el('button', { class: 'btn primary', value: 'ok' }, t('Save')))
      )
    );
    dlg.addEventListener('close', async () => {
      const ok = dlg.returnValue === 'ok';
      dlg.remove();
      if (!ok) return;
      const gs = items.filter((x) => x.on).map((x) => x.k);
      tableState[sec.id] = { ...(tableState[sec.id] || {}), group: 0 };
      await saveConfig(sec, (x) => (x.groups = gs.length === 1 && gs[0] === '' ? [] : gs));
    });
    document.body.append(dlg);
    dlg.showModal();
  }

  // The caret on a column in the view: how it shows, hiding, and group buttons.
  function viewColumnMenu(anchor, sec, c) {
    const cfg = sec.config;
    // Moving steps past columns hidden in the table, so each move is visible.
    const i = cfg.columns.findIndex((x) => x.key === c.key);
    const shown = (x) => (x.list || x.key === cfg.title) && !x.auto && !x.hidden;
    let left = i - 1, right = i + 1;
    while (left >= 0 && !shown(cfg.columns[left])) left--;
    while (right < cfg.columns.length && !shown(cfg.columns[right])) right++;
    const move = (to) =>
      saveConfig(sec, (x) => {
        const [col] = x.columns.splice(i, 1);
        x.columns.splice(to, 0, col);
      });
    const types = COLUMN_TYPES();
    showMenu(anchor, [
      { label: c.label },
      {
        text: t('Type: {type}…', { type: (types.find((o) => o.value === c.type) || { label: c.type }).label }),
        run: async () => {
          const v = await dialog({ title: t('Type of "{name}"', { name: c.label }), text: t('How the values show on the site. The sheet is not changed.'), select: { options: types, value: c.type }, confirm: t('Save') });
          if (!v || v === c.type) return;
          if (v !== 'link') return saveConfig(sec, (x) => (x.columns.find((y) => y.key === c.key).type = v));
          const others = tables().filter((x) => x.id !== sec.id);
          if (!others.length) return toast(t('There is no other table to link to yet.'), true);
          const to = await dialog({ title: t('Link to which table?'), text: t('Values that match the name of a row in that table become links to it.'), select: { options: others.map((x) => ({ value: String(x.id), label: x.name })), value: String(c.link_to || others[0].id) }, confirm: t('Save') });
          if (to) await saveConfig(sec, (x) => { const col = x.columns.find((y) => y.key === c.key); col.type = 'link'; col.link_to = parseInt(to, 10); });
        },
      },
      ...(['tags', 'link'].includes(c.type) ? [{ text: t('Show as badges'), check: asBadges(c), run: () => saveConfig(sec, (x) => (x.columns.find((y) => y.key === c.key).display = asBadges(c) ? 'text' : 'badges')) }] : []),
      '-',
      ...(c.key !== cfg.title ? [{ text: t('Hide in the table'), run: () => setHidden(sec, c.key, true) }] : []),
      ...(left >= 0 ? [{ text: t('Move left'), run: () => move(left) }] : []),
      ...(right < cfg.columns.length ? [{ text: t('Move right'), run: () => move(right) }] : []),
      '-',
      cfg.sheet ? { text: t('Open the tab in Google Sheets'), run: () => window.open(sec.sheet_url, '_blank', 'noopener') } : { text: t('Edit columns in the sheet…'), run: () => navigate(secUrl(sec) + '?sheet') },
    ]);
  }

  // The caret on a column in the sheet (admins): the columns themselves.
  function sheetColumnMenu(anchor, sec, c) {
    const cfg = sec.config;
    const i = cfg.columns.findIndex((x) => x.key === c.key);
    const n = cfg.columns.length;
    const edit = (fn) => saveConfig(sec, (x) => fn(x.columns.find((y) => y.key === c.key), x));
    const insert = async (at) => {
      const label = await dialog({ title: t('New column'), input: { placeholder: t('Column name') }, confirm: t('Add column') });
      if (!label) return;
      await saveConfig(sec, (x) => x.columns.splice(at, 0, { label, type: 'text', list: true }));
    };
    showMenu(anchor, [
      { label: c.label },
      {
        text: t('Rename…'),
        run: async () => {
          const label = await dialog({ title: t('Rename column'), input: { value: c.label }, confirm: t('Save') });
          if (label && label.trim()) await edit((col) => (col.label = label.trim()));
        },
      },
      '-',
      { label: t('Type') },
      ...COLUMN_TYPES().map((o) => ({
        text: o.label,
        check: c.type === o.value,
        run: async () => {
          if (o.value !== 'link') return edit((col) => (col.type = o.value));
          const others = tables().filter((x) => x.id !== sec.id);
          if (!others.length) return toast(t('There is no other table to link to yet.'), true);
          const v = await dialog({ title: t('Link to which table?'), select: { options: others.map((x) => ({ value: String(x.id), label: x.name })), value: String(c.link_to || others[0].id) }, confirm: t('Save') });
          if (v) await edit((col) => ((col.type = 'link'), (col.link_to = parseInt(v, 10))));
        },
      })),
      '-',
      ...(c.type === 'tags'
        ? [
            {
              text: t('Edit the shared list of options…'),
              run: () => navigate('/lists#' + slugText(c.label)),
            },
            {
              text: t('Name of its view in the full map…'),
              run: async () => {
                const v = await dialog({ title: t('Name in the full map'), text: t('The full map can be shown one tag column at a time. This is the name of the button for this column.'), input: { value: c.map_label || t('By {name}', { name: c.label.toLowerCase() }) }, confirm: t('Save') });
                if (v) await edit((col) => (col.map_label = v));
              },
            },
          ]
        : []),
      ...(c.type === 'date' ? [{ text: t('Include time'), check: !!c.time, run: () => edit((col) => (col.time = !c.time)) }] : []),
      { text: t('Required'), check: !!c.required, run: () => edit((col) => (col.required = !c.required)) },
      { text: t('Private (only admins can see it)'), check: !!c.hidden, run: () => edit((col) => (col.hidden = !c.hidden)) },
      '-',
      ...(i > 0 ? [{ text: t('Move left'), run: () => saveConfig(sec, (x) => x.columns.splice(i - 1, 0, ...x.columns.splice(i, 1))) }] : []),
      ...(i < n - 1 ? [{ text: t('Move right'), run: () => saveConfig(sec, (x) => x.columns.splice(i + 1, 0, ...x.columns.splice(i, 1))) }] : []),
      { text: t('Insert column left'), run: () => insert(i) },
      { text: t('Insert column right'), run: () => insert(i + 1) },
      '-',
      ...(c.key === cfg.title
        ? []
        : [
            {
              text: t('Delete column'),
              danger: true,
              run: async () => {
                const ok = await confirmDlg(t('Delete the column "{name}"?', { name: c.label }), t('The column disappears from the sheet and the list. Its values are kept, so adding a column with the same name brings them back.'), t('Delete'), true);
                if (ok) await saveConfig(sec, (x) => x.columns.splice(i, 1));
              },
            },
          ]),
    ]);
  }

  // A table is shown as a small spreadsheet: everyone sees every row, and (where the admins allow it)
  // anyone can type straight into the cells or into the empty row at the bottom. A row is saved when
  // the cursor leaves it. Every save is logged and can be undone from the change log.
  function renderSheet(inner, sec) {
    const cfg = sec.config;
    const admin = S.site.admin;
    const st = (sheetState[sec.id] ||= { query: '', sort: null, desc: false });
    const all = idx().bySec.get(sec.id) || [];
    const canEdit = admin || !!cfg.public_edit;
    const canAdd = admin || !!cfg.public_add;
    const gridCols = cols(sec).filter((c) => !c.hidden || admin || canAdd);

    tableHead(inner, sec, true);
    if (!admin && (canAdd || canEdit))
      inner.append(
        el(
          'p',
          { class: 'sheet-note' },
          canEdit ? t('Anyone can add and edit rows here: click a cell and type. A row is saved when you leave it.') : t('Anyone can add a row here: type in the empty row at the bottom. It is saved when you leave the row.'),
          ' ',
          cfg.approval ? t('New rows are checked by an admin before they show on the site.') + ' ' : '',
          t('What you write is public. Only add details about other people with their consent.')
        )
      );

    const search = el('input', { class: 'table-search', type: 'search', placeholder: t('Search…'), value: st.query, 'aria-label': t('Search') });
    const status = el('span', { class: 'sheet-status', 'aria-live': 'polite' });
    // Visitors: the name saved with their changes, shown so they can see and correct it.
    const nameBox = !admin && (canAdd || canEdit) ? el('input', { class: 'name-box', type: 'text', value: savedName(), placeholder: t('Your name'), 'aria-label': t('Your name'), title: t('Saved with your changes in the "Edited by" column, so everyone can see who changed what.'), maxlength: 60 }) : null;
    nameBox?.addEventListener('change', () => keepName(nameBox.value.trim()));
    inner.append(el('div', { class: 'sheet-bar' }, search, nameBox ? el('label', { class: 'name-field' }, el('span', {}, t('Your name')), nameBox) : null, status));
    const wrap = el('div', { class: 'sheet-wrap' });
    const lastLine = el('div', {});
    const showLast = () => {
      const le = sections().find((x) => x.id === sec.id)?.last_edit;
      lastLine.replaceChildren(...(le ? [lastEdited(le.name, le.at)] : []));
    };
    showLast();
    inner.append(wrap, lastLine);
    // Honeypot for the whole sheet: hidden from people, often filled in by bots.
    const trap = el('input', { name: 'website', tabindex: '-1', autocomplete: 'off', class: 'hp', 'aria-hidden': 'true' });
    inner.append(trap);

    const say = (msg, err) => {
      status.textContent = msg;
      status.classList.toggle('err', !!err);
    };

    const cellInput = (c, value, editable, placeholder) => {
      let input;
      if (c.type === 'long') {
        input = el('textarea', { rows: 1, class: 'cell', spellcheck: 'true' });
        const grow = () => {
          input.style.height = 'auto';
          input.style.height = Math.min(input.scrollHeight, 240) + 'px';
        };
        input.addEventListener('focus', grow);
        input.addEventListener('input', grow);
        input.addEventListener('blur', () => (input.style.height = ''));
        if (editable) richEditor(input);
      } else if (c.type === 'date' && c.time) {
        // Date with an optional time: stored as "2026-12-10" or "2026-12-10 18:00".
        const [d, tm] = String(value || '').split(' ');
        input = el('input', { class: 'cell cell-date', type: 'date', value: d || '' });
        const time = el('input', { class: 'cell-time', type: 'time', value: tm || '', 'aria-label': t('Time (optional)'), title: t('Time (optional)') });
        if (!editable) time.readOnly = true;
        input._value = () => (input.value ? input.value + (time.value ? ' ' + time.value : '') : '');
        input.dataset.key = c.key;
        input.setAttribute('aria-label', c.label);
        if (!editable) input.readOnly = true;
        return el('span', { class: 'cell-pair' }, input, time);
      } else {
        input = el('input', { class: 'cell', type: c.type === 'date' ? 'date' : 'text', inputmode: c.type === 'url' || c.type === 'image' ? 'url' : c.type === 'email' ? 'email' : null });
        if ((c.type === 'tags' || c.type === 'link') && editable) attachPicker(input, c);
        if (c.type === 'image' && editable) {
          input.placeholder = admin ? t('Image link, or upload') : t('Image link (https://…)');
          input.value = value || '';
          input.dataset.key = c.key;
          input.setAttribute('aria-label', c.label);
          if (!admin) return input;
          const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
          file.addEventListener('change', async () => {
            if (!file.files[0]) return;
            say(t('Uploading…'));
            try {
              input.value = await uploadFile(file.files[0]);
              say('');
              input.focus();
            } catch (ex) {
              say(ex.message, true);
            }
          });
          return el('span', { class: 'cell-pair' }, input, file, el('button', { type: 'button', class: 'cell-btn', title: t('Upload an image'), 'aria-label': t('Upload an image'), onclick: () => file.click() }, svg(ICON.plus, 'width="12" height="12"')));
        }
      }
      input.value = c.auto && c.key === 'source' ? sourceLabel(sec, value) : value || '';
      input.dataset.key = c.key;
      input.setAttribute('aria-label', c.label);
      if (placeholder) input.placeholder = placeholder;
      if (!editable) input.readOnly = true;
      return input;
    };

    // Save one row when the cursor leaves it.
    const watchRow = (tr, entry) => {
      const inputs = () => [...tr.querySelectorAll('.cell')];
      const snapshot = () => JSON.stringify(inputs().map(cellVal));
      let saved = snapshot();
      let busy = false;
      tr.addEventListener('focusout', async (ev) => {
        if (ev.relatedTarget && tr.contains(ev.relatedTarget)) return;
        if (busy || snapshot() === saved) return;
        const data = {};
        for (const i of inputs()) if (!i.readOnly) data[i.dataset.key] = cellVal(i);
        if (!entry && !Object.values(data).some((v) => v.trim())) return;
        const editor_name = await editorName();
        if (editor_name === undefined) {
          tr.classList.add('row-error');
          return say(t('Type your name to save the row.'), true);
        }
        nameBox && (nameBox.value = savedName());
        busy = true;
        tr.classList.remove('row-error');
        tr.classList.add('row-saving');
        say(t('Saving…'));
        try {
          const r = entry
            ? await api('rows/' + entry.row.id, { method: 'PATCH', body: { data, website: trap.value, editor_name } })
            : await api('rows', { method: 'POST', body: { section_id: sec.id, data, website: trap.value, editor_name, human: await humanToken() } });
          saved = snapshot();
          tr.classList.remove('row-saving');
          if (r.pending) {
            // The new row is not public yet: keep it on screen, marked, until the page is reloaded.
            tr.classList.add('row-pending');
            for (const i of inputs()) i.readOnly = true;
            tr.querySelector('.rownum').textContent = '…';
            tr.querySelector('.rownum').title = t('Waiting for approval');
            say(t('Thank you! An admin will look at it soon.'));
            const fresh = newRow();
            tr.after(fresh);
            return;
          }
          say(entry ? t('Saved') : t('Added'));
          const focused = document.activeElement;
          const at = focused && focused.closest && focused.closest('.sheet-wrap') ? [focused.closest('tr')?.dataset.row, focused.dataset.key] : null;
          await reload();
          drawGrid();
          showLast();
          // Put the cursor back where it was after the redraw.
          if (at) {
            const target = wrap.querySelector(`tr[data-row="${at[0] || 'new'}"] .cell[data-key="${at[1]}"]`) || (!entry && at[0] === 'new' ? wrap.querySelector(`tr[data-row="new"] .cell[data-key="${at[1]}"]`) : null);
            target?.focus();
          }
        } catch (ex) {
          tr.classList.remove('row-saving');
          tr.classList.add('row-error');
          say(ex.message, true);
        } finally {
          busy = false;
        }
      });
    };

    const rowTail = (e) => {
      const td = el('td', { class: 'row-tail' });
      if (admin && e.pending) td.append(el('button', { class: 'btn primary tiny', type: 'button', onclick: () => approveRow(e) }, t('Approve')));
      if (canEdit) td.append(iconBtn('close', t('Delete the row'), () => deleteRow(e)));
      return td;
    };

    const newRow = () => {
      const tr = el('tr', { class: 'row-new', 'data-row': 'new' });
      tr.append(el('td', { class: 'rownum' }, svg(ICON.plus, 'width="12" height="12"')));
      gridCols.forEach((c, i) => tr.append(el('td', {}, cellInput(c, '', !c.auto, i === 0 ? addLabel(sec) + '…' : ''))));
      if (canEdit || admin) tr.append(el('td', { class: 'row-tail' }));
      watchRow(tr, null);
      return tr;
    };

    // Keyboard: Enter moves down a row, like a spreadsheet (Shift+Enter in long text adds a line).
    wrap.addEventListener('keydown', (ev) => {
      const cell = ev.target.closest && ev.target.closest('.cell');
      if (!cell || ev.key !== 'Enter' || (cell.tagName === 'TEXTAREA' && ev.shiftKey)) return;
      ev.preventDefault();
      const tr = cell.closest('tr');
      let next = ev.altKey ? tr.previousElementSibling : tr.nextElementSibling;
      const target = next && next.querySelector(`.cell[data-key="${cell.dataset.key}"]`);
      if (target) target.focus();
      else cell.blur();
    });

    // Admins: drag a column header to move the column, drag its right edge to change its width.
    // Both are saved in the table's settings, so everyone sees the same layout.
    const columnTools = (table) => {
      if (!table) return;
      const heads = [...table.querySelectorAll('thead th[data-key]')];
      let dragKey = null;
      for (const th of heads) {
        th.draggable = true;
        th.addEventListener('dragstart', (ev) => {
          dragKey = th.dataset.key;
          th.classList.add('dragging');
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', dragKey);
        });
        th.addEventListener('dragend', () => {
          th.classList.remove('dragging');
          heads.forEach((h) => h.classList.remove('drop-before', 'drop-after'));
        });
        th.addEventListener('dragover', (ev) => {
          if (!dragKey || dragKey === th.dataset.key) return;
          ev.preventDefault();
          const r = th.getBoundingClientRect();
          const after = ev.clientX > r.left + r.width / 2;
          heads.forEach((h) => h.classList.remove('drop-before', 'drop-after'));
          th.classList.add(after ? 'drop-after' : 'drop-before');
        });
        th.addEventListener('drop', async (ev) => {
          ev.preventDefault();
          const after = th.classList.contains('drop-after');
          const from = dragKey, to = th.dataset.key;
          dragKey = null;
          if (!from || from === to) return;
          await saveConfig(sec, (x) => {
            const moving = x.columns.splice(x.columns.findIndex((col) => col.key === from), 1)[0];
            const at = x.columns.findIndex((col) => col.key === to);
            x.columns.splice(after ? at + 1 : at, 0, moving);
          });
        });
        const grip = th.querySelector('.col-resize');
        grip?.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          th.draggable = false;
          grip.setPointerCapture(ev.pointerId);
          const x0 = ev.clientX, w0 = th.getBoundingClientRect().width;
          const cells = [th, ...table.querySelectorAll(`tbody td:nth-child(${[...th.parentNode.children].indexOf(th) + 1})`)];
          let w = w0;
          const move = (e2) => {
            w = Math.max(60, Math.min(800, Math.round(w0 + e2.clientX - x0)));
            for (const cell of cells) Object.assign(cell.style, { width: w + 'px', minWidth: w + 'px', maxWidth: w + 'px' });
          };
          const up = async () => {
            grip.removeEventListener('pointermove', move);
            grip.removeEventListener('pointerup', up);
            th.draggable = true;
            if (Math.abs(w - w0) > 2) await saveConfig(sec, (x) => { const col = x.columns.find((col) => col.key === th.dataset.key); if (col) col.width = w; });
          };
          grip.addEventListener('pointermove', move);
          grip.addEventListener('pointerup', up);
        });
      }
    };

    const sortVal = (e, key) => (key ? e.row.data[key] || '' : e.row.id);
    const drawGrid = () => {
      const list = (idx().bySec.get(sec.id) || []).filter((e) => !e.pending || admin);
      const q = norm(st.query);
      let shown = list.filter((e) => !q || q.split(' ').every((w) => norm(gridCols.map((c) => e.row.data[c.key] || '').join(' ')).includes(w)));
      if (st.sort) {
        shown = shown.slice().sort((a, b) => {
          const x = sortVal(a, st.sort), y = sortVal(b, st.sort);
          const r = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), S.site.lang, { sensitivity: 'base' });
          return st.desc ? -r : r;
        });
      }
      const th = (c) =>
        el(
          'th',
          { scope: 'col', class: 'col-' + c.type + (st.sort === c.key ? ' sorted' : ''), 'data-key': c.key, style: c.width ? { width: c.width + 'px', minWidth: c.width + 'px', maxWidth: c.width + 'px' } : null },
          el(
            'button',
            {
              type: 'button',
              title: t('Sort'),
              onclick: () => {
                if (st.sort !== c.key) (st.sort = c.key), (st.desc = false);
                else if (!st.desc) st.desc = true;
                else st.sort = null;
                drawGrid();
              },
            },
            c.label,
            c.hidden ? el('span', { class: 'muted' }, ' (' + t('private') + ')') : null,
            st.sort === c.key ? (st.desc ? ' ↓' : ' ↑') : null
          ),
          admin ? el('button', { type: 'button', class: 'col-caret', title: t('Column options'), 'aria-label': t('Column options'), onclick: (e) => sheetColumnMenu(e.currentTarget, sec, c) }, svg(caret, 'width="13" height="13"')) : null,
          admin ? el('span', { class: 'col-resize', title: t('Drag to change the width'), 'aria-hidden': 'true' }) : null
        );
      const body = el('tbody');
      shown.forEach((e, n) => {
        const locked = !admin && cfg.calendar && e.row.data.source !== 'network'; // admins' events
        const tr = el('tr', { 'data-row': e.row.id, class: (e.pending ? 'row-pending' : '') + (locked ? ' row-locked' : ''), title: locked ? t('Only admins can change this event.') : null });
        tr.append(el('td', { class: 'rownum' }, el('a', { href: e.url, title: t('Open "{name}"', { name: e.title }) }, String(n + 1))));
        for (const c of gridCols) {
          const privateCell = c.hidden && !admin;
          tr.append(el('td', { style: c.width ? { width: c.width + 'px', maxWidth: c.width + 'px' } : null }, cellInput(c, privateCell ? '' : e.row.data[c.key], canEdit && !privateCell && !e.pending && !c.auto && !locked, privateCell ? t('private') : '')));
        }
        if (canEdit || admin) tr.append(locked ? el('td', { class: 'row-tail' }) : rowTail(e));
        if (canEdit && !e.pending && !locked) watchRow(tr, e);
        body.append(tr);
      });
      if (canAdd && !q) body.append(newRow());
      wrap.replaceChildren(
        el(
          'table',
          { class: 'sheet' },
          el(
            'thead',
            {},
            el(
              'tr',
              {},
              el('th', { class: 'rownum' }),
              gridCols.map(th),
              canEdit || admin
                ? el(
                    'th',
                    { class: 'row-tail' },
                    admin
                      ? el('button', { type: 'button', class: 'add-col', title: t('Add column'), 'aria-label': t('Add column'), onclick: async () => {
                          const label = await dialog({ title: t('New column'), input: { placeholder: t('Column name') }, confirm: t('Add column') });
                          if (label) await saveConfig(sec, (x) => x.columns.push({ label, type: 'text', list: true }));
                        } }, svg(ICON.plus, 'width="14" height="14"'))
                      : null
                  )
                : null
            )
          ),
          body
        )
      );
      if (!shown.length && q) wrap.append(el('p', { class: 'muted' }, t('Nothing matches that search.')));
      if (admin) columnTools(wrap.querySelector('table.sheet'));
    };
    search.addEventListener('input', () => {
      st.query = search.value;
      drawGrid();
    });
    drawGrid();
    // Opened from an entry's "Edit in the table": jump to that row and put the cursor in it.
    const focusRow = new URLSearchParams(location.search).get('row');
    if (focusRow)
      requestAnimationFrame(() => {
        const tr = wrap.querySelector(`tr[data-row="${CSS.escape(focusRow)}"]`);
        if (!tr) return;
        tr.classList.add('row-focus');
        tr.scrollIntoView({ block: 'center' });
        tr.querySelector('.cell:not([readonly])')?.focus({ preventScroll: true });
        setTimeout(() => tr.classList.remove('row-focus'), 2500);
      });
  }
  // A whole table row or card opens the entry (its name is the real link for keyboards and screen readers).
  document.addEventListener('click', (e) => {
    const row = e.target.closest('tr[data-href], li[data-href]');
    if (row && !e.target.closest('a, button')) navigate(row.dataset.href);
  });

  function renderEntry(inner, right, e) {
    const sec = e.sec;
    const cfg = sec.config;
    const admin = S.site.admin;
    const head = el('div', { class: 'page-head' }, el('h1', { class: 'page-title' }, e.title));
    const tools = el('div', { class: 'page-tools' });
    // Rows are edited in the table itself (same columns, shared lists and names as everywhere else).
    if (cfg.sheet) {
      if (sec.sheet_url) tools.append(el('a', { class: 'btn', href: sec.sheet_url, target: '_blank', rel: 'noopener' }, svg(ICON.edit, 'width="15" height="15"'), t('Edit in Google Sheets')));
    } else if (cfg.calendar) {
      if (admin || (cfg.public_edit && e.row.data.source === 'network')) tools.append(el('a', { class: 'btn', href: e.url + '?edit' }, svg(ICON.edit, 'width="15" height="15"'), t('Edit')));
    } else if (admin || (cfg.public_edit && !e.pending)) tools.append(el('a', { class: 'btn', href: secUrl(sec) + '?sheet=1&row=' + e.row.id }, svg(ICON.edit, 'width="15" height="15"'), t('Edit in the table')));
    // Rows from the Google Sheet are changed and deleted in the sheet, so there is nothing more to do here.
    if (admin && !cfg.sheet) {
      if (e.pending) tools.append(el('button', { class: 'btn primary', type: 'button', onclick: () => approveRow(e) }, t('Approve')));
      tools.append(
        el('button', { class: 'btn', type: 'button', title: t('More options'), 'aria-label': t('More options'), onclick: (ev) =>
          showMenu(ev.currentTarget, [
            { text: t('Change log…'), run: () => changeLog(sec, e) },
            '-',
            { text: t('Delete the row'), danger: true, run: () => deleteRow(e) },
          ]) }, svg(ICON.dots, 'width="16" height="16"'))
      );
    }
    head.append(tools);
    inner.append(head);
    if (e.pending) inner.append(el('p', { class: 'notice' }, t('This row is waiting for an admin to approve it. Only admins can see it.')));

    const props = el('dl', { class: 'props' });
    const longs = [];
    for (const c of visibleCols(sec)) {
      if (c.key === cfg.title || c.auto) continue;
      if (c.type === 'image') {
        const src = imageSrc(e.row.data[c.key] || '');
        if (src) inner.append(el('img', { class: 'entry-img', src, alt: '' }));
        continue;
      }
      if (c.type === 'long') {
        if (e.row.data[c.key]) longs.push(c);
        continue;
      }
      const v = valueNode(e, c);
      if (v) props.append(el('dt', {}, c.label + (c.hidden ? ' (' + t('admins only') + ')' : '')), el('dd', {}, v));
    }
    // Backlinks: rows in other tables that link here, and pages that [[link]] here.
    const I = idx();
    const back = new Map();
    for (const [a, b] of I.links)
      if (b === e.id) {
        const from = entryById(a);
        if (from && from.sec.id !== sec.id) {
          if (!back.has(from.sec.name)) back.set(from.sec.name, []);
          back.get(from.sec.name).push(from);
        }
      }
    for (const [label, list] of back) props.append(el('dt', {}, label), el('dd', {}, list.map((x, i) => [i ? ', ' : '', el('a', { href: x.url }, x.title)])));
    const { out } = linkIndex();
    const pagesHere = pages().filter((p) => out.get('p' + p.id)?.has(e.id));
    if (pagesHere.length) props.append(el('dt', {}, t('Mentioned in')), el('dd', {}, pagesHere.map((p, i) => [i ? ', ' : '', el('a', { href: pageUrl(p) }, p.title)])));
    if (props.children.length) inner.append(props);
    for (const c of longs) {
      if (longs.length > 1) inner.append(el('h3', { class: 'long-label' }, c.label));
      inner.append(valueNode(e, c));
    }
    if (e.row.updated_at) inner.append(lastEdited(e.row.data.edited_by, e.row.updated_at));
    if (graphData(e.id, 'local').nodes.length > 1) right.append(renderGraphCard(e.id));
  }

  const cellVal = (i) => (i._value ? i._value() : i.value);
  // "admins"/"network" in a calendar's "Listed under" column, shown with the calendar's own names.
  const sourceLabel = (sec, v) => (v === 'network' ? sec.config.network_label || t('Related events') : v ? sec.config.admin_label || t('Events') : '');
  // Dates may carry a time: "2026-12-10 18:00".
  const parseWhen = (v) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(String(v || '').trim());
    return m ? { date: new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)), time: m[4] ? `${m[4]}:${m[5]}` : '' } : null;
  };
  const LOCALE = () => (S.site.lang === 'sv' ? 'sv-SE' : 'en-GB');
  function formatWhen(v) {
    const w = parseWhen(v);
    if (!w) return v;
    return w.date.toLocaleDateString(LOCALE(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) + (w.time ? ', ' + w.time : '');
  }
  function formatDate(v) {
    const d = new Date(String(v).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? '' : 'Z'));
    return isNaN(d) ? v : d.toLocaleDateString(S.site.lang === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function renderTag(inner, right, tag) {
    inner.append(el('p', { class: 'crumb' }, el('a', { href: '/tags/' + tag.hub }, tag.hubLabel)), el('h1', { class: 'page-title' }, tag.value));
    const props = el('dl', { class: 'props' });
    const bySec = new Map();
    for (const id of tag.entries) {
      const e = entryById(id);
      if (!bySec.has(e.sec.name)) bySec.set(e.sec.name, []);
      bySec.get(e.sec.name).push(e);
    }
    for (const [label, list] of bySec)
      props.append(el('dt', {}, label), el('dd', {}, list.sort((a, b) => a.title.localeCompare(b.title)).map((x, i) => [i ? ', ' : '', el('a', { href: x.url }, x.title)])));
    inner.append(props);
    right.append(renderGraphCard(tag.id));
  }

  function renderHub(inner, hub) {
    const items = [...idx().tags.values()].filter((x) => x.hub === hub).sort((a, b) => a.value.localeCompare(b.value, S.site.lang));
    inner.append(el('h1', { class: 'page-title' }, items[0]?.hubLabel || hub));
    if (!items.length) return inner.append(el('p', { class: 'muted' }, t('Nothing here yet.')));
    inner.append(el('ul', { class: 'plain-list' }, items.map((x) => el('li', {}, el('a', { href: x.url }, x.value), el('span', { class: 'muted' }, ' · ' + x.entries.size)))));
  }

  // ---------- add / edit a row
  async function approveRow(e) {
    try {
      await api('rows/' + e.row.id + '/approve', { method: 'POST' });
      await reload();
      toast(t('Approved'));
      render();
    } catch (ex) {
      toast(ex.message, true);
    }
  }
  async function deleteRow(e) {
    const ok = await confirmDlg(t('Delete "{name}"?', { name: e.title }), S.site.admin ? t('The row is removed. You can undo this in the change log.') : t('The row is removed for everyone. Admins can bring it back if it was a mistake.'), t('Delete'), true);
    if (!ok) return;
    try {
      const editor_name = await editorName();
      if (editor_name === undefined) return;
      await api('rows/' + e.row.id, { method: 'DELETE', body: { editor_name } });
    } catch (ex) {
      return toast(ex.message, true);
    }
    await reload();
    if (currentRoute().entry || currentRoute().missing) navigate(secUrl(e.sec), { replace: true });
    else render();
  }

  // ---------- sections: new, table menu, table settings
  // Link a table to a tab of the site's Google Sheet (the tab's address holds its id after #gid=).
  async function linkTab(sec) {
    const v = await dialog({ title: t('Link a Google Sheet tab'), text: t('Open the tab in Google Sheets and paste its address here (it ends with #gid= and a number).'), input: { value: sec.sheet_url || '', placeholder: 'https://docs.google.com/spreadsheets/d/…#gid=…' }, confirm: t('Save') });
    if (!v) return;
    const m = /[#&?]gid=(\d+)/.exec(v);
    if (!m) return toast(t('Paste the link to the tab: open the tab in Google Sheets and copy the address from the browser.'), true);
    // The first tab linked also sets the site's Google Sheet.
    if (!S.site.settings.google_sheet) await api('settings', { method: 'PATCH', body: { google_sheet: v } });
    await saveConfig(sec, (x) => (x.sheet = { gid: m[1] }));
  }

  // The menu's "+": a section (a folder for pages), a text page, a table (a tab of the Google Sheet) or a calendar.
  async function addItem(kind, parentId) {
    const titles = { section: t('New section'), text: t('New page'), table: t('Name of the table'), calendar: t('Name of the calendar') };
    const hints = { section: t('A section is a folder in the menu for pages, tables and calendars.'), text: '', table: '', calendar: t('A calendar lists upcoming and past events that admins add.') };
    const name = await dialog({ title: titles[kind], text: hints[kind], input: { placeholder: kind === 'table' ? t('e.g. Members') : kind === 'calendar' ? t('e.g. Events') : '' }, confirm: kind === 'table' ? t('Next') : t('Create') });
    if (!name) return;
    try {
      if (kind === 'text') {
        const r = await api('pages', { method: 'POST', body: { title: name, section_id: parentId } });
        if (parentId) S.openSections.add(parentId), saveOpen();
        await reload();
        S.editing = r.id;
        return navigate('/' + r.slug);
      }
      let tab_url = null;
      if (kind === 'table') {
        const sheet = S.site.settings.google_sheet;
        tab_url = await dialog({
          title: t('Link a tab of the Google Sheet'),
          text: sheet
            ? t('Every table is a tab in the site’s Google Sheet, where people add and edit rows. In the sheet, add a new tab, write the column names in its first row, then copy the tab’s address from the browser (it ends with #gid= and a number) and paste it here.')
            : t('Every table is a tab in a Google Sheet shared as "Anyone with the link can view" (or edit, if anyone may add rows). Create the tab, write the column names in its first row, then copy the tab’s address from the browser and paste it here.'),
          link: sheet ? { href: sheet, text: t('Open the Google Sheet') } : null,
          input: { placeholder: 'https://docs.google.com/spreadsheets/d/…#gid=…' },
          confirm: t('Create'),
        });
        if (!tab_url) return;
      }
      const r = await api('sections', { method: 'POST', body: { name, kind: kind === 'section' ? 'pages' : kind, tab_url, parent_id: parentId } });
      S.openSections.add(parentId || r.id);
      saveOpen();
      await reload();
      if (kind === 'section') render();
      else navigate('/' + r.slug);
    } catch (ex) {
      toast(ex.message, true);
    }
  }

  const renameItem = (sec) => ({
    text: t('Rename…'),
    run: async () => {
      const name = await dialog({ title: t('Rename the section'), input: { value: sec.name }, confirm: t('Save') });
      if (!name || name === sec.name) return;
      await api('sections/' + sec.id, { method: 'PATCH', body: { name } });
      await reload();
      render();
    },
  });

  const deleteTableItem = (sec, label, text) => ({
    text: label,
    danger: true,
    run: async () => {
      const n = (idx().bySec.get(sec.id) || []).length;
      const typed = await dialog({ title: t('Delete "{name}"?', { name: sec.name }), text: text.replace('{n}', n), input: { placeholder: sec.name }, confirm: t('Delete'), danger: true });
      if (!typed || norm(typed) !== norm(sec.name)) return;
      await api('sections/' + sec.id, { method: 'DELETE' });
      await reload();
      navigate('/', { replace: true });
    },
  });

  function tableMenu(anchor, sec) {
    const all = sections();
    if (sec.config.sheet)
      return showMenu(anchor, [
        sec.sheet_url && !sec.sheet_error
          ? { text: t('Go to the linked Google Sheet'), run: () => window.open(sec.sheet_url, '_blank', 'noopener') }
          : { text: t('Link a Google Sheet tab…'), run: () => linkTab(sec) },
        {
          text: t('Edit button text…'),
          run: async () => {
            const v = await dialog({ title: t('Button text'), text: t('The button opens the table’s tab in the Google Sheet, where people add and edit rows.'), input: { value: addLabel(sec) }, confirm: t('Save') });
            if (v != null) await saveConfig(sec, (x) => (x.add_label = v.trim()));
          },
        },
        '-',
        {
          text: t('Delete page'),
          danger: true,
          run: async () => {
            const ok = await confirmDlg(t('Delete "{name}"?', { name: sec.name }), t('This deletes the page here on the site. The Google Sheet is not affected: the tab and its rows stay as they are.'), t('Delete'), true);
            if (!ok) return;
            await api('sections/' + sec.id, { method: 'DELETE' });
            await reload();
            navigate('/', { replace: true });
          },
        },
      ]);
    // Calendars: events are added and edited on the calendar page itself.
    if (sec.config.calendar)
      return showMenu(anchor, [
        { text: t('Change log…'), run: () => changeLog(sec) },
        { text: t('Download as CSV'), run: () => exportCsv(sec) },
        '-',
        '-',
        deleteTableItem(sec, t('Delete the calendar'), t('The calendar and all its {n} events are deleted for good. Type the name of the calendar to confirm.')),
      ]);
    showMenu(anchor, [
      { text: t('Table settings…'), run: () => tableSettings(sec) },
      { text: t('Show as a plain list'), check: sec.config.layout === 'list', run: () => saveConfig(sec, (x) => (x.layout = x.layout === 'list' ? 'table' : 'list')) },
      {
        text: t('Search box text…'),
        run: async () => {
          const v = await dialog({ title: t('Search box text'), input: { value: sec.config.search_placeholder || t('Search…') }, confirm: t('Save') });
          if (v) await saveConfig(sec, (x) => (x.search_placeholder = v));
        },
      },
      { text: t('Change log…'), run: () => changeLog(sec) },
      '-',
      { text: t('Import CSV…'), run: () => importCsv(sec) },
      { text: t('Download as CSV'), run: () => exportCsv(sec) },
      '-',
      '-',
      deleteTableItem(sec, t('Delete the table'), t('The table and all its {n} rows are deleted for good. Download a CSV first if you may need them. Type the name of the table to confirm.')),
    ]);
  }

  const COLUMN_TYPES = () => [
    { value: 'text', label: t('Short text') },
    { value: 'long', label: t('Long text (rich)') },
    { value: 'url', label: t('Web address') },
    { value: 'email', label: t('Email') },
    { value: 'tags', label: t('Tags (shared, comma-separated)') },
    { value: 'link', label: t('Link to another table') },
    { value: 'date', label: t('Date') },
    { value: 'image', label: t('Image') },
  ];

  function tableSettings(sec) {
    const cfg = JSON.parse(JSON.stringify(sec.config || {}));
    cfg.columns = cfg.columns || [];
    const dlg = el('dialog', { class: 'dlg dlg-xl' });
    const err = el('div', { class: 'err' });
    const name = el('input', { value: sec.name, required: true });
    const intro = el('textarea', { rows: 3, placeholder: t('Optional text above the table. Markdown and [[links]] work.') });
    intro.value = cfg.intro || '';
    const addLabel = el('input', { value: cfg.add_label || '', placeholder: t('Add') });
    const check = (label, on, hint) => {
      const box = el('input', { type: 'checkbox' });
      box.checked = !!on;
      return [box, el('label', { class: 'check-row' }, box, el('span', {}, label, hint ? el('small', {}, hint) : null))];
    };
    const [pubAdd, pubAddRow] = check(t('Visitors can add rows'), cfg.public_add, t('Anyone can add a row through a form, within the limits in Settings.'));
    const [approval, approvalRow] = check(t('New rows need approval'), cfg.approval, t('Rows from visitors are hidden until an admin approves them.'));
    const [pubEdit, pubEditRow] = check(t('Visitors can edit rows'), cfg.public_edit, t('Like an open spreadsheet. Every change is logged and can be undone.'));

    const colBox = el('div', { class: 'col-editor' });
    const titleSel = el('select');
    const groupBox = el('div', { class: 'group-pick' });
    const others = tables().filter((x) => x.id !== sec.id || true);
    const drawCols = () => {
      colBox.replaceChildren(
        el('div', { class: 'col-row col-head' }, el('span', {}, t('Column')), el('span', {}, t('Type')), el('span', { title: t('Must be filled in') }, t('Required')), el('span', { title: t('Only admins can see it') }, t('Private')), el('span'))
      );
      cfg.columns.forEach((c, i) => {
        const label = el('input', { value: c.label, 'aria-label': t('Column name'), oninput: (e) => (c.label = e.target.value) });
        const type = el('select', { 'aria-label': t('Type'), onchange: (e) => { c.type = e.target.value; drawCols(); } }, COLUMN_TYPES().map((o) => el('option', { value: o.value, selected: o.value === c.type }, o.label)));
        const tick = (key) => {
          const b = el('input', { type: 'checkbox', onchange: (e) => (c[key] = e.target.checked) });
          b.checked = !!c[key];
          return b;
        };
        const row = el(
          'div',
          { class: 'col-row' },
          label,
          type,
          tick('required'),
          tick('hidden'),
          el(
            'span',
            { class: 'col-btns' },
            iconBtn('chev', t('Move down'), () => {
              if (i < cfg.columns.length - 1) [cfg.columns[i], cfg.columns[i + 1]] = [cfg.columns[i + 1], cfg.columns[i]];
              drawCols();
            }, 'rot90'),
            iconBtn('close', t('Remove column'), () => {
              cfg.columns.splice(i, 1);
              drawCols();
            })
          )
        );
        colBox.append(row);
        if (c.type === 'link')
          colBox.append(
            el(
              'div',
              { class: 'col-sub' },
              t('Links to'),
              ' ',
              el(
                'select',
                { onchange: (e) => (c.link_to = parseInt(e.target.value, 10)) },
                el('option', { value: '' }, '—'),
                others.map((o) => el('option', { value: o.id, selected: o.id === c.link_to }, o.name))
              )
            )
          );
      });
      colBox.append(
        el('button', { class: 'btn', type: 'button', onclick: () => { cfg.columns.push({ key: '', label: t('New column'), type: 'text', list: false }); drawCols(); } }, svg(ICON.plus, 'width="14" height="14"'), t('Add column'))
      );
      // Title column and grouping choices follow the column list.
      titleSel.replaceChildren(...cfg.columns.map((c) => el('option', { value: c.key || c.label, selected: (c.key || c.label) === cfg.title }, c.label)));
      groupBox.replaceChildren(
        ...[{ key: '', label: t('Alphabetically') }, ...cfg.columns.filter((c) => ['text', 'tags', 'link'].includes(c.type))].map((c) => {
          const key = c.key === '' ? '' : c.key || c.label;
          const b = el('input', { type: 'checkbox', onchange: (e) => {
            cfg.groups = (cfg.groups || []).filter((g) => g !== key);
            if (e.target.checked) cfg.groups.push(key);
          } });
          b.checked = (cfg.groups || []).includes(key);
          return el('label', { class: 'check-inline' }, b, c.label);
        })
      );
    };
    drawCols();

    const field = (label, input, hint) => el('div', { class: 'field' }, el('label', {}, label), input, hint ? el('small', {}, hint) : null);
    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = '';
          // New columns get their key from the label on the server; keep the title/group choices pointing at them.
          for (const c of cfg.columns) if (!c.key) c.key = slugText(c.label).replace(/-/g, '_');
          const tsel = titleSel.value;
          cfg.title = cfg.columns.find((c) => c.key === tsel || c.label === tsel)?.key || cfg.columns[0]?.key;
          cfg.groups = (cfg.groups || []).map((g) => (g === '' ? '' : cfg.columns.find((c) => c.key === g || c.label === g)?.key)).filter((g) => g !== undefined);
          const body = {
            name: name.value,
            config: { ...cfg, intro: intro.value, add_label: addLabel.value, public_add: pubAdd.checked, public_edit: pubEdit.checked, approval: approval.checked },
          };
          try {
            const r = await api('sections/' + sec.id, { method: 'PATCH', body });
            dlg.close();
            await reload();
            navigate('/' + r.slug, { replace: true });
            toast(t('Settings saved'));
          } catch (ex) {
            err.textContent = ex.message;
          }
        },
      },
      el('h3', {}, t('Table settings')),
      field(t('Name'), name),
      field(t('Text above the table'), intro),
      el('h4', { class: 'settings-sub' }, t('Columns')),
      el('p', { class: 'settings-intro' }, t('Renaming a column keeps its data. Removing a column hides its data; add it back with the same name to see it again.')),
      colBox,
      field(t('Name column'), titleSel, t('Names each row: its page title, and what [[links]] match.')),
      el('h4', { class: 'settings-sub' }, t('Visitors')),
      pubAddRow,
      approvalRow,
      pubEditRow,
      field(t('Text on the add button'), addLabel),
      err,
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, t('Cancel')), el('button', { class: 'btn primary', type: 'submit' }, t('Save')))
    );
    dlg.append(el('div', { class: 'dlg-body' }, form));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  // ---------- change log and undo
  async function changeLog(sec, onlyEntry = null) {
    let list;
    try {
      list = await api('changes?section=' + sec.id);
    } catch (ex) {
      return toast(ex.message, true);
    }
    if (onlyEntry) list = list.filter((c) => c.row_id === onlyEntry.row.id);
    const dlg = el('dialog', { class: 'dlg dlg-wide' });
    const titleOf = (c) => {
      const d = (c.after && c.after.data) || (c.before && c.before.data) || {};
      return d[sec.config.title] || '#' + c.row_id;
    };
    const ACTION = { add: t('added'), edit: t('edited'), delete: t('deleted'), approve: t('approved'), undo: t('undid a change to') };
    const diff = (c) => {
      const a = (c.before && c.before.data) || {};
      const b = (c.after && c.after.data) || {};
      if (c.action !== 'edit' && c.action !== 'undo') return '';
      return cols(sec)
        .filter((col) => (a[col.key] || '') !== (b[col.key] || ''))
        .map((col) => `${col.label}: "${(a[col.key] || '').slice(0, 60)}" → "${(b[col.key] || '').slice(0, 60)}"`)
        .join('; ');
    };
    const body = el('div', { class: 'log-list' });
    const draw = () => {
      body.replaceChildren();
      if (!list.length) body.append(el('p', { class: 'muted' }, t('No changes yet.')));
      for (const c of list) {
        const who = c.by_admin || t('Visitor {id}', { id: (c.visitor || '').slice(0, 6) });
        body.append(
          el(
            'div',
            { class: 'log-row' + (c.undone ? ' undone' : '') },
            el('div', { class: 'log-main' }, el('small', { class: 'muted' }, formatDate(c.at) + ' ' + String(c.at).slice(11, 16)), el('div', {}, el('b', {}, who), ' ', ACTION[c.action] || c.action, ' ', el('i', {}, titleOf(c))), diff(c) ? el('small', { class: 'log-diff' }, diff(c)) : null),
            el(
              'div',
              { class: 'log-btns' },
              c.undone || c.action === 'undo'
                ? el('small', { class: 'muted' }, c.undone ? t('undone') : '')
                : el('button', { class: 'btn', type: 'button', onclick: async () => {
                    try {
                      await api('changes/' + c.id + '/undo', { method: 'POST' });
                      c.undone = true;
                      draw();
                      await reload();
                      toast(t('Undone'));
                    } catch (ex) {
                      toast(ex.message, true);
                    }
                  } }, t('Undo')),
              c.visitor && !c.undone
                ? el('button', { class: 'btn danger', type: 'button', title: t('Undo every change this visitor made, in all tables'), onclick: async () => {
                    const ok = await confirmDlg(t('Undo everything from this visitor?'), t('Every change by visitor {id} is undone, newest first.', { id: c.visitor.slice(0, 6) }), t('Undo all'), true);
                    if (!ok) return;
                    const r = await api('changes/undo-visitor', { method: 'POST', body: { visitor: c.visitor } });
                    dlg.close();
                    await reload();
                    render();
                    toast(t('{n} changes undone', { n: r.undone }));
                  } }, t('Undo all from visitor'))
                : null
            )
          )
        );
      }
    };
    draw();
    dlg.append(
      el(
        'div',
        { class: 'dlg-body' },
        el('h3', {}, onlyEntry ? t('Changes to "{name}"', { name: onlyEntry.title }) : t('Change log: {name}', { name: sec.name })),
        el('p', { class: 'settings-intro' }, t('Every addition, edit and deletion, newest first. Undo puts a row back the way it was before that change.')),
        body,
        el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); render(); } }, t('Close')))
      )
    );
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  // ---------- CSV import / export (moving from a spreadsheet, and backups)
  function parseCSV(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else q = false;
        } else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') {
        row.push(cell);
        cell = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows.filter((r) => r.some((x) => x.trim()));
  }

  function importCsv(sec) {
    const input = el('input', { type: 'file', accept: '.csv,text/csv', style: { display: 'none' } });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      input.remove();
      if (!file) return;
      const rows = parseCSV(await file.text());
      // The header row is the first row whose cells match column names (spreadsheets often have an instruction row first).
      const names = cols(sec).map((c) => norm(c.label));
      let h = rows.findIndex((r) => r.filter((x) => names.includes(norm(x))).length >= 1);
      if (h < 0) return toast(t('No column names in the file match this table. Rename the columns to match first.'), true);
      const header = rows[h].map((x) => cols(sec).find((c) => norm(c.label) === norm(x) || c.key === norm(x))?.key || null);
      const data = rows.slice(h + 1).map((r) => Object.fromEntries(header.map((k, i) => [k, r[i] || '']).filter(([k]) => k)));
      const matched = header.filter(Boolean).length;
      const ok = await confirmDlg(
        t('Import {n} rows?', { n: data.length }),
        t('{m} of the file’s {c} columns match this table and will be imported; the rest are skipped. Rows without a name are skipped.', { m: matched, c: header.length }),
        t('Import')
      );
      if (!ok) return;
      let added = 0;
      let skipped = 0;
      try {
        for (let i = 0; i < data.length; i += 200) {
          const r = await api('tables/' + sec.id + '/import', { method: 'POST', body: { rows: data.slice(i, i + 200) } });
          added += r.added;
          skipped += r.skipped;
        }
      } catch (ex) {
        toast(ex.message, true);
      }
      await reload();
      render();
      toast(t('{a} rows imported, {s} skipped', { a: added, s: skipped }));
    });
    document.body.append(input);
    input.click();
  }

  function exportCsv(sec) {
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const lines = [cols(sec).map((c) => q(c.label)).join(',')];
    for (const e of idx().bySec.get(sec.id) || []) lines.push(cols(sec).map((c) => q(e.row.data[c.key])).join(','));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: slugText(sec.name) + '.csv' });
    document.body.append(a);
    a.click();
    a.remove();
  }

  // ================================================================ page history and recently deleted
  async function showHistory(p) {
    let h;
    try {
      h = await api('pages/' + p.id + '/history');
    } catch (ex) {
      return toast(ex.message, true);
    }
    const dlg = el('dialog', { class: 'dlg dlg-xl' });
    const preview = el('div', { class: 'markdown history-preview' });
    const list = el('div', { class: 'history-list' });
    let chosen = null;
    const restoreBtn = el('button', { class: 'btn primary', type: 'button', disabled: true, onclick: async () => {
      if (!chosen) return;
      await api('pages/' + p.id + '/restore', { method: 'POST', body: { revision: chosen.id } });
      dlg.close();
      await reload();
      render();
      toast(t('Restored. The version you replaced is saved in the history too.'));
    } }, t('Restore this version'));
    const show = (rev, btn) => {
      chosen = rev;
      list.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      preview.innerHTML = renderMarkdown((rev || h.current).content).html;
      restoreBtn.disabled = !rev;
    };
    const cur = el('button', { type: 'button', class: 'active', onclick: (e) => show(null, e.currentTarget) }, el('b', {}, t('Current version')), el('small', {}, formatDate(h.current.updated_at)));
    list.append(cur);
    for (const r of h.revisions)
      list.append(el('button', { type: 'button', onclick: (e) => show(r, e.currentTarget) }, el('span', {}, formatDate(r.saved_at) + ' ' + String(r.saved_at).slice(11, 16)), el('small', {}, r.saved_by || '')));
    if (!h.revisions.length) list.append(el('p', { class: 'muted' }, t('No earlier versions yet. A version is saved each time someone starts a new round of edits.')));
    show(null, cur);
    dlg.append(
      el(
        'div',
        { class: 'dlg-body' },
        el('h3', {}, t('History: {name}', { name: p.title })),
        el('div', { class: 'history' }, list, preview),
        el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, t('Close')), restoreBtn)
      )
    );
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  async function showTrash() {
    let list;
    try {
      list = await api('trash');
    } catch (ex) {
      return toast(ex.message, true);
    }
    const dlg = el('dialog', { class: 'dlg dlg-wide' });
    const body = el('div', { class: 'log-list' });
    if (!list.length) body.append(el('p', { class: 'muted' }, t('Nothing has been deleted.')));
    for (const r of list)
      body.append(
        el(
          'div',
          { class: 'log-row' },
          el('div', { class: 'log-main' }, el('b', {}, r.title), el('small', { class: 'muted' }, t('Deleted {date} by {who}', { date: formatDate(r.saved_at), who: r.saved_by || '?' }))),
          el('div', { class: 'log-btns' }, el('button', { class: 'btn', type: 'button', onclick: async () => {
            const res = await api('trash/' + r.id + '/restore', { method: 'POST' });
            dlg.close();
            await reload();
            navigate('/' + res.slug);
            toast(t('Restored'));
          } }, t('Restore')))
        )
      );
    dlg.append(
      el(
        'div',
        { class: 'dlg-body' },
        el('h3', {}, t('Recently deleted')),
        el('p', { class: 'settings-intro' }, t('Deleted pages can be restored here. Deleted table rows are restored from the table’s change log.')),
        body,
        el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, t('Close')))
      )
    );
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  // ---------------------------------------------------------------- boot
  (async function boot() {
    if (!S.site) {
      try {
        await reload();
      } catch (err) {
        app.textContent = t('Could not load the page.');
        return;
      }
    }
    render();
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  })();
})();
