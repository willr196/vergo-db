-- Which pages each review suits (Admin > Site content > Reviews): party pages, kitchen
-- and regular-staff pages, or everywhere else. No review's wording changes.
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS "forParties" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS "forKitchen" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS "forGeneral" BOOLEAN NOT NULL DEFAULT false;

-- The three approved reviews, as the owner placed them (27 Dec 2026).
UPDATE "Testimonial" SET "forParties" = true, "forGeneral" = true, "updatedAt" = CURRENT_TIMESTAMP WHERE "name" = 'Dan Barraclough';
UPDATE "Testimonial" SET "forParties" = true, "updatedAt" = CURRENT_TIMESTAMP WHERE "name" = 'Lorraine';
UPDATE "Testimonial" SET "forKitchen" = true, "updatedAt" = CURRENT_TIMESTAMP WHERE "name" = 'Jake' AND "context" = 'head chef';
