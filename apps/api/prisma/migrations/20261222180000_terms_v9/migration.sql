-- Terms of business v9 (owner, 22 December 2026): the rates of the day, chefs and event
-- supervisors at £28/hr, and a deposit of 25% of the agreed total that counts towards it. Built
-- by src/site/termsVersion.ts; termsVersion.test.ts holds the JSON below to it. Production had
-- served v1 (July 2026) since versions 2 to 8 were never published. Earlier versions and the
-- bookings that recorded them are untouched. Running it twice changes nothing.

-- Payment terms, only where Admin > Site content still holds the old default: the deposit
-- counts towards the first booking's upfront payment, never on top of it.
UPDATE "SiteSetting" SET "value" = jsonb_set("value"::jsonb, '{paymentTerms}', to_jsonb('First booking paid upfront (the 25% deposit counts towards it), then invoices due within 14 days.'::text)), "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'terms' AND "value"::jsonb ->> 'paymentTerms' = 'First booking upfront, then invoices due within 14 days.';

INSERT INTO "TermsVersion" ("id", "createdAt", "version", "effectiveDate", "sections", "publishedAt")
VALUES ('terms_v9', CURRENT_TIMESTAMP, 'v9', '2026-12-22T00:00:00.000Z', '[{"key":"rates-and-charges","heading":"Rates and charges","items":["Standard: £21.00 per hour, per person, for waiting staff, bar staff, kitchen porters, runners, and hosts and front of house","Premium: £26.00 per hour, per person. 2+ years'' event experience. Silver service, cocktails, weddings, high-end corporate.","4-hour minimum charge per person, per booking","Time beyond the confirmed end is billed in 30-minute blocks","Hours worked after midnight are charged at +25%","Event managers: £32.00 per hour, per person","Baristas: £22.00 per hour, per person","Weddings booked 6 months or more ahead: 10% off waiting and bar staff. The booking date is the day we confirm it in writing","Chefs and cooks: £28.00 per hour, per person","Event supervisors: £28.00 per hour, per person","There are no booking fees or uniform charges"]},{"key":"changes-and-cancellation","heading":"Changes and cancellation","items":["Free 48h+ before. 10% within 48h, 25% within 24h."],"note":"These tiers apply to the booking as a whole. If you need to reduce staff numbers rather than cancel entirely, tell us as early as possible and we''ll agree a fair adjustment."},{"key":"payment","heading":"Payment","items":["A refundable deposit of 25% of the agreed total confirms your booking and goes towards the total"],"note":"First booking paid upfront (the 25% deposit counts towards it), then invoices due within 14 days."}]'::jsonb, CURRENT_TIMESTAMP)
ON CONFLICT ("version") DO NOTHING;
