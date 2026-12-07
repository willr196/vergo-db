-- Website requests keep the form's details (location, times, theme, service
-- style...) as fields instead of folding them into the message text.
ALTER TABLE "Contact" ADD COLUMN IF NOT EXISTS "details" JSONB;
