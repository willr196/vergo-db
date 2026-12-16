/**
 * The terms a worker works on, in their words, for the staff area's
 * "Your pay and terms" (GET /api/v1/user/readiness, staff-overview.js).
 *
 * Every line comes from config or the Ops settings, never typed figures:
 *   - employment: SITE_TERMS, the PAYE line every page carries;
 *   - holiday pay: ON_COSTS.holidayAccrualRate. Staff rates are all in
 *     (ops/staffPay.ts), so the rate on a shift already includes it;
 *   - minimum hours: PRICING.minimumChargeHours, which floors the worker's
 *     pay as it does the client's charge (ops/staffPay.ts payHours). A role
 *     can set its own minimum, hence "usually";
 *   - pay day: Ops > Settings (payFrequency, payDayOfMonth);
 *   - lateness: the same rule /staff/shifts states.
 * The Key Information Document and the worker agreement are the full
 * terms; this is a summary that points to them.
 */

import { ON_COSTS, PRICING } from './pricing';
import { payDaysAround, type OpsSettings } from '../ops/settings';

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

export const PAY_FREQUENCY_WORDS: Record<OpsSettings['payFrequency'], string> = {
  weekly: 'weekly',
  fortnightly: 'every two weeks',
  four_weekly: 'every four weeks',
  monthly: 'monthly',
};

export interface StaffTerms {
  lines: Array<{ key: string; text: string }>;
  /** YYYY-MM-DD, when pay is monthly on a set day. */
  nextPayDay: string | null;
}

/** "Tue 29 Dec" from a YYYY-MM-DD. */
function shortDate(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export function staffTerms(settings: Pick<OpsSettings, 'payFrequency' | 'payDayOfMonth'>, today: string): StaffTerms {
  const holiday = Math.round(ON_COSTS.holidayAccrualRate * 10000) / 100;
  const hours = PRICING.minimumChargeHours;
  const hoursWord = NUMBER_WORDS[hours] ?? String(hours);
  const nextPayDay = settings.payFrequency === 'monthly' && settings.payDayOfMonth
    ? payDaysAround(today, settings.payDayOfMonth).next
    : null;
  const pay = nextPayDay
    ? `You are paid monthly. Your next pay day is ${shortDate(nextPayDay)}.`
    : `You are paid ${PAY_FREQUENCY_WORDS[settings.payFrequency]}.`;
  return {
    nextPayDay,
    lines: [
      { key: 'employment', text: 'You work with us as a casual worker, paid through PAYE, with payslips, holiday pay and a pension where it applies.' },
      { key: 'holiday', text: `The rate on each shift already includes your holiday pay (${holiday}%).` },
      { key: 'minimum', text: `A shift pays at least its minimum hours, usually ${hoursWord}, even if it is shorter.` },
      { key: 'pay', text: pay },
      { key: 'late', text: 'Running late or can’t make it? Tell us straight away. Late cancellations and no-shows affect the work we can offer you.' },
    ],
  };
}
