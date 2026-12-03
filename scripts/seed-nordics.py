"""One-off import of the Post-growth Nordics content (old config.js texts and the Google Sheet rows).
Writes seed-nordics.sql; run it with:
  npx wrangler d1 execute postgrowthnordics --remote --file seed-nordics.sql
Kept as an example of how to move an existing site into the template."""
import json, re, html, sys

legacy = open(sys.argv[1]).read()  # the old config.js
sheet = json.load(open(sys.argv[2]))  # {"People": [[...]], "Library": [...], "Nodes": [...]} with header in row 2

def md(h):
    h = re.sub(r'<a href="([^"]+)"[^>]*>(.*?)</a>', lambda m: m.group(2) if m.group(2) == m.group(1) or m.group(1) == 'mailto:' + m.group(2) else f'[{m.group(2)}]({m.group(1)})', h, flags=re.S)
    h = re.sub(r'<h2>(.*?)</h2>', r'\n## \1\n', h); h = re.sub(r'<h3>(.*?)</h3>', r'\n### \1\n', h); h = re.sub(r'<h4>(.*?)</h4>', r'\n#### \1\n', h)
    h = re.sub(r'<li>(.*?)</li>', lambda m: '- ' + ' '.join(m.group(1).split()) + '\n', h, flags=re.S)
    h = re.sub(r'</?ul>', '\n', h)
    h = re.sub(r'<p>(.*?)</p>', lambda m: '\n' + ' '.join(m.group(1).split()) + '\n', h, flags=re.S)
    h = html.unescape(h)
    lines = [l.strip() for l in h.split('\n')]
    return re.sub(r'\n{3,}', '\n\n', '\n'.join(lines)).strip()

intro = md(re.search(r'intro: `(.*?)`', legacy, re.S).group(1))
contribute = """### Contribute

The [[People]], [[Library]] and [[Nodes]] lists are maintained by the community. Anyone can add or edit rows, just like in a shared spreadsheet: click a cell and type, or use the empty row at the bottom. We work on a principle of radical transparency, so changes show up straight away. The coordination group is notified of every change, and may edit or remove content in line with the mission statement and code of conduct. To have something changed or removed, contact postgrowth.nordics@gmail.com."""
home = intro + '\n\n' + contribute

def col(key, label, type='text', **kw):
    return {'key': key, 'label': label, 'type': type, **kw}

tables = [
  (1, 'Library', {
    'columns': [
      col('reference', 'Name', list=True, required=True),
      col('title', 'Title', list=True),
      col('citation', 'Citation', 'long'),
      col('url', 'Link', 'url'),
      col('topics', 'Topics', 'tags', list=True),
      col('connections', 'Network members', 'link', link_to=3, hint='Names from People, separated with commas.'),
      col('comments', 'Comments', 'long'),
    ], 'title': 'reference', 'groups': ['', 'topics'], 'add_label': 'Add to the library',
  }, 'Library', ['Reference', 'Title', 'Citation', 'Url', 'Topics', 'Connections to PGN (eg member authors)', 'Comments']),
  (2, 'Nodes', {
    'columns': [
      col('name', 'Name', list=True, required=True),
      col('country', 'Country', 'tags', list=True),
      col('url', 'Website', 'url'),
      col('description', 'Description', 'long'),
    ], 'title': 'name', 'groups': ['country', ''], 'add_label': 'Add nodes',
  }, 'Nodes', ['Name', 'Country', 'Url', 'Description']),
  (3, 'People', {
    'columns': [
      col('name', 'Name', list=True, required=True),
      col('country', 'Country', 'tags', list=True, map_label='By location'),
      col('affiliations', 'Affiliations', 'link', list=True, link_to=2),
      col('topics', 'Topics', 'tags', list=True, map_label='By topic'),
      col('email', 'Email', 'email', list=True),
      col('links', 'Links', 'url'),
      col('description', 'Description', 'long'),
    ], 'title': 'name', 'groups': ['country', 'affiliations', 'topics', ''], 'add_label': 'Add yourself',
  }, 'People', ['Name', 'Country', 'Affiliations', 'Topics', 'Email', 'Links', 'Description']),
]

q = lambda s: "'" + str(s).replace("'", "''") + "'"
out = ["DELETE FROM row_changes; DELETE FROM table_rows; DELETE FROM sections; DELETE FROM pages;"]
for sid, name, cfg, tab, src in tables:
    cfg.update({'public_add': True, 'public_edit': True, 'approval': False})
    out.append(f"INSERT INTO sections (id, name, sort, kind, slug, config) VALUES ({sid}, {q(name)}, {sid}, 'table', {q(name)}, {q(json.dumps(cfg, ensure_ascii=False))});")
    rows = sheet[tab]; header = [h.strip() for h in rows[1]]
    for r in rows[2:]:
        rec = dict(zip(header, r))
        data = {}
        for c, s in zip(cfg['columns'], src):
            v = ' '.join(str(rec.get(s, '')).split()) if c['type'] != 'long' else str(rec.get(s, '')).strip()
            if v: data[c['key']] = v
        if not data.get(cfg['title']): continue
        out.append(f"INSERT INTO table_rows (section_id, data, status) VALUES ({sid}, {q(json.dumps(data, ensure_ascii=False))}, 'live');")
out.append(f"INSERT INTO pages (section_id, title, slug, content, is_home) VALUES (NULL, 'About', 'About', {q(home)}, 1);")
for k, v in {'site_title': 'Post-growth Nordics', 'tagline': 'The Nordic Network for Postgrowth Research', 'language': 'en',
             'footer': 'Contact: postgrowth.nordics@gmail.com', 'notify_to': 'asaisacson@gmail.com'}.items():
    out.append(f"INSERT INTO settings (key, value) VALUES ({q(k)}, {q(v)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;")
print('\n'.join(out))
