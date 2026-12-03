# Community site template

A small website for a network or group, that admins edit in the browser and visitors can add to.
It runs on Cloudflare's **free plan** and costs nothing to host.

- **Pages** that admins write in the browser, Obsidian-style: live preview, `[[links]]` between pages, a graph of how everything connects, images, and a full history of every page.
- **Tables** (lists such as People, Library, Events). Each table has a styled list view, with group buttons, badges and a page per row, and an **Edit as sheet** button that opens a minimal spreadsheet. In the sheet, visitors type straight into the cells or into the empty row at the bottom, like a shared Google Sheet. Both views share the same columns. Every change is logged, admins can get an email about each change, and any change can be undone.
- **Admins** log in at `/admin` with email and password, and invite other admins by email.
- **Protection** against floods of rows and against costs (see [Limits and costs](#limits-and-costs)).
- English or Swedish menus (Settings → Language). Other languages can be added in `public/i18n.js`.

This is the site behind postgrowthnordics.org. Copy it for your own group.

---

## Before you start: please read

**No warranty.** This template is shared as-is, free, by volunteers. There is no support, no service level and no guarantee that it works for you, keeps working, or keeps your data safe. You run your copy yourself and are responsible for it.

**You are responsible for what's published.** When visitors can add and edit rows, people can post things that are wrong, rude, illegal or about other people, or delete what others wrote. Changes show up at once (radical transparency). To keep an eye on it, turn on **My account → Email me about changes**, and undo anything bad from the table's change log. If you'd rather check new rows first, turn on "New rows need approval" in Table settings, and turn off "Visitors can edit rows" to stop visitors changing or deleting existing rows.

**Personal data (GDPR).** If your tables hold names, emails or other details about people, you are the data controller for that data. In practice:
- Only publish details people added themselves or agreed to. The add-form says this to visitors.
- Tell people how to get their details removed (for example a contact address in Settings → Footer), and remove them when asked.
- Tick **Private** on columns that should not be public, such as email addresses. Private columns are only sent to logged-in admins.
- Visitors are identified only by an anonymous code (a one-way hash of their IP address), used to limit and undo their changes. IP addresses are never stored.
- The data is stored by Cloudflare (a US company) in the region you choose when you create the database. Mention this in your privacy notice if you have one.

**The visitor password is a soft gate**, not real security. It keeps a site out of casual view while it's being prepared. Don't rely on it for secrets.

**Backups are your job.** Download each table as CSV from time to time (⋯ → Download as CSV), or export the whole database (see [Backups](#backups)).

---

## Limits and costs

The site is built to stay inside Cloudflare's free plan, and the free plan **stops rather than charges** when it runs out: if a daily limit is reached, the site stops answering until the next day (UTC midnight). It does not send you a bill. You would only ever pay if someone in your Cloudflare account actively upgrades to a paid plan, so don't add a payment method unless you need one, and don't upgrade.

Free plan limits that matter (check Cloudflare's current pricing page, they change):
- 100,000 requests a day to the site's functions (every page view is about 1–2).
- 5 GB of database storage, 5 million rows read and 100,000 rows written a day.

On top of that the site has its own limits, which admins can change in **Settings → Limits** (within hard maximums in `lib/limits.js`):

| Limit | Default | What it does |
|---|---|---|
| Changes per visitor per hour | 60 | One visitor can add, edit or delete at most this many rows an hour (each saved row counts once) |
| Changes per visitor per day | 200 | ... and this many a day |
| Changes by all visitors per day | 1,000 | All visitors together; stops a flood from many addresses |
| Rows per table | 3,000 | A table can't grow past this |
| Characters per cell | 2,000 | Long texts are refused |
| Uploaded files, MB in total | 2,000 | Images and files admins upload |

Admins are never limited. The sheet also has a hidden "honeypot" field that catches most spam bots. Change emails are bundled (changes within about 20 seconds come in one email) and capped at 40 a day.

If something bad does get through: open the table's ⋯ menu → **Change log**. Every change is listed with who made it (an admin's email, or "Visitor" plus an anonymous code). **Undo** reverts one change; **Undo all from visitor** reverts everything that visitor did, in all tables.

---

## Set up your own copy

You need: a free [Cloudflare account](https://dash.cloudflare.com/sign-up), a free GitHub account, and [Node.js](https://nodejs.org) (version 20 or newer) on your computer. It takes about 30 minutes. If any step goes wrong, ask someone who has used a terminal before; nothing here can cost money.

### 1. Copy the code

On GitHub, use **Use this template** or **Fork**, then download your copy:

```sh
git clone https://github.com/YOUR-NAME/YOUR-REPO.git
cd YOUR-REPO
npm install
```

### 2. Log in to Cloudflare

```sh
npx wrangler login
```

A browser window opens; allow access.

### 3. Create the database

Pick a short name for your site, e.g. `mygroup`. Then:

```sh
npx wrangler d1 create mygroup --location weur
```

(`weur` = Western Europe. Others: `eeur`, `wnam`, `enam`, `apac`.)

It prints a `database_id`. Open `wrangler.toml` and change `name`, `database_name` and `database_id` to yours. Then create the tables:

```sh
npx wrangler d1 execute mygroup --remote --file schema.sql
```

### 4. Create the site

```sh
npx wrangler pages project create mygroup --production-branch main
```

### 5. Set the first admin

Make a password hash (the password itself is never stored):

```sh
node scripts/hash-password.mjs 'choose-a-long-password'
```

Then add three secrets. Each command asks you to paste the value:

```sh
npx wrangler pages secret put ADMIN_EMAIL --project-name mygroup          # your email
npx wrangler pages secret put ADMIN_PASSWORD_HASH --project-name mygroup  # the pbkdf2$... line from above
npx wrangler pages secret put SESSION_SECRET --project-name mygroup       # any long random text
```

For `SESSION_SECRET` you can use the output of `openssl rand -hex 32`. Changing it later logs everyone out.

### 6. Publish

```sh
npm run deploy
```

Your site is now at `https://mygroup.pages.dev`. Go to `https://mygroup.pages.dev/admin` and log in.

### 7. Make it yours

Logged in as admin:
- **Settings**: site name, language, tagline, footer (put a contact address here), visitor password, limits.
- **Settings → Email**: an SMTP account (for example a Gmail app password) so you can invite other admins, reset passwords and get change emails. Without it, invites give you a link to send yourself.
- **My account**: turn "Email me about changes" on or off for yourself, and change your password. Each admin decides for themselves; the first admin has it on.
- **Admins**: invite other admins by email. Any admin can invite more.
- **New section** in the menu: choose *Pages* for texts you write, or *Table* for a list visitors can add to.
- **Column menus** (the small caret on a column, admins only). In the list view you can show a column as text or badges, hide it (remembered separately for each group button), make it a group button, or use it as each row's name. In the sheet you can rename, change type, make it required or private, move, insert and delete columns.
- A table's ⋯ menu → **Table settings**: columns and their types, which are required or private (private columns are only visible to admins), whether visitors can add or edit, and whether new rows need approval.
- Already have a spreadsheet? Save it as CSV and use ⋯ → **Import CSV**. Columns are matched by name.

### 8. Your own domain (optional)

In the Cloudflare dashboard: Workers & Pages → your project → Custom domains → Set up a domain. If the domain's DNS is already on Cloudflare this is one click; otherwise follow the instructions it shows.

---

## Updating the site

After changing code: `npm run deploy`. Database changes between versions are in `migrations/` with instructions in `migrations/README.md`.

To work on it locally: create a file `.dev.vars` with the three secrets from step 5 (as `NAME=value` lines), run `npx wrangler d1 execute mygroup --local --file schema.sql` once, then `npm run dev` and open http://localhost:8788.

## Backups

- Per table: ⋯ → Download as CSV.
- Everything: `npx wrangler d1 export mygroup --remote --output backup.sql`. To restore into a fresh database: `npx wrangler d1 execute mygroup --remote --file backup.sql`.
- Cloudflare also keeps recent database history ("Time Travel", 7 days on the free plan): `npx wrangler d1 time-travel restore mygroup --timestamp=...`.

## How it's built

- `public/` the page itself: `app.js` (everything you see), `editor.js` (built from `editor/` with `npm run build:editor`), `graph.js`, `i18n.js` (translations), `style.css`.
- `functions/` Cloudflare Pages Functions: `api/[[route]].js` is the whole API, `_middleware.js` adds page titles and the visitor password.
- `lib/` shared server code: `server.js` (sessions, passwords, loading the site), `limits.js` (flood protection), `i18n.js` (server texts), `smtp.js` (email).
- `schema.sql` the database. All data lives in one Cloudflare D1 (SQLite) database.
- `scripts/` helpers: `hash-password.mjs`, and `seed-nordics.py`, the one-off import used for postgrowthnordics.org, kept as an example.
- `sheet/` the old Google Sheets script from before the built-in tables, kept for reference.

## License

MIT (see `LICENSE`). Use it, change it, share it. No warranty (see above).
