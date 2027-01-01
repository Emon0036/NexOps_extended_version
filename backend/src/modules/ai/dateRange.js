/**
 * Natural-language date range & period comparison parser in Asia/Dhaka (UTC+6).
 * Deterministic and timezone-safe; supports English, Bangla, and Banglish phrasing.
 */

const DHAKA_OFFSET_MS = 6 * 3600_000;
const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;

export const DEFAULT_TIMEZONE = 'Asia/Dhaka';

function dhakaNow(now = new Date()) {
  return new Date(now.getTime() + DHAKA_OFFSET_MS);
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function addDays(iso, delta) {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return isoDate(d);
}

function daysBetween(from, to) {
  return (
    Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS) +
    1
  );
}

function startOfWeekMonday(iso) {
  const d = new Date(`${iso}T00:00:00.000Z`);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const offset = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + offset);
  return isoDate(d);
}

function startOfMonth(iso) {
  return `${iso.slice(0, 7)}-01`;
}

function endOfPreviousMonth(iso) {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00.000Z`);
  d.setUTCDate(0);
  return isoDate(d);
}

function startOfPreviousMonth(iso) {
  const endPrev = endOfPreviousMonth(iso);
  return `${endPrev.slice(0, 7)}-01`;
}

/**
 * Computes the matching prior period for comparison (same length immediately before,
 * or exact previous calendar month when comparing full/MTD months).
 */
export function previousPeriod(range, label = '') {
  if (label === 'this_month') {
    const prevStart = startOfPreviousMonth(range.from);
    const prevEnd = endOfPreviousMonth(range.from);
    return { from: prevStart, to: prevEnd, label: 'last_month' };
  }
  if (label === 'this_week') {
    return { from: addDays(range.from, -7), to: addDays(range.from, -1), label: 'last_week' };
  }
  const span = daysBetween(range.from, range.to);
  const to = addDays(range.from, -1);
  const from = addDays(to, -(span - 1));
  return { from, to, label: 'previous_period' };
}

/**
 * Parses explicit or natural-language date ranges from a question + optional explicit from/to.
 * @param {string} question
 * @param {{ from?: string, to?: string, now?: Date, defaultWindow?: 'today' | 'last_30_days' }} [opts]
 * @returns {{ from: string, to: string, label: string, compareWith: { from: string, to: string, label: string } | null, timezone: string }}
 */
export function parseDateRange(question = '', opts = {}) {
  const today = isoDate(dhakaNow(opts.now ?? new Date()));
  const text = String(question ?? '').toLowerCase();
  const wantsCompare =
    /\b(compare|vs\.?|versus|than last|over last|previous|tulona|তুলনা|আগের)\b/u.test(text);

  // 1. Explicit ISO dates in question take priority
  const explicitDates = text.match(/\b20\d{2}-\d{2}-\d{2}\b/g);
  if (explicitDates && explicitDates.length >= 2) {
    const [a, b] =
      explicitDates[0] <= explicitDates[1]
        ? [explicitDates[0], explicitDates[1]]
        : [explicitDates[1], explicitDates[0]];
    const clampedTo = daysBetween(a, b) > MAX_RANGE_DAYS ? addDays(a, MAX_RANGE_DAYS - 1) : b;
    const range = { from: a, to: clampedTo, label: 'custom', timezone: DEFAULT_TIMEZONE };
    return { ...range, compareWith: wantsCompare ? previousPeriod(range, 'custom') : null };
  }
  if (explicitDates && explicitDates.length === 1) {
    const d = explicitDates[0];
    const range = { from: d, to: d, label: 'custom_day', timezone: DEFAULT_TIMEZONE };
    return { ...range, compareWith: wantsCompare ? previousPeriod(range, 'custom_day') : null };
  }

  // 2. Explicit UI date pickers if no date phrase in question
  const hasNaturalPhrase =
    /\b(today|yesterday|this week|last week|this month|last month|this year|last year|last \d+ days?|past \d+ days?)\b/u.test(
      text,
    ) ||
    /(আজ|গতকাল|এই সপ্তাহ|গত সপ্তাহ|এই মাস|গত মাস|এই বছর|গত \d+ দিন|aaj|ajke|gotokal|ei mash|goto mash|ei soptaho|goto soptaho)/u.test(
      text,
    );

  if (!hasNaturalPhrase && opts.from && opts.to) {
    const from = opts.from <= opts.to ? opts.from : opts.to;
    const to = opts.from <= opts.to ? opts.to : opts.from;
    const clampedTo =
      daysBetween(from, to) > MAX_RANGE_DAYS ? addDays(from, MAX_RANGE_DAYS - 1) : to;
    const range = { from, to: clampedTo, label: 'selected', timezone: DEFAULT_TIMEZONE };
    return { ...range, compareWith: wantsCompare ? previousPeriod(range, 'selected') : null };
  }

  // 3. Natural-language period detection (EN / BN / Banglish)
  let from = today;
  let to = today;
  let label = 'today';

  const lastNDays =
    text.match(/\b(?:last|past)\s+(\d{1,3})\s+days?\b/) ||
    text.match(/(?:গত|goto)\s*(\d{1,3})\s*(?:দিন|din)/u);

  if (/\b(yesterday|gotokal)\b/u.test(text) || /গতকাল/u.test(text)) {
    const y = addDays(today, -1);
    from = y;
    to = y;
    label = 'yesterday';
  } else if (lastNDays) {
    const n = Math.max(1, Math.min(365, Number(lastNDays[1])));
    from = addDays(today, -(n - 1));
    to = today;
    label = `last_${n}_days`;
  } else if (
    /\b(this week|ei soptaho)\b/u.test(text) ||
    /এই সপ্তাহ/u.test(text) ||
    (wantsCompare && /\bweek\b/u.test(text))
  ) {
    from = startOfWeekMonday(today);
    to = today;
    label = 'this_week';
  } else if (/\b(last week|goto soptaho|previous week)\b/u.test(text) || /গত সপ্তাহ/u.test(text)) {
    const thisMon = startOfWeekMonday(today);
    from = addDays(thisMon, -7);
    to = addDays(thisMon, -1);
    label = 'last_week';
  } else if (
    /\b(this month|ei mash)\b/u.test(text) ||
    /এই মাস/u.test(text) ||
    (wantsCompare && /\bmonth\b/u.test(text))
  ) {
    from = startOfMonth(today);
    to = today;
    label = 'this_month';
  } else if (/\b(last month|goto mash|previous month)\b/u.test(text) || /গত মাস/u.test(text)) {
    from = startOfPreviousMonth(today);
    to = endOfPreviousMonth(today);
    label = 'last_month';
  } else if (/\b(this year|ei bochor)\b/u.test(text) || /এই বছর/u.test(text)) {
    from = `${today.slice(0, 4)}-01-01`;
    to = today;
    label = 'this_year';
  } else if (/\b(today|aaj|ajke)\b/u.test(text) || /আজ/u.test(text)) {
    from = today;
    to = today;
    label = 'today';
  } else if (opts.defaultWindow === 'last_30_days') {
    from = addDays(today, -29);
    to = today;
    label = 'last_30_days';
  }

  const range = { from, to, label, timezone: DEFAULT_TIMEZONE };
  let compareWith = null;
  if (wantsCompare) {
    compareWith = previousPeriod(range, label);
  }
  return { ...range, compareWith };
}
