-- Tables and calendars can sit inside a section in the menu. Pages and sections in the same place
-- share one order (sort), so they can be dragged among each other.
ALTER TABLE sections ADD COLUMN parent_id INTEGER;
