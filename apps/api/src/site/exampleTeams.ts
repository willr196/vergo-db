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
  /** "Seated meal", when the occasion's waiting staff depend on it. */
  styleLabel: string | null;
  /** The same guests with a buffet: its waiting staff, price and plan. Null when the food doesn't change the team or the price. */
  buffet: { team: string; price: string; href: string } | null;
  /** A buffet would need the same team at the same price (small weddings): said, so the choice is still shown. */
  sameForBuffet: boolean;
  /** The sum, line by line, and what it assumes: for the one example a page sets out in full. */
  worked: {
    lines: Array<{ text: string; amount: string }>;
    total: string;
    deposit: string | null;
    balance: string | null;
    assumptions: string[];
  };
}

const money = (n: number) => '£' + n.toFixed(2).replace(/\.00$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function exampleTeams(event: string, guestCounts: number[]): ExampleTeam[] {
  const cfg = siteConfig();
  const shift = cfg.planner.rules.typicalShift[event] || cfg.planner.rules.typicalShift['*'];
  return guestCounts.map((guests) => {
    const state = { ...engine.emptyState(), event, guests: { exact: guests }, need: 'right_team', start: shift.start, end: shift.end };
    const sheet = engine.buildSheet(state, cfg, calc, londonToday());
    const team = sheet.team as Array<{ key: string; count: number; label: string; one: string }>;
    const line = (t: { count: number; label: string; one: string }) => `${t.count} ${t.count === 1 ? t.one : t.label.toLowerCase()}`;
    const style = sheet.style ? cfg.planner.options.styles.find((s: { key: string }) => s.key === sheet.style.value) : null;
    let buffet: ExampleTeam['buffet'] = null;
    let sameForBuffet = false;
    if (sheet.style && sheet.style.value !== 'buffet') {
      const buffetState = { ...state, style: 'buffet' };
      const other = engine.buildSheet(buffetState, cfg, calc, londonToday());
      const waiting = (other.team as typeof team).find((t) => t.key === 'waiting');
      // Only where a buffet changes something: at 30 guests it's the same team and price.
      sameForBuffet = Boolean(waiting) && other.estimate.text === sheet.estimate.text;
      if (waiting && other.estimate.text !== sheet.estimate.text) buffet = { team: line(waiting), price: other.estimate.text, href: '/plan#' + engine.encodeState(buffetState) };
    }
    const billed = (Number(shift.end.slice(0, 2)) * 60 + Number(shift.end.slice(3)) - Number(shift.start.slice(0, 2)) * 60 - Number(shift.start.slice(3)) + 24 * 60) % (24 * 60) / 60;
    const priced = (sheet.team as Array<{ count: number; label: string; one: string; rate?: number; amount: number | null; pricing: string }>).filter((t) => t.amount !== null);
    const levelRate = sheet.level === 'premium' ? cfg.rates.premiumRate : cfg.rates.standardRate;
    const dep = sheet.estimate.deposit;
    const worked: ExampleTeam['worked'] = {
      lines: priced.map((t) => ({ text: `${line(t)} × ${billed} hours × ${money(t.rate || levelRate || 0)}/hr`, amount: money(t.amount as number) })),
      total: sheet.estimate.text,
      deposit: dep && !dep.deferred ? money(dep.deposit) : null,
      balance: dep && !dep.deferred ? money(dep.balance) : null,
      assumptions: [
        `${shift.start} to ${shift.end}, one shift for the whole team`,
        sheet.level === 'premium' ? 'Premium rate, as for every wedding' : 'Standard rate',
        style ? `${style.label.toLowerCase()}, one waiting staff per ${(cfg.planner.rules.ratios[event] || cfg.planner.rules.ratios['*']).waiting?.guestsPerStaff ?? ''} guests` : '',
        'no hours after midnight, no early-booking discount, no travel or extras',
        'staff only: food, drink, equipment and the venue are yours',
      ].filter(Boolean),
    };
    return {
      guests,
      team: team.map(line),
      people: team.reduce((n, t) => n + t.count, 0),
      price: sheet.estimate.text,
      hours: `${shift.start} to ${shift.end}`,
      href: '/plan#' + engine.encodeState(state),
      styleLabel: style ? style.label : null,
      buffet,
      sameForBuffet,
      worked,
    };
  });
}
