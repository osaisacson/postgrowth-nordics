-- Names shown as "Last edited by": admins have a display name, pages remember who saved them last,
-- and each table change records the name the editor typed (visitors) or the admin's name.
ALTER TABLE admins ADD COLUMN name TEXT;
ALTER TABLE pages ADD COLUMN updated_by TEXT;
ALTER TABLE row_changes ADD COLUMN editor_name TEXT;
