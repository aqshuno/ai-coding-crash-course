import { useSubmit } from "react-router";
import { DollarSign, GraduationCap, ShoppingCart, Star, TrendingDown, TrendingUp, UserPlus } from "lucide-react";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { CourseStatus } from "~/db/schema";
import { CourseDetail } from "~/components/course-detail";
import { CourseSummaryTable } from "~/components/course-summary-table";
import { RevenueCharts } from "~/components/revenue-charts";
import { formatPercent, formatRating, formatUsd } from "~/lib/utils";
import type {
  CourseDetail as CourseDetailData,
  CourseSummaryRow,
  DashboardFilters,
  InstructorCourseOption,
  InstructorKpis,
  KpiValue,
  RevenueSeries,
  SalesBreakdown,
} from "~/services/instructorAnalyticsService";

const RANGE_OPTIONS = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "all", label: "All time" },
];

const selectClass =
  "h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function courseLabel(course: InstructorCourseOption) {
  if (course.status === CourseStatus.Draft) return `${course.title} (Draft)`;
  if (course.status === CourseStatus.Archived) {
    return `${course.title} (Archived)`;
  }
  return course.title;
}

function formatChange(percent: number) {
  const rounded = Math.round(percent * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

function Change({ kpi, showChange }: { kpi: KpiValue; showChange: boolean }) {
  if (!showChange) return null;

  if (kpi.changePercent === null) {
    return (
      <p className="mt-1 text-xs text-muted-foreground">
        — vs previous period
      </p>
    );
  }

  const positive = kpi.changePercent >= 0;
  const Icon = positive ? TrendingUp : TrendingDown;
  return (
    <p
      className={`mt-1 flex items-center gap-1 text-xs ${
        positive ? "text-green-600" : "text-red-600"
      }`}
    >
      <Icon className="size-3.5" />
      {formatChange(kpi.changePercent)}
      <span className="text-muted-foreground">vs previous period</span>
    </p>
  );
}

function KpiCard({
  label,
  value,
  detail,
  kpi,
  showChange,
  icon: Icon,
}: {
  label: string;
  value: string;
  detail?: string;
  kpi?: KpiValue;
  showChange?: boolean;
  icon: typeof DollarSign;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <span className="text-sm font-medium text-muted-foreground">
          {label}
        </span>
        <Icon className="size-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        {kpi && <Change kpi={kpi} showChange={showChange ?? false} />}
        {detail && (
          <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
        )}
      </CardContent>
    </Card>
  );
}

export function InstructorAnalytics({
  filters,
  courses,
  kpis,
  courseSummary,
  courseDetail,
  revenueSeries,
  breakdown,
}: {
  filters: DashboardFilters;
  courses: InstructorCourseOption[];
  kpis: InstructorKpis;
  courseSummary: CourseSummaryRow[];
  courseDetail: CourseDetailData | null;
  revenueSeries: RevenueSeries;
  breakdown: SalesBreakdown;
}) {
  const submit = useSubmit();
  const showChange = filters.range !== "all";
  const hasActivity =
    kpis.sales.current > 0 || kpis.enrollments.current > 0;

  return (
    <section className="mb-10" aria-labelledby="analytics-heading">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="analytics-heading" className="text-xl font-semibold">
          Analytics
        </h2>
        <form
          method="get"
          className="flex flex-wrap items-center gap-2"
          onChange={(event) => submit(event.currentTarget)}
        >
          <select
            key={filters.range}
            name="range"
            aria-label="Date range"
            defaultValue={filters.range}
            className={selectClass}
          >
            {RANGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            key={filters.courseId ?? "all"}
            name="course"
            aria-label="Course"
            defaultValue={filters.courseId ?? ""}
            className={selectClass}
          >
            <option value="">All courses</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {courseLabel(course)}
              </option>
            ))}
          </select>
        </form>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          label="Gross revenue (USD)"
          value={formatUsd(kpis.revenue.current)}
          kpi={kpis.revenue}
          showChange={showChange}
          icon={DollarSign}
        />
        <KpiCard
          label="Sales"
          value={String(kpis.sales.current)}
          kpi={kpis.sales}
          showChange={showChange}
          icon={ShoppingCart}
        />
        <KpiCard
          label="New enrollments"
          value={String(kpis.enrollments.current)}
          kpi={kpis.enrollments}
          showChange={showChange}
          icon={UserPlus}
        />
        <KpiCard
          label="Completion rate"
          value={formatPercent(kpis.completion.rate)}
          detail={
            kpis.completion.averageProgress === null
              ? "No lessons or enrollments yet"
              : `${formatPercent(kpis.completion.averageProgress)} average progress · ${kpis.completion.completedStudents} of ${kpis.completion.enrolledStudents} finished`
          }
          icon={GraduationCap}
        />
        <KpiCard
          label="Average rating"
          value={formatRating(kpis.rating.average)}
          detail={
            kpis.rating.count === 0
              ? "No ratings yet"
              : `${kpis.rating.count} ${kpis.rating.count === 1 ? "rating" : "ratings"}`
          }
          icon={Star}
        />
      </div>

      <RevenueCharts revenueSeries={revenueSeries} breakdown={breakdown} />

      {filters.courseId === null ? (
        <CourseSummaryTable rows={courseSummary} range={filters.range} />
      ) : (
        courseDetail && <CourseDetail detail={courseDetail} />
      )}

      {!hasActivity && (
        <p className="mt-4 rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
          {courses.length === 0
            ? "Create your first course to start seeing analytics."
            : "No sales or enrollments in this period yet."}
        </p>
      )}
    </section>
  );
}
