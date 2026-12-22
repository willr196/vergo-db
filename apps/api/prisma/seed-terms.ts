import { prisma } from '../src/prisma';
import { TERMS_VERSION, TERMS_EFFECTIVE_DATE, termsSections } from '../src/site/termsVersion';

async function main() {
  // Sections and version from src/site/termsVersion.ts (where the reasons are).
  const version = TERMS_VERSION;
  const effectiveDate = new Date(TERMS_EFFECTIVE_DATE);
  // Plain JSON for the column.
  const sections = JSON.parse(JSON.stringify(termsSections()));

  await prisma.termsVersion.upsert({
    where: { version },
    update: { effectiveDate, sections, publishedAt: new Date() },
    create: { version, effectiveDate, publishedAt: new Date(), sections },
  });

  console.log(`Seeded/updated TermsVersion ${version}.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
