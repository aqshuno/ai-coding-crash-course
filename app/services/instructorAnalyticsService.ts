import { and, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "~/db";
import { COUNTRIES, getTierForCountry, PPP_TIERS } from "~/lib/ppp";
import {
  courseRatings,
  courses,
  enrollments,
  lessonProgress,
  lessons,
  LessonProgressStatus,
  modules,
  purchases,
  quizAttempts,
  quizzes,
} from "~/db/schema";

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

export interface CompletionKpi {
  /** Percentage of enrolled students who completed every lesson; null when undefined. */
  rate: number | null;
  /** Mean per-student percentage of lessons completed; null when undefined. */
  averageProgress: number | null;
  completedStudents: number;
  enrolledStudents: number;
}

export interface RatingKpi {
  /** Mean star rating weighted by rating count; null when nothing is rated. */
  average: number | null;
  count: number;
}

export interface InstructorKpis {
  revenue: KpiValue;
  sales: KpiValue;
  enrollments: KpiValue;
  completion: CompletionKpi;
  rating: RatingKpi;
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

export interface CourseSummaryRow extends InstructorCourseOption {
  /** New enrollments in the selected range. */
  enrollments: number;
  /** Gross revenue in cents in the selected range. */
  revenue: number;
  completionRate: number | null;
  averageRating: number | null;
  ratingCount: number;
}

export interface FunnelLesson {
  lessonId: number;
  title: string;
  moduleTitle: string;
  completedStudents: number;
  /** Percentage of all enrolled students who completed the lesson; null when nobody is enrolled. */
  share: number | null;
  /** True for the lesson that follows the largest drop in completions. */
  isLargestDrop: boolean;
}

export interface RatingDistributionRow {
  stars: number;
  count: number;
}

export interface QuizPassRate {
  quizId: number;
  title: string;
  lessonTitle: string;
  moduleTitle: string;
  attempts: number;
  passedAttempts: number;
  /** Percentage of attempts that passed; null when the quiz has no attempts. */
  passRate: number | null;
  /** True for the attempted quiz with the lowest pass rate. */
  isHardest: boolean;
}

export interface CourseDetail {
  courseId: number;
  enrolledStudents: number;
  /** Lessons in module then lesson order. */
  funnel: FunnelLesson[];
  /** One row per star, 1 to 5, including stars nobody gave. */
  ratingDistribution: RatingDistributionRow[];
  /** Quizzes in module then lesson order. */
  quizzes: QuizPassRate[];
}

export interface InstructorDashboard {
  filters: DashboardFilters;
  courses: InstructorCourseOption[];
  kpis: InstructorKpis;
  /** One row per owned course; empty when a single course is selected. */
  courseSummary: CourseSummaryRow[];
  /** Null unless a single course is selected. */
  courseDetail: CourseDetail | null;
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

type PeriodKpis = Pick<InstructorKpis, "revenue" | "sales" | "enrollments">;

function getPeriodKpis(
  instructorId: number,
  courseId: number | null,
  range: DashboardRange,
  now: Date
): PeriodKpis {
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

interface CourseCompletion {
  enrolled: number;
  completed: number;
  /** Sum of per-student progress fractions (0–1). */
  progressSum: number;
}

/**
 * Completion per course, current state (ignores the range). One grouped query:
 * each enrolled student's completed-lesson count is compared to the course's
 * lesson count. Courses without lessons are omitted — they have no value.
 */
function getCompletionByCourse(
  instructorId: number,
  courseId: number | null
): Map<number, CourseCompletion> {
  const rows = db.all<{
    courseId: number;
    enrolled: number;
    completed: number;
    progressSum: number;
  }>(sql`
    with lesson_counts as (
      select m.course_id as course_id, count(*) as total
      from lessons l
      join modules m on m.id = l.module_id
      group by m.course_id
    ),
    per_student as (
      select e.course_id as course_id, e.user_id as user_id,
             count(distinct lp.lesson_id) as done
      from enrollments e
      join courses c on c.id = e.course_id
      left join modules m on m.course_id = e.course_id
      left join lessons l on l.module_id = m.id
      left join lesson_progress lp
        on lp.lesson_id = l.id
       and lp.user_id = e.user_id
       and lp.status = ${LessonProgressStatus.Completed}
      where c.instructor_id = ${instructorId}
        and (${courseId} is null or c.id = ${courseId})
      group by e.course_id, e.user_id
    )
    select ps.course_id as courseId,
           count(*) as enrolled,
           sum(case when ps.done >= lc.total then 1 else 0 end) as completed,
           sum(ps.done * 1.0 / lc.total) as progressSum
    from per_student ps
    join lesson_counts lc on lc.course_id = ps.course_id
    group by ps.course_id
  `);

  return new Map(
    rows.map((row) => [
      row.courseId,
      {
        enrolled: Number(row.enrolled),
        completed: Number(row.completed),
        progressSum: Number(row.progressSum),
      },
    ])
  );
}

function toCompletionKpi(byCourse: Map<number, CourseCompletion>): CompletionKpi {
  let enrolled = 0;
  let completed = 0;
  let progressSum = 0;
  for (const course of byCourse.values()) {
    enrolled += course.enrolled;
    completed += course.completed;
    progressSum += course.progressSum;
  }

  return {
    rate: enrolled === 0 ? null : (completed / enrolled) * 100,
    averageProgress: enrolled === 0 ? null : (progressSum / enrolled) * 100,
    completedStudents: completed,
    enrolledStudents: enrolled,
  };
}

interface CourseRatings {
  count: number;
  sum: number;
}

/** Rating count and star total per course, current state (ignores the range). */
function getRatingsByCourse(
  instructorId: number,
  courseId: number | null
): Map<number, CourseRatings> {
  const rows = db
    .select({
      courseId: courseRatings.courseId,
      count: sql<number>`count(*)`,
      sum: sql<number>`coalesce(sum(${courseRatings.rating}), 0)`,
    })
    .from(courseRatings)
    .innerJoin(courses, eq(courseRatings.courseId, courses.id))
    .where(
      and(
        eq(courses.instructorId, instructorId),
        courseId === null ? undefined : eq(courses.id, courseId)
      )
    )
    .groupBy(courseRatings.courseId)
    .all();

  return new Map(
    rows.map((row) => [
      row.courseId,
      { count: Number(row.count), sum: Number(row.sum) },
    ])
  );
}

// Summing stars and dividing by the total count weights each course by its rating count.
function toRatingKpi(byCourse: Map<number, CourseRatings>): RatingKpi {
  let count = 0;
  let sum = 0;
  for (const course of byCourse.values()) {
    count += course.count;
    sum += course.sum;
  }
  return { average: count === 0 ? null : sum / count, count };
}

/** Revenue and new enrollments per course within the current period. */
function getPeriodTotalsByCourse(
  instructorId: number,
  range: DashboardRange,
  now: Date
) {
  const { currentStart, currentEnd } = getPeriods(range, now);

  const revenueRows = db
    .select({
      courseId: purchases.courseId,
      revenue: sql<number>`coalesce(sum(${purchases.amountPaid}), 0)`,
    })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(purchaseScope(instructorId, null, currentStart, currentEnd))
    .groupBy(purchases.courseId)
    .all();

  const enrollmentRows = db
    .select({
      courseId: enrollments.courseId,
      count: sql<number>`count(*)`,
    })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(
      and(
        eq(courses.instructorId, instructorId),
        currentStart === null || currentEnd === null
          ? undefined
          : and(
              gte(enrollments.enrolledAt, currentStart),
              lt(enrollments.enrolledAt, currentEnd)
            )
      )
    )
    .groupBy(enrollments.courseId)
    .all();

  return {
    revenue: new Map(revenueRows.map((r) => [r.courseId, Number(r.revenue)])),
    enrollments: new Map(enrollmentRows.map((r) => [r.courseId, Number(r.count)])),
  };
}

function getCourseSummary(
  instructorId: number,
  ownedCourses: InstructorCourseOption[],
  completion: Map<number, CourseCompletion>,
  ratings: Map<number, CourseRatings>,
  range: DashboardRange,
  now: Date
): CourseSummaryRow[] {
  const totals = getPeriodTotalsByCourse(instructorId, range, now);

  return ownedCourses.map((course) => {
    const courseCompletion = completion.get(course.id);
    const courseRating = ratings.get(course.id);
    return {
      ...course,
      enrollments: totals.enrollments.get(course.id) ?? 0,
      revenue: totals.revenue.get(course.id) ?? 0,
      completionRate: courseCompletion
        ? (courseCompletion.completed / courseCompletion.enrolled) * 100
        : null,
      averageRating: courseRating ? courseRating.sum / courseRating.count : null,
      ratingCount: courseRating?.count ?? 0,
    };
  });
}

/**
 * Lessons in module then lesson order, each with the number of currently
 * enrolled students who completed it. Progress left behind by students who
 * have since unenrolled is ignored so the share stays within 0–100%.
 */
function getLessonCompletions(courseId: number) {
  return db
    .select({
      lessonId: lessons.id,
      title: lessons.title,
      moduleTitle: modules.title,
      completedStudents: sql<number>`count(distinct ${lessonProgress.userId})`,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .leftJoin(
      lessonProgress,
      and(
        eq(lessonProgress.lessonId, lessons.id),
        eq(lessonProgress.status, LessonProgressStatus.Completed),
        sql`exists (
          select 1 from ${enrollments}
          where ${enrollments.courseId} = ${modules.courseId}
            and ${enrollments.userId} = ${lessonProgress.userId}
        )`
      )
    )
    .where(eq(modules.courseId, courseId))
    .groupBy(lessons.id)
    .orderBy(modules.position, lessons.position, lessons.id)
    .all();
}

function getEnrolledStudents(courseId: number): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(enrollments)
    .where(eq(enrollments.courseId, courseId))
    .get();
  return Number(row?.count ?? 0);
}

function buildFunnel(
  lessonCompletions: ReturnType<typeof getLessonCompletions>,
  enrolledStudents: number
): FunnelLesson[] {
  // Compare counts, not shares: the denominator is constant, so the order is the same.
  let largestDrop = 0;
  let largestDropIndex = -1;
  lessonCompletions.forEach((lesson, index) => {
    const drop =
      index === 0
        ? 0
        : Number(lessonCompletions[index - 1].completedStudents) -
          Number(lesson.completedStudents);
    if (drop > largestDrop) {
      largestDrop = drop;
      largestDropIndex = index;
    }
  });

  return lessonCompletions.map((lesson, index) => {
    const completedStudents = Number(lesson.completedStudents);
    return {
      lessonId: lesson.lessonId,
      title: lesson.title,
      moduleTitle: lesson.moduleTitle,
      completedStudents,
      share:
        enrolledStudents === 0 ? null : (completedStudents / enrolledStudents) * 100,
      isLargestDrop: index === largestDropIndex,
    };
  });
}

const STAR_VALUES = [1, 2, 3, 4, 5];

function getRatingDistribution(courseId: number): RatingDistributionRow[] {
  const rows = db
    .select({
      stars: courseRatings.rating,
      count: sql<number>`count(*)`,
    })
    .from(courseRatings)
    .where(eq(courseRatings.courseId, courseId))
    .groupBy(courseRatings.rating)
    .all();
  const countByStars = new Map(rows.map((row) => [row.stars, Number(row.count)]));

  return STAR_VALUES.map((stars) => ({
    stars,
    count: countByStars.get(stars) ?? 0,
  }));
}

/** Pass rate per quiz in the course, in module then lesson order, with the hardest quiz flagged. */
function getQuizPassRates(courseId: number): QuizPassRate[] {
  const rows = db
    .select({
      quizId: quizzes.id,
      title: quizzes.title,
      lessonTitle: lessons.title,
      moduleTitle: modules.title,
      attempts: sql<number>`count(${quizAttempts.id})`,
      passedAttempts: sql<number>`coalesce(sum(${quizAttempts.passed}), 0)`,
    })
    .from(quizzes)
    .innerJoin(lessons, eq(quizzes.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .leftJoin(quizAttempts, eq(quizAttempts.quizId, quizzes.id))
    .where(eq(modules.courseId, courseId))
    .groupBy(quizzes.id)
    .orderBy(modules.position, lessons.position, quizzes.id)
    .all();

  const rates = rows.map((row) => {
    const attempts = Number(row.attempts);
    const passedAttempts = Number(row.passedAttempts);
    return {
      ...row,
      attempts,
      passedAttempts,
      passRate: attempts === 0 ? null : (passedAttempts / attempts) * 100,
    };
  });

  // Compare counts cross-multiplied to avoid float ties; strict < keeps the earlier quiz on a tie.
  let hardestIndex = -1;
  rates.forEach((quiz, index) => {
    if (quiz.attempts === 0) return;
    const hardest = rates[hardestIndex];
    if (
      !hardest ||
      quiz.passedAttempts * hardest.attempts < hardest.passedAttempts * quiz.attempts
    ) {
      hardestIndex = index;
    }
  });

  return rates.map((quiz, index) => ({ ...quiz, isHardest: index === hardestIndex }));
}

function getCourseDetail(courseId: number): CourseDetail {
  const enrolledStudents = getEnrolledStudents(courseId);
  return {
    courseId,
    enrolledStudents,
    funnel: buildFunnel(getLessonCompletions(courseId), enrolledStudents),
    ratingDistribution: getRatingDistribution(courseId),
    quizzes: getQuizPassRates(courseId),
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
  const completion = getCompletionByCourse(instructorId, filters.courseId);
  const ratings = getRatingsByCourse(instructorId, filters.courseId);

  return {
    filters,
    courses: ownedCourses,
    kpis: {
      ...getPeriodKpis(instructorId, filters.courseId, filters.range, now),
      completion: toCompletionKpi(completion),
      rating: toRatingKpi(ratings),
    },
    courseSummary:
      filters.courseId === null
        ? getCourseSummary(
            instructorId,
            ownedCourses,
            completion,
            ratings,
            filters.range,
            now
          )
        : [],
    courseDetail:
      filters.courseId === null ? null : getCourseDetail(filters.courseId),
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
