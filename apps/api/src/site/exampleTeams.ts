/**
 * Example teams for a page ("100 guests: 9 waiting staff, 2 bar staff..."),
 * worked by the planner itself: the same engine, ratios (config/planner-rules.ts)
 * and rate card a visitor gets, so a page can't show a team or a price the
 * planner wouldn't. Each one links to that plan, ready to change.
 */
import path from 'node:path';
import { londonToday } from '../config/planner-rules';
import { siteConfig } from './siteConfig';

const script = (name: string) => path.join(process.cwd(), 'public', 'pages', 'js', name);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const engine = require(script('planner-engine.js'));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const calc = require(script('quote-calc.js'));

export interface ExampleTeam {
  guests: number;
  /** "9 waiting staff", one per role. */
  team: string[];
  people: number;
  /** "£2,920", at the rate card's prices. */
  price: string;
  /** "15:00 to 23:00", the shift it's priced for. */
  hours: string;
  /** The same plan, open in the planner. */
  href: string;
}

export function exampleTeams(event: string, guestCounts: number[]): ExampleTeam[] {
  const cfg = siteConfig();
  const shift = cfg.planner.rules.typicalShift[event] || cfg.planner.rules.typicalShift['*'];
  return guestCounts.map((guests) => {
    const state = { ...engine.emptyState(), event, guests: { exact: guests }, need: 'right_team', start: shift.start, end: shift.end };
    const sheet = engine.buildSheet(state, cfg, calc, londonToday());
    const team = sheet.team as Array<{ count: number; label: string; one: string }>;
    return {
      guests,
      team: team.map((t) => `${t.count} ${t.count === 1 ? t.one : t.label.toLowerCase()}`),
      people: team.reduce((n, t) => n + t.count, 0),
      price: sheet.estimate.text,
      hours: `${shift.start} to ${shift.end}`,
      href: '/plan#' + engine.encodeState(state),
    };
  });
}
