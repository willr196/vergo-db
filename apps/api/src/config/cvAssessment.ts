// The parameters for ranking CVs by experience. Claude reads each CV and rates
// it 0-5 on every dimension below, against the anchors written here; the
// server turns those ratings into a 0-100 score with these weights. Change a
// weight and the scores change on the next run ("Re-assess all" in Pipeline);
// change a description or an anchor and it changes what Claude looks for.
//
// The weights add up to 100. Keep every dimension about evidence of the work:
// nothing here may reward or penalise age, gender, nationality, ethnicity,
// religion, disability, family or gaps between jobs (Equality Act 2010).

export type CvDimension = {
  key: string;
  label: string;
  weight: number;
  /** What Claude is rating, in one line. */
  description: string;
  /** What 0, 3 and 5 look like, so the ratings mean the same across CVs. */
  anchors: { 0: string; 3: string; 5: string };
};

export const CV_DIMENSIONS: CvDimension[] = [
  {
    key: 'roleExperience',
    label: 'Experience in the roles applied for',
    weight: 30,
    description: 'Hands-on time doing the roles this person applied for (or the same job under another name: waiter/server, bartender/mixologist, KP/kitchen assistant).',
    anchors: {
      0: 'No sign of having done these roles.',
      3: 'Around two years doing them, or several shorter spells, with real duties described.',
      5: 'Five years or more doing them, clearly described, at a good standard.'
    }
  },
  {
    key: 'eventsExperience',
    label: 'Events and hospitality',
    weight: 20,
    description: 'Work at events rather than one fixed venue: corporate dinners, weddings, conferences, festivals, sport, banqueting, agency or catering-company shifts, high-volume service.',
    anchors: {
      0: 'No events or hospitality work.',
      3: 'Some events or agency work alongside venue work.',
      5: 'Extensive events work across several kinds of event, including large or high-volume ones.'
    }
  },
  {
    key: 'venueCalibre',
    label: 'Venue and service standard',
    weight: 15,
    description: 'The standard of the places worked: five-star hotels, fine dining, premium caterers, private members\' clubs, well-known venues; silver service and similar formal service.',
    anchors: {
      0: 'Nothing to judge the standard by.',
      3: 'Good mid-market venues, or one premium place.',
      5: 'Several premium or luxury venues, or formal service at a high level.'
    }
  },
  {
    key: 'recency',
    label: 'Recent work',
    weight: 10,
    description: 'How recently they last did relevant work, judged from the dates on the CV against today\'s date.',
    anchors: {
      0: 'No dates, or relevant work more than five years ago.',
      3: 'Relevant work within the last two years.',
      5: 'Doing relevant work now or within the last six months.'
    }
  },
  {
    key: 'leadership',
    label: 'Supervising and training',
    weight: 10,
    description: 'Running a section, a bar or a team: supervisor, head waiter, head bartender, captain, team leader, training new starters.',
    anchors: {
      0: 'No supervising.',
      3: 'Some: shift lead, training new starters, running a section.',
      5: 'Managed a team or a bar or floor on large events.'
    }
  },
  {
    key: 'qualifications',
    label: 'Relevant qualifications',
    weight: 10,
    description: 'Certificates that matter for the work: Personal Licence (APLH), Food Hygiene Level 2 or 3, allergen awareness, SIA licence, first aid, WSET, barista or cocktail training, Challenge 25 training.',
    anchors: {
      0: 'None mentioned.',
      3: 'One or two relevant certificates.',
      5: 'Several, including one that a role needs (Personal Licence for bar, SIA for security, Food Hygiene for kitchen).'
    }
  },
  {
    key: 'evidence',
    label: 'Clear, checkable CV',
    weight: 5,
    description: 'How specific the CV is about the work: named employers or venues, dates, duties. Not about writing style, spelling or layout.',
    anchors: {
      0: 'Vague: no employers, dates or duties.',
      3: 'Mostly specific, with some gaps in detail.',
      5: 'Every job named, dated and described.'
    }
  }
];

// Screening (Inbox > Screening): Claude checks each CV against these and
// flags the ones to reject. Nobody is rejected until a person confirms it.
// `unreadable` is set by the server (a file it can't open, or not a CV); Claude
// answers the other three, true or false, with a reason.
export type CvFlag = { code: string; label: string; rule?: string };

export const CV_FLAGS: CvFlag[] = [
  { code: 'unreadable', label: 'Not a CV or can\'t be read' },
  {
    code: 'noRelevantExperience',
    label: 'No relevant experience',
    rule: 'True when the CV shows no work at all in hospitality, events, catering, bars, kitchens, cleaning, security, retail or other customer-facing jobs. Any such work, even a few months, part-time, seasonal or volunteering, makes it false.'
  },
  {
    code: 'tooVague',
    label: 'Too vague to check',
    rule: 'True when no job on the CV names an employer or venue and none gives dates or duties: nothing could be checked. False if at least one job is specific.'
  },
  {
    code: 'poorPresentation',
    label: 'Poor presentation',
    rule: 'True when the CV is a joke, rude or offensive, a few lines with no real content, or so disorganised the work history can\'t be followed. A few spelling or grammar mistakes, English as a second language, or a plain layout never make it true.'
  }
];

/** Score bands, lowest first. A score at or above `min` gets the label. */
export const CV_LEVELS: Array<{ min: number; label: string }> = [
  { min: 0, label: 'New' },
  { min: 25, label: 'Some' },
  { min: 50, label: 'Experienced' },
  { min: 75, label: 'Senior' }
];

/** The model that reads the CVs, and how hard it thinks (low | medium | high). */
export const CV_MODEL = 'claude-opus-5-5';
export const CV_EFFORT = 'medium' as const;

/** How many CVs are read at once, so a backfill doesn't trip rate limits. */
export const CV_CONCURRENCY = 3;

/** A PENDING row older than this was cut off by a restart and may be retried. */
export const CV_STALE_PENDING_MS = 15 * 60 * 1000;

/** The 0-100 score for a set of 0-5 ratings. Missing dimensions count as 0. */
export function scoreFromRatings(ratings: Record<string, { rating: number } | undefined>): number {
  const totalWeight = CV_DIMENSIONS.reduce((sum, d) => sum + d.weight, 0) || 1;
  const earned = CV_DIMENSIONS.reduce((sum, d) => {
    const raw = Number(ratings[d.key]?.rating ?? 0);
    const rating = Number.isFinite(raw) ? Math.min(5, Math.max(0, raw)) : 0;
    return sum + (rating / 5) * d.weight;
  }, 0);
  return Math.round((earned / totalWeight) * 100);
}

/**
 * The score for one role: the same sum, with "Experience in the roles applied
 * for" swapped for Claude's 0-5 rating of this role alone. So a bartender who
 * also ticked kitchen porter scores high for bar and low for kitchen, while
 * events work, venues, recency and the rest count the same for both.
 */
export function roleScoreFromRatings(ratings: Record<string, { rating: number } | undefined>, roleRating: number): number {
  return scoreFromRatings({ ...ratings, roleExperience: { rating: roleRating } });
}

export function levelForScore(score: number): string {
  let label = CV_LEVELS[0].label;
  for (const band of CV_LEVELS) if (score >= band.min) label = band.label;
  return label;
}
