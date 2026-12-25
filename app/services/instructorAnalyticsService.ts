import { and, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "~/db";
import { COUNTRIES, getTierForCountry, PPP_TIERS } from "~/lib/ppp";
import { courses, enrollments, purchases } from "~/db/schema";

// ─── Instructor Analytics Service ───
// Read-only aggregates for the instructor dashboard. Every query is scoped to
// courses owned by the viewing instructor (all statuses). All period
// boundaries are UTC calendar days.

export const DASHBOARD_RANGES = ["7d", "30d", "90d", "all"] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];
export const DEFAULT_RANGE: DashboardRange = "30d";

const RANGE_DAYS: Record<Exclude<DashboardRange, "all">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

const DAY_MS = 86_400_000;

export interface DashboardFilters {
  range: DashboardRange;
  courseId: number | null;
}

export interface KpiValue {
  current: number;
  previous: number | null;
  /** Percentage change vs the previous period; null when it can't be computed. */
  changePercent: number | null;
}

export interface InstructorKpis {
  revenue: KpiValue;
  sales: KpiValue;
  enrollments: KpiValue;
}

export interface InstructorCourseOption {
  id: number;
  title: string;
  status: string;
}

export interface RevenuePoint {
  /** UTC calendar date (YYYY-MM-DD) the bucket starts on. */
  date: string;
  revenue: number;
  sales: number;
}

export interface RevenueSeries {
  bucket: "day" | "week";
  points: RevenuePoint[];
}

export interface TierBreakdownRow {
  /** null groups purchases with no recorded country. */
  tier: number | null;
  label: string;
  sales: number;
  revenue: number;
}

export interface CountryBreakdownRow {
  /** null groups purchases with no recorded country. */
  country: string | null;
  name: string;
  sales: number;
  revenue: number;
}

export interface SalesBreakdown {
  totalSales: number;
  byTier: TierBreakdownRow[];
  byCountry: CountryBreakdownRow[];
}

export interface InstructorDashboard {
  filters: DashboardFilters;
  courses: InstructorCourseOption[];
  kpis: InstructorKpis;
  revenueSeries: RevenueSeries;
  breakdown: SalesBreakdown;
}

export function parseRange(value: string | null | undefined): DashboardRange {
  return (DASHBOARD_RANGES as readonly string[]).includes(value ?? "")
    ? (value as DashboardRange)
    : DEFAULT_RANGE;
}

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Current period = the last N UTC calendar days including today; previous
 * period = the N days immediately before it. Both are [start, end).
 */
function getPeriods(range: DashboardRange, now: Date) {
  const tomorrow = startOfUtcDay(now) + DAY_MS;

  if (range === "all") {
    return { currentStart: null, currentEnd: null, previousStart: null };
  }

  const length = RANGE_DAYS[range] * DAY_MS;
  const currentStart = tomorrow - length;
  return {
    currentStart: new Date(currentStart).toISOString(),
    currentEnd: new Date(tomorrow).toISOString(),
    previousStart: new Date(currentStart - length).toISOString(),
  };
}

function changePercent(current: number, previous: number | null) {
  if (previous === null || previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

function toKpi(current: number, previous: number | null): KpiValue {
  return { current, previous, changePercent: changePercent(current, previous) };
}

export function getInstructorCourses(
  instructorId: number
): InstructorCourseOption[] {
  return db
    .select({ id: courses.id, title: courses.title, status: courses.status })
    .from(courses)
    .where(eq(courses.instructorId, instructorId))
    .orderBy(courses.title)
    .all();
}

function parseCourseId(
  value: string | null | undefined,
  owned: InstructorCourseOption[]
): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return owned.some((course) => course.id === id) ? id : null;
}

/** Sums `value` over rows whose timestamp is in [start, end), or all rows when unbounded. */
function periodSum(
  column: ReturnType<typeof sql>,
  value: ReturnType<typeof sql>,
  start: string | null,
  end: string | null
) {
  if (start === null || end === null) return sql`coalesce(sum(${value}), 0)`;
  return sql`coalesce(sum(case when ${column} >= ${start} and ${column} < ${end} then ${value} else 0 end), 0)`;
}

function previousSum(
  column: ReturnType<typeof sql>,
  value: ReturnType<typeof sql>,
  previousStart: string | null,
  currentStart: string | null
) {
  if (previousStart === null || currentStart === null) return sql`0`;
  return sql`coalesce(sum(case when ${column} >= ${previousStart} and ${column} < ${currentStart} then ${value} else 0 end), 0)`;
}

function getKpis(
  instructorId: number,
  courseId: number | null,
  range: DashboardRange,
  now: Date
): InstructorKpis {
  const { currentStart, currentEnd, previousStart } = getPeriods(range, now);
  const isAllTime = range === "all";
  const courseScope = and(
    eq(courses.instructorId, instructorId),
    courseId === null ? undefined : eq(courses.id, courseId)
  );

  const purchaseAt = sql`${purchases.createdAt}`;
  const amount = sql`${purchases.amountPaid}`;
  const one = sql`1`;

  const purchaseRow = db
    .select({
      revenue: periodSum(purchaseAt, amount, currentStart, currentEnd),
      previousRevenue: previousSum(
        purchaseAt,
        amount,
        previousStart,
        currentStart
      ),
      sales: periodSum(purchaseAt, one, currentStart, currentEnd),
      previousSales: previousSum(purchaseAt, one, previousStart, currentStart),
    })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(courseScope)
    .get();

  const enrolledAt = sql`${enrollments.enrolledAt}`;
  const enrollmentRow = db
    .select({
      current: periodSum(enrolledAt, one, currentStart, currentEnd),
      previous: previousSum(enrolledAt, one, previousStart, currentStart),
    })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(courseScope)
    .get();

  const prev = (value: unknown) => (isAllTime ? null : Number(value ?? 0));

  return {
    revenue: toKpi(
      Number(purchaseRow?.revenue ?? 0),
      prev(purchaseRow?.previousRevenue)
    ),
    sales: toKpi(
      Number(purchaseRow?.sales ?? 0),
      prev(purchaseRow?.previousSales)
    ),
    enrollments: toKpi(
      Number(enrollmentRow?.current ?? 0),
      prev(enrollmentRow?.previous)
    ),
  };
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Purchases of the instructor's courses (optionally one course) within the current period. */
function purchaseScope(
  instructorId: number,
  courseId: number | null,
  currentStart: string | null,
  currentEnd: string | null
) {
  return and(
    eq(courses.instructorId, instructorId),
    courseId === null ? undefined : eq(courses.id, courseId),
    currentStart === null || currentEnd === null
      ? undefined
      : and(
          gte(purchases.createdAt, currentStart),
          lt(purchases.createdAt, currentEnd)
        )
  );
}

function startOfUtcWeek(ms: number): number {
  const daysSinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
  return ms - daysSinceMonday * DAY_MS;
}

function getRevenueSeries(
  instructorId: number,
  courseId: number | null,
  range: DashboardRange,
  now: Date
): RevenueSeries {
  const { currentStart, currentEnd } = getPeriods(range, now);
  const bucket = range === "7d" || range === "30d" ? "day" : "week";

  const day = sql<string>`substr(${purchases.createdAt}, 1, 10)`;
  const rows = db
    .select({
      day,
      revenue: sql<number>`coalesce(sum(${purchases.amountPaid}), 0)`,
      sales: sql<number>`count(*)`,
    })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(purchaseScope(instructorId, courseId, currentStart, currentEnd))
    .groupBy(day)
    .all();

  // All time starts at the first sale; with no sales there is nothing to plot.
  let startMs: number;
  if (currentStart !== null) {
    startMs = Date.parse(currentStart);
  } else if (rows.length > 0) {
    startMs = Date.parse(rows.map((row) => row.day).sort()[0]);
  } else {
    return { bucket, points: [] };
  }
  const endMs = currentEnd !== null ? Date.parse(currentEnd) : startOfUtcDay(now) + DAY_MS;

  const step = bucket === "day" ? DAY_MS : 7 * DAY_MS;
  const firstBucket = bucket === "day" ? startMs : startOfUtcWeek(startMs);
  const points: RevenuePoint[] = [];
  const pointByDate = new Map<string, RevenuePoint>();
  for (let ms = firstBucket; ms < endMs; ms += step) {
    const point = { date: isoDate(ms), revenue: 0, sales: 0 };
    points.push(point);
    pointByDate.set(point.date, point);
  }

  for (const row of rows) {
    const rowMs = Date.parse(row.day);
    const key = isoDate(bucket === "day" ? rowMs : startOfUtcWeek(rowMs));
    const point = pointByDate.get(key);
    if (!point) continue;
    point.revenue += Number(row.revenue);
    point.sales += Number(row.sales);
  }

  return { bucket, points };
}
const UNKNOWN_LABEL = "Unknown";

function getSalesBreakdown(
  instructorId: number,
  courseId: number | null,
  range: DashboardRange,
  now: Date
): SalesBreakdown {
  const { currentStart, currentEnd } = getPeriods(range, now);

  const country = sql<string | null>`nullif(upper(trim(${purchases.country})), '')`;
  const rows = db
    .select({
      country,
      revenue: sql<number>`coalesce(sum(${purchases.amountPaid}), 0)`,
      sales: sql<number>`count(*)`,
    })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(purchaseScope(instructorId, courseId, currentStart, currentEnd))
    .groupBy(country)
    .all();

  const byCountry: CountryBreakdownRow[] = rows.map((row) => ({
    country: row.country,
    name:
      row.country === null
        ? UNKNOWN_LABEL
        : (COUNTRIES.find((c) => c.code === row.country)?.name ?? row.country),
    sales: Number(row.sales),
    revenue: Number(row.revenue),
  }));

  // The tier is derived from the country at read time, never persisted.
  const tiers = new Map<number | null, TierBreakdownRow>();
  for (const row of byCountry) {
    const tier = row.country === null ? null : getTierForCountry(row.country);
    const existing = tiers.get(tier) ?? {
      tier,
      label: tier === null ? UNKNOWN_LABEL : PPP_TIERS[tier].label,
      sales: 0,
      revenue: 0,
    };
    existing.sales += row.sales;
    existing.revenue += row.revenue;
    tiers.set(tier, existing);
  }

  const byRevenue = (
    a: { revenue: number },
    b: { revenue: number }
  ) => b.revenue - a.revenue;

  return {
    totalSales: byCountry.reduce((sum, row) => sum + row.sales, 0),
    byTier: [...tiers.values()].sort(
      (a, b) => byRevenue(a, b) || (a.tier ?? 99) - (b.tier ?? 99)
    ),
    byCountry: byCountry.sort(
      (a, b) =>
        byRevenue(a, b) || (a.country ?? "~").localeCompare(b.country ?? "~")
    ),
  };
}

export function getInstructorDashboard(
  instructorId: number,
  rawFilters: { range?: string | null; course?: string | null },
  now: Date = new Date()
): InstructorDashboard {
  const ownedCourses = getInstructorCourses(instructorId);
  const filters: DashboardFilters = {
    range: parseRange(rawFilters.range),
    courseId: parseCourseId(rawFilters.course, ownedCourses),
  };

  return {
    filters,
    courses: ownedCourses,
    kpis: getKpis(instructorId, filters.courseId, filters.range, now),
    revenueSeries: getRevenueSeries(
      instructorId,
      filters.courseId,
      filters.range,
      now
    ),
    breakdown: getSalesBreakdown(
      instructorId,
      filters.courseId,
      filters.range,
      now
    ),
  };
}
