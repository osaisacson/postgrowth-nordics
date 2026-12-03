-- Lets each admin turn change notifications on or off (My account).
ALTER TABLE admins ADD COLUMN notify INTEGER NOT NULL DEFAULT 0;
