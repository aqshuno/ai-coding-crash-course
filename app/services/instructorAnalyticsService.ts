import { and, eq, sql } from "drizzle-orm";
import { db } from "~/db";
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

export interface InstructorDashboard {
  filters: DashboardFilters;
  courses: InstructorCourseOption[];
  kpis: InstructorKpis;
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
  };
}
