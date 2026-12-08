# Network site template

A small website for a network or group. Admins write pages in the browser, and the lists (people,
readings, organisations…) live in a shared **Google Sheet** that anyone with the link can add to.
The site is a clean, searchable view of that sheet. It runs on Cloudflare's **free plan**.

- **Pages** written in the browser, Obsidian-style: live preview, `[[links]]` between pages, images and files, a history of every page, and a bin for deleted pages.
- **Tables** read from tabs of one Google Sheet. The columns follow the tab; admins only choose how they are shown (grouping, hidden columns, headers or a plain list). Every row gets its own page. People add and edit rows in the sheet itself, so there are no accounts or forms to manage on the site.
- **Calendars**: events that admins add on the site, listed as upcoming and past.
- **A map** of how everything connects: pages, rows and shared values such as countries or topics.
- **Admins** log in at `/admin` with email and password. Admins add each other.
- English or Swedish menus (Settings → Language). More languages can be added in `public/i18n.js`.

This is the site behind postgrowthnordics.org. Copy it for your own group.

## Logging in as admin

Add **/admin** to the site's address, for example **https://postgrowthnordics.org/admin**, and log in with your email and password. There is no login link on the site itself, so bookmark that address.

Once logged in you stay logged in for 30 days on that browser, and you see the admin controls on the site itself: **Edit** on pages, **Edit table** on tables, the **+** at the end of the menu, and **Admins**, **Recently deleted**, **Settings** and **Log out** at the bottom of the menu.

- **New admins** are added by an existing admin under **Admins**, with a name, email and password. Send the password to the new admin yourself; they can change it under Admins once logged in.
- **Forgot your password?** The site does not send email, so ask another admin to set a new one under Admins → Set password.

---

## Before you start

**No warranty.** This template is shared as-is, free, by volunteers. There is no support and no guarantee that it works for you or keeps your data safe. You run your copy yourself.

**You are responsible for what is published.** Anyone with the sheet link can add, change or delete rows, and the site shows the sheet within a minute. Google Sheets keeps a full version history (File → Version history), so anything can be put back.

**Personal data (GDPR).** If your sheet holds names, emails or other details about people, you are the data controller for that data.
- Only publish details people added themselves or agreed to. The sheet script puts a consent line at the top of every tab.
- Tell people how to get their details removed (for example a contact address in the site's footer), and remove them when asked.
- Hide columns that should not be shown in the table. Note that the sheet itself is open to anyone with the link.
- The site stores its own data (pages, calendar events, admins) at Cloudflare, in the region you choose when you create the database.

**The visitor password is a soft gate**, not real security. It keeps a site out of casual view while it is being prepared.

---

## Limits and costs

The site stays inside Cloudflare's free plan, and the free plan **stops rather than charges** when it runs out: if a daily limit is reached, the site stops answering until the next day (UTC midnight). It does not send a bill unless someone in your Cloudflare account upgrades to a paid plan.

Free plan limits that matter (check Cloudflare's pricing page, they change):
- 100,000 requests a day to the site's functions (every page view is about 1–2).
- 5 GB of database storage. Uploaded images and files are kept in the database, up to 2 GB in total.

Each sheet tab is fetched at most about once a minute, so a busy day does not hit Google's limits.

---

## Set up your own copy

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up), a free GitHub account, a Google account for the sheet, and [Node.js](https://nodejs.org) 20 or newer on your computer. It takes about 30 minutes, and nothing here costs money.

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

Pick a short name for your site, for example `mygroup`. Then:

```sh
npx wrangler d1 create mygroup --location weur
```

(`weur` is Western Europe. Others: `eeur`, `wnam`, `enam`, `apac`.)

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

The first time you log in, this admin is created in the database. After that, admins are managed on the site (Admins, at the bottom of the menu), and the two ADMIN secrets are no longer used.

### 6. Publish

```sh
npm run deploy
```

The site is now at `https://mygroup.pages.dev`. Go to `https://mygroup.pages.dev/admin` and log in.

### 7. Set up the Google Sheet

1. Create a Google Sheet with one tab per table, for example *People*, *Library* and *Nodes*.
2. In each tab, write an instruction line in **row 1** (it is never shown on the site) and the **column names in row 2**. Entries start in row 3. The **first column is the name of each row**: it becomes the row's title and the address of its page.
3. Share the sheet: **Share → General access → Anyone with the link → Editor**. People can then add themselves without a Google login. (Choose *Viewer* if only you should edit it; the site only needs to read it.)
4. Optional but recommended: add the helper script, which adds dropdowns, shared lists, format checks, hints on each column and a "Sheet modified" date on every row. In the sheet: **Extensions → Apps Script**, paste `sheet/sheet-setup.gs`, save, pick `setUpSheet` and press **Run**. The script is written for the Members, Library and Nodes tabs of postgrowthnordics.org: before running it, edit the settings at the top of the file (`CONSENT`, `DEFAULT_COUNTRIES`, `GROW` and `RULES`) to match your own tabs and column names.

Column types are guessed from the column names (a column called *Email* holds email addresses, *Url*, *Link* or *Website* web addresses, *Topics*, *Tags* or *Country* a comma-separated list, *Date* a date, *Image* or *Logo* an image link, *Description* or *Comments* long text) and can be changed on the site.

### 8. Make it yours

Logged in as admin:

- **Settings** (bottom of the menu): the site name, language, the link to your Google Sheet, and an optional visitor password.
- **+** at the end of the menu adds a *Section* (a folder in the menu), a *Text* page, a *Table* or a *Calendar*. Open a section to find its own **+**. Drag menu items to reorder them, or into and out of sections.
- **Table**: paste the link to a tab of the sheet (open the tab and copy the address from the browser; it ends in `#gid=…`).
- On a table page, **Edit table** (next to the title) opens one form with everything admins can change:
  - The name, the button text and the search box text.
  - The linked Google Sheet tab: open it, or change which tab the table shows.
  - Layout: a table with column headers, a table without them, or a list of names only.
  - Columns: one row per column, in the order shown. Choose each column's type (short text, long text, web address, email, tags, link to another table, date, image), and tick whether it shows **in the table**, **on each row's page**, and whether it is a **group by** button above the table. Use ↑↓ to reorder.
  - Whether the table opens grouped or alphabetically, and **Delete page** (this only removes the page from the site; the sheet is not touched).
- On a calendar page, **Add an event** writes a new event, and **Edit calendar** changes the name and button text, or deletes the calendar. Open an event to edit or delete it.
- On a text page, **Edit** opens the editor; **⋯** has the page history, the table of contents, "Links here", make home page and delete.
- **Admins**: add admins with a name, email and password, which you pass on yourself. Each admin can change their own name and password there.
- **Recently deleted**: restore deleted pages.
- The footer under every page is edited by clicking it. A contact address there is a good idea.

### 9. Your own domain (optional)

In the Cloudflare dashboard: Workers & Pages → your project → Custom domains → Set up a domain. If the domain's DNS is already on Cloudflare this is one click; otherwise follow the instructions it shows.

---

## Using it for something else

Nothing in the code is specific to one network. To make a different kind of site:

- Use any tabs and columns you like: a project list, a reading list, a directory of places. Each tab you link becomes a table with its own row pages.
- The map connects rows through shared values: every list column (type *Tags*, such as *Topics* or *Country*) links the rows that share a value, and list columns with the same name in different tabs share their values. A column of type *Link to another table* (for example a reading's *Authors*, pointing at People) links rows across tables, and so do `[[links]]` in long texts.
- Rename things, write your own home page and footer, and switch the language in Settings. To change the colours and fonts, edit the variables at the top of `public/style.css`.

---

## Updating the site

After changing the code, run `npm run deploy`.

To work on it locally: create a file `.dev.vars` with the three secrets from step 5 (as `NAME=value` lines), run `npx wrangler d1 execute mygroup --local --file schema.sql` once, then `npm run dev` and open http://localhost:8788. To test without the real sheet, `SHEET_BASE=http://127.0.0.1:PORT` in `.dev.vars` makes the site read tabs from a local server instead of docs.google.com.

## Backups

- The tables are in your Google Sheet, which keeps its own version history. File → Download gives a copy.
- Everything the site stores itself (pages, events, files, admins): `npx wrangler d1 export mygroup --remote --output backup.sql`. To restore into a fresh database: `npx wrangler d1 execute mygroup --remote --file backup.sql`.
- Cloudflare also keeps recent database history ("Time Travel", 7 days on the free plan): `npx wrangler d1 time-travel restore mygroup --timestamp=...`.

## How it's built

- `public/` the site in the browser: `app.js` (everything you see), `editor.js` (built from `editor/` with `npm run build:editor`), `graph.js` (the map), `i18n.js` (translations), `style.css`.
- `functions/` Cloudflare Pages Functions: `api/[[route]].js` is the whole API, `_middleware.js` adds page titles and the visitor password.
- `lib/` shared server code: `server.js` (sessions, passwords, loading the site), `sheets.js` (reading the Google Sheet), `i18n.js` (server texts).
- `schema.sql` the database (Cloudflare D1, which is SQLite): pages, menu sections, calendar events, files, admins and settings.
- `sheet/sheet-setup.gs` the optional Google Sheets helper script.
- `scripts/hash-password.mjs` makes the first admin's password hash.

## License

MIT (see `LICENSE`). Use it, change it, share it. No warranty (see above).
