/**
 * China statutory holiday & makeup workday calendar (2025–2027, State Council schedules)
 * plus Monday-first 7-column monthly calendar grid generation.
 */

import type { ResolvedLocale } from "./i18n";

export type CnDayKind = "workday" | "weekend" | "holiday" | "makeup";

export interface CnCalendarDayInfo {
  /** ISO date string (`YYYY-MM-DD`). */
  iso: string;
  /** Day of month (`1..=31`). */
  dayNum: number;
  /** ISO weekday (`1 = Mon .. 7 = Sun`). */
  isoWeekday: number;
  /** Semantic scheduling kind under China's official calendar. */
  kind: CnDayKind;
  /** Whether this day counts as a required company workday (Mon–Fri non-holiday OR makeup weekend). */
  isRequiredWorkday: boolean;
  /** Localized holiday festival name when `kind === "holiday"` (e.g. `"国庆节"`, `"National Day"`). */
  holidayName?: string;
  /** Compact cell tag (e.g. `"元旦"`, `"休"`, `"班"`, `"Off"`, `"Work"`). */
  shortTag?: string;
}

interface HolidayEntry {
  zh: string;
  zhTw: string;
  en: string;
  /** Show festival short name on the primary holiday day instead of generic `"休"`. */
  isPrimary?: boolean;
}

function expandRange(
  startIso: string,
  endIso: string,
  zh: string,
  zhTw: string,
  en: string,
  primaryIso?: string,
): Array<[string, HolidayEntry]> {
  const out: Array<[string, HolidayEntry]> = [];
  const cur = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${endIso}T00:00:00Z`);
  const primary = primaryIso ?? startIso;
  while (cur <= end) {
    const iso = cur.toISOString().slice(0, 10);
    out.push([iso, { zh, zhTw, en, isPrimary: iso === primary }]);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** Official China State Council statutory holidays (2025–2027). */
const CN_HOLIDAYS: Record<string, HolidayEntry> = Object.fromEntries([
  // --- 2025 (国办发明电〔2024〕12号) ---
  ...expandRange("2025-01-01", "2025-01-01", "元旦", "元旦", "New Year"),
  ...expandRange("2025-01-28", "2025-02-04", "春节", "春節", "CNY", "2025-01-29"),
  ...expandRange("2025-04-04", "2025-04-06", "清明", "清明", "Qingming"),
  ...expandRange("2025-05-01", "2025-05-05", "劳动节", "勞動節", "Labor Day"),
  ...expandRange("2025-05-31", "2025-06-02", "端午", "端午", "Dragon Boat"),
  ...expandRange("2025-10-01", "2025-10-08", "国庆", "國慶", "National Day"),

  // --- 2026 (国办发明电〔2025〕7号) ---
  ...expandRange("2026-01-01", "2026-01-03", "元旦", "元旦", "New Year"),
  ...expandRange("2026-02-15", "2026-02-23", "春节", "春節", "CNY", "2026-02-17"),
  ...expandRange("2026-04-04", "2026-04-06", "清明", "清明", "Qingming", "2026-04-05"),
  ...expandRange("2026-05-01", "2026-05-05", "劳动节", "勞動節", "Labor Day"),
  ...expandRange("2026-06-19", "2026-06-21", "端午", "端午", "Dragon Boat"),
  ...expandRange("2026-09-25", "2026-09-27", "中秋", "中秋", "Mid-Autumn"),
  ...expandRange("2026-10-01", "2026-10-07", "国庆", "國慶", "National Day"),

  // --- 2027 (Standard statutory anchors) ---
  ...expandRange("2027-01-01", "2027-01-03", "元旦", "元旦", "New Year"),
  ...expandRange("2027-02-05", "2027-02-11", "春节", "春節", "CNY", "2027-02-06"),
  ...expandRange("2027-04-03", "2027-04-05", "清明", "清明", "Qingming", "2027-04-05"),
  ...expandRange("2027-05-01", "2027-05-05", "劳动节", "勞動節", "Labor Day"),
  ...expandRange("2027-06-09", "2027-06-11", "端午", "端午", "Dragon Boat"),
  ...expandRange("2027-09-15", "2027-09-17", "中秋", "中秋", "Mid-Autumn"),
  ...expandRange("2027-10-01", "2027-10-07", "国庆", "國慶", "National Day"),
]);

/** Official China weekend makeup workdays (调休补班, 2025–2027). */
const CN_MAKEUP_WORKDAYS = new Set<string>([
  // 2025
  "2025-01-26",
  "2025-02-08",
  "2025-04-27",
  "2025-09-28",
  "2025-10-11",
  // 2026
  "2026-01-04",
  "2026-02-14",
  "2026-02-28",
  "2026-05-09",
  "2026-09-20",
  "2026-10-10",
  // 2027
  "2027-02-14",
  "2027-09-26",
  "2027-10-09",
]);

/** Returns ISO weekday (`1 = Monday .. 7 = Sunday`) for `YYYY-MM-DD`. */
export function isoWeekdayOf(iso: string): number {
  const dt = new Date(`${iso}T00:00:00Z`);
  const d = dt.getUTCDay();
  return d === 0 ? 7 : d;
}

/** Returns China statutory calendar metadata for a single `YYYY-MM-DD` date. */
export function getCnDayInfo(iso: string, loc: ResolvedLocale): CnCalendarDayInfo {
  const dayNum = Number(iso.slice(8, 10));
  const isoWeekday = isoWeekdayOf(iso);
  const holiday = CN_HOLIDAYS[iso];

  if (holiday) {
    const fullName =
      loc === "en" ? holiday.en : loc === "zh-TW" ? holiday.zhTw : holiday.zh;
    const shortTag =
      loc === "en"
        ? holiday.isPrimary
          ? holiday.en === "National Day"
            ? "Nat'l"
            : holiday.en === "Dragon Boat"
              ? "D.Boat"
              : holiday.en === "Mid-Autumn"
                ? "Autumn"
                : holiday.en === "Labor Day"
                  ? "Labor"
                  : holiday.en === "New Year"
                    ? "New Yr"
                    : holiday.en
          : "Off"
        : holiday.isPrimary
          ? loc === "zh-TW"
            ? holiday.zhTw
            : holiday.zh
          : "休";

    return {
      iso,
      dayNum,
      isoWeekday,
      kind: "holiday",
      isRequiredWorkday: false,
      holidayName: fullName,
      shortTag,
    };
  }

  if (CN_MAKEUP_WORKDAYS.has(iso)) {
    return {
      iso,
      dayNum,
      isoWeekday,
      kind: "makeup",
      isRequiredWorkday: true,
      shortTag: loc === "en" ? "Work" : "班",
    };
  }

  if (isoWeekday >= 6) {
    return {
      iso,
      dayNum,
      isoWeekday,
      kind: "weekend",
      isRequiredWorkday: false,
    };
  }

  return {
    iso,
    dayNum,
    isoWeekday,
    kind: "workday",
    isRequiredWorkday: true,
  };
}

/** Localized Monday-first 7-column weekday headers. */
export function getMondayFirstWeekdayHeaders(loc: ResolvedLocale): string[] {
  if (loc === "en") return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  return ["一", "二", "三", "四", "五", "六", "日"];
}

export interface CalendarWeekCell {
  /** Stable slot key for `<Each>`. */
  key: string;
  /** `null` for leading/trailing padding slots outside the current month. */
  day: CnCalendarDayInfo | null;
}

/**
 * Builds Monday-first week rows (each row has exactly 7 cells) for `YYYY-MM`.
 */
export function buildMonthCalendarWeeks(
  ym: string,
  loc: ResolvedLocale,
): {
  weeks: CalendarWeekCell[][];
  days: CnCalendarDayInfo[];
} {
  const year = Number(ym.slice(0, 4));
  const month = Number(ym.slice(5, 7));
  const daysCount = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const days: CnCalendarDayInfo[] = [];
  for (let d = 1; d <= daysCount; d++) {
    const iso = `${ym}-${String(d).padStart(2, "0")}`;
    days.push(getCnDayInfo(iso, loc));
  }

  const firstWeekday = days[0]?.isoWeekday ?? 1;
  const leadingPad = firstWeekday - 1;
  const flat: CalendarWeekCell[] = [];

  for (let i = 0; i < leadingPad; i++) {
    flat.push({ key: `pad-start-${ym}-${i}`, day: null });
  }
  for (const day of days) {
    flat.push({ key: day.iso, day });
  }
  let tailIdx = 0;
  while (flat.length % 7 !== 0) {
    flat.push({ key: `pad-end-${ym}-${tailIdx++}`, day: null });
  }

  const weeks: CalendarWeekCell[][] = [];
  for (let i = 0; i < flat.length; i += 7) {
    weeks.push(flat.slice(i, i + 7));
  }

  return { weeks, days };
}
