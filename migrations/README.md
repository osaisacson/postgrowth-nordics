# Migrations

`schema.sql` always holds the full, current schema. When a later version adds tables or columns,
the change is also added here as a numbered file, so an existing site can be upgraded with:

    npx wrangler d1 execute <db-name> --remote --file migrations/<file>.sql

`0001_from_postgrowthsverige.sql` upgrades a database created by the original Post-growth Sverige site.

`0003_admin_notify.sql` adds the per-admin "email me about changes" switch.
