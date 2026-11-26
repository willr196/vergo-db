'use strict';

/**
 * The blog page templates. Both outputs follow the shared public-page contract
 * that apps/api/scripts/validate-page-consistency.js enforces: standard meta,
 * canonical, the shared header and footer, a skip link and #main-content.
 *
 * The blog uses the same stylesheet, header and footer as the rest of the
 * public site (vergo-site.css, with vergo-blog.css on top). The <!--#head-->,
 * <!--#header--> and <!--#footer--> markers and the {{TOKENS}} are filled in
 * by the API as the page is served (apps/api/src/site/render.ts), exactly as
 * on every other public page, so the blog can never carry an old copy.
 *
 * If you change the shape of these pages, update docs/blog-implementation-brief.md.
 */

const { escapeHtml, renderBlocks, renderInline } = require('./markdown');

const ORIGIN = 'https://vergoltd.com';
const OG_IMAGE = `${ORIGIN}/images/og/blog.jpg`;
/** The square mark the homepage's organisation uses; a publisher logo, unlike the share banner. */
const LOGO = `${ORIGIN}/logo.png`;

/** The ids the homepage and About page give the company and its founder, so
 *  search engines read the blog as theirs rather than a namesake's. */
const ORG_ID = `${ORIGIN}/#organization`;
const FOUNDER_ID = `${ORIGIN}/about#founder`;

const AUTHOR = {
  name: 'Will Robb',
  role: 'Founder, VERGO Staffing',
  bio: 'Will Robb has spent 8 or more years in London hospitality, film and television production, and live music. He interviews every worker on the VERGO roster himself.',
  company: 'Vergo Ltd, company number 16627585, registered in England and Wales.',
};

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatDate(iso) {
  return DATE_FORMAT.format(new Date(`${iso}T00:00:00Z`));
}

function attr(value) {
  return escapeHtml(value);
}

const SITE_HEADER = '  <!--#header-->';

const SITE_FOOTER = '  <!--#footer-->';

function head({ title, description, route, ogType = 'website', noindex = false }) {
  const url = `${ORIGIN}${route}`;
  return `  <!--#head-->
  <title>${attr(title)}</title>
  <meta name="description" content="${attr(description)}">
${noindex ? '  <meta name="robots" content="noindex, nofollow">\n' : ''}  <meta property="og:title" content="${attr(title)}">
  <meta property="og:description" content="${attr(description)}">
  <meta property="og:image" content="${OG_IMAGE}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:url" content="${url}">
  <meta property="og:type" content="${ogType}">
  <meta property="og:site_name" content="VERGO Staffing">
  <meta property="og:locale" content="en_GB">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="canonical" href="${url}">
  <link rel="stylesheet" href="/vergo-blog.css">`;
}

function jsonLd(data) {
  // JSON-LD sits in a script tag, so the only escape that matters is </script
  // and the U+2028/2029 line separators.
  const json = JSON.stringify(data, null, 2).replace(
    /[<\u2028\u2029]/g,
    (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'),
  );
  return `  <script type="application/ld+json">\n${json}\n  </script>`;
}

function articleJsonLd(post) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: post.title,
    description: post.metaDescription,
    datePublished: post.published,
    dateModified: post.updated,
    inLanguage: 'en-GB',
    mainEntityOfPage: { '@type': 'WebPage', '@id': `${ORIGIN}${post.route}` },
    image: OG_IMAGE,
    author: authorJsonLd(),
    publisher: publisherJsonLd(),
  };
}

function authorJsonLd() {
  return {
    '@type': 'Person',
    '@id': FOUNDER_ID,
    name: AUTHOR.name,
    url: `${ORIGIN}/about`,
    jobTitle: 'Founder',
    worksFor: { '@id': ORG_ID },
  };
}

function publisherJsonLd() {
  return {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'VERGO Staffing',
    legalName: 'Vergo Ltd',
    url: ORIGIN,
    logo: { '@type': 'ImageObject', url: LOGO },
  };
}

function faqJsonLd(post) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: post.faq.map((entry) => ({
      '@type': 'Question',
      name: entry.question,
      acceptedAnswer: { '@type': 'Answer', text: entry.answer },
    })),
  };
}

function breadcrumbJsonLd(post) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: `${ORIGIN}/blog` },
      { '@type': 'ListItem', position: 3, name: post.title, item: `${ORIGIN}${post.route}` },
    ],
  };
}

function renderPost(post) {
  const summaryItems = post.inShort
    .map((bullet, index) => `          <li>${renderInline(bullet, `"In short" bullet ${index + 1}`)}</li>`)
    .join('\n');

  const body = renderBlocks(post.body);

  const faqItems = post.faq
    .map((entry) => {
      const answer = renderBlocks(entry.answerBlocks, { headingIds: false });
      return `      <div class="post-faq-item">
        <h3>${escapeHtml(entry.question)}</h3>
        ${answer}
      </div>`;
    })
    .join('\n');

  const structuredData = [
    jsonLd(articleJsonLd(post)),
    jsonLd(faqJsonLd(post)),
    jsonLd(breadcrumbJsonLd(post)),
  ].join('\n');

  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
${head({
    title: post.metaTitle,
    description: post.metaDescription,
    route: post.route,
    ogType: 'article',
    noindex: post.draft,
  })}
${structuredData}
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to main content</a>
${SITE_HEADER}

  <main id="main-content">
    <article class="post page-shell">
      <nav class="post-breadcrumb" aria-label="Breadcrumb">
        <a href="/">Home</a> <span aria-hidden="true">/</span> <a href="/blog">Blog</a>
      </nav>

      <header class="post-header">
        <span class="eyebrow">VERGO Staffing</span>
        <h1>${escapeHtml(post.title)}</h1>
        <p class="post-dates">
          Published <time datetime="${post.published}">${formatDate(post.published)}</time>.
          Last updated <time datetime="${post.updated}">${formatDate(post.updated)}</time>.
        </p>
      </header>

      <aside class="post-summary panel" aria-labelledby="in-short">
        <h2 id="in-short">In short</h2>
        <ul>
${summaryItems}
        </ul>
      </aside>

      <div class="post-body">
    ${body}
      </div>

      <section class="post-faq" aria-labelledby="faq">
        <h2 id="faq">Frequently asked questions</h2>
${faqItems}
      </section>

      <aside class="post-author panel" aria-labelledby="about-the-author">
        <h2 id="about-the-author">${escapeHtml(AUTHOR.name)}</h2>
        <p class="post-author-role">${escapeHtml(AUTHOR.role)}</p>
        <p>${escapeHtml(AUTHOR.bio)}</p>
        <p class="post-author-company">${escapeHtml(AUTHOR.company)}</p>
      </aside>

      <aside class="post-cta cta-panel" aria-labelledby="post-cta-heading">
        <h2 id="post-cta-heading">Need staff for an event?</h2>
        <p>Tell us the date, the venue and the roles. {{CONFIRMATION_PROMISE}}</p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="/hire/quote">Get a quote</a>
          <a class="btn btn-secondary" href="/hire">How we work</a>
        </div>
      </aside>
    </article>
  </main>

${SITE_FOOTER}
</body>
</html>
`;
}

const INDEX_DESCRIPTION = 'Plain, specific writing on what event staff cost in London, how staffing quotes compare, and how VERGO Staffing runs bookings. Written by the founder.';

function renderIndex(posts) {
  const cards = posts.length
    ? posts
      .map((post) => `        <article class="blog-card">
          <p class="post-card-date"><time datetime="${post.published}">${formatDate(post.published)}</time></p>
          <h2><a href="${post.route}">${escapeHtml(post.title)}</a></h2>
          <p>${escapeHtml(post.teaser)}</p>
          <p class="post-card-link"><a href="${post.route}">Read the post</a></p>
        </article>`)
      .join('\n')
    : `        <div class="empty-state">
          <p>The first posts are being written. In the meantime, the rates and terms are on <a href="/hire">the client page</a>.</p>
        </div>`;

  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'Blog',
    name: 'VERGO Staffing blog',
    url: `${ORIGIN}/blog`,
    inLanguage: 'en-GB',
    publisher: publisherJsonLd(),
    blogPost: posts.map((post) => ({
      '@type': 'BlogPosting',
      headline: post.title,
      url: `${ORIGIN}${post.route}`,
      datePublished: post.published,
      dateModified: post.updated,
      author: { '@type': 'Person', '@id': FOUNDER_ID, name: AUTHOR.name, url: `${ORIGIN}/about` },
    })),
  };

  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
${head({
    title: 'Event Staffing Costs and Guides | VERGO Staffing',
    description: INDEX_DESCRIPTION,
    route: '/blog',
    // An index with nothing on it is worse than no index. It stays out of the
    // sitemap and out of the results until the first post is published.
    noindex: posts.length === 0,
  })}
${jsonLd(itemList)}
${jsonLd({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: `${ORIGIN}/blog` },
    ],
  })}
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to main content</a>
${SITE_HEADER}

  <main id="main-content">
    <section class="page-hero">
      <div class="page-shell">
        <span class="eyebrow">Blog</span>
        <h1 class="post-index-title">What event staffing actually costs, and how it works</h1>
        <p class="lede">${escapeHtml(INDEX_DESCRIPTION)}</p>
      </div>
    </section>

    <section class="section-block">
      <div class="page-shell post-index-grid">
${cards}
      </div>
    </section>
  </main>

${SITE_FOOTER}
</body>
</html>
`;
}

module.exports = { AUTHOR, ORIGIN, formatDate, renderIndex, renderPost };
