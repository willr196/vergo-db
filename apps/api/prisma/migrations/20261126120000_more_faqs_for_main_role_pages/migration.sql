-- Three more FAQs on each of the four main role pages (26 November 2026). The
-- owner chose folded FAQs for search depth: answers stay closed, so the pages
-- still scan in 30 seconds, and these four carry six instead of three
-- (src/__tests__/site-consistency.test.ts). Each is appended after whatever
-- the page holds now, so an edit made in the admin stands. Only on a page that
-- already has FAQ rows (before the import, the import brings these from
-- src/site/defaults-faqs.json itself), and a question already on the page is
-- skipped, so running it twice changes nothing.

INSERT INTO "Faq" ("id", "pageKey", "question", "answer", "order", "published", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, v."pageKey", v."question", v."answer",
       (SELECT COALESCE(MAX(f."order"), -1) FROM "Faq" f WHERE f."pageKey" = v."pageKey") + v."step",
       true, now(), now()
FROM (VALUES
  ('hire/waiting-staff', 'Can you provide silver service staff?', 'Yes, ask for Premium: {{PREMIUM_DEFINITION}}', 1),
  ('hire/waiting-staff', 'What will the staff wear?', 'Your dress code. Send it with the brief and they arrive dressed for it.', 2),
  ('hire/waiting-staff', 'Are your staff employed or self-employed?', '{{EMPLOYMENT_SHORT}}', 3),
  ('hire/bar-staff', 'Do you have experienced cocktail bartenders?', 'Yes, ask for Premium: {{PREMIUM_DEFINITION}}', 1),
  ('hire/bar-staff', 'Can you run the whole bar, drinks included?', 'Yes, as a <a href="/book-an-event">full event</a>: the drinks through a bar partner we trust, staffed by us.', 2),
  ('hire/bar-staff', 'Are your bar staff employed or self-employed?', '{{EMPLOYMENT_SHORT}}', 3),
  ('hire/kitchen-porters', 'Can you send chefs as well?', 'Yes. Chefs and kitchen porters go on the same booking: see <a href="/hire/event-chefs">event chefs</a>.', 1),
  ('hire/kitchen-porters', 'Do you staff production kitchens?', 'Yes, for caterers feeding cast and crew on film and TV shoots. See <a href="/hire/production-catering">production catering</a>.', 2),
  ('hire/kitchen-porters', 'Do you cover Birmingham?', 'Yes: see <a href="/birmingham">event staff in Birmingham</a>.', 3),
  ('hire/weddings', 'Can you do the food and bar as well?', 'Yes, as a <a href="/book-an-event">full event</a>: food and bar through caterers and bar partners we trust, staffed by us.', 1),
  ('hire/weddings', 'Can we have more experienced staff on the day?', 'Yes, ask for Premium: {{PREMIUM_DEFINITION}}', 2),
  ('hire/weddings', 'What will the staff wear?', 'Whatever suits the day. Send your dress code with the brief and they arrive dressed for it.', 3)
) AS v("pageKey", "question", "answer", "step")
WHERE EXISTS (SELECT 1 FROM "Faq" f WHERE f."pageKey" = v."pageKey")
  AND NOT EXISTS (SELECT 1 FROM "Faq" f WHERE f."pageKey" = v."pageKey" AND f."question" = v."question");
