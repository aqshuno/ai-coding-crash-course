import { Bar as ChartBar, BarChart, Cell, XAxis, YAxis } from "recharts";
import { Star } from "lucide-react";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "~/components/ui/chart";
import { formatPercent } from "~/lib/utils";
import type {
  CourseDetail as CourseDetailData,
  FunnelLesson,
  QuizPassRate,
} from "~/services/instructorAnalyticsService";

const NORMAL_COLOR = "var(--chart-2)";
const HIGHLIGHT_COLOR = "var(--chart-1)";

const funnelConfig = {
  share: { label: "Completed", color: NORMAL_COLOR },
} satisfies ChartConfig;

function HighlightBadge({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="rounded px-1.5 py-0.5 text-xs font-medium text-white"
      style={{ backgroundColor: HIGHLIGHT_COLOR }}
    >
      {children}
    </span>
  );
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function Bar({ percent, color }: { percent: number; color: string }) {
  return (
    <div className="h-2.5 w-full rounded-full bg-muted">
      <div
        className="h-full rounded-full"
        style={{
          width: `${Math.min(100, Math.max(0, percent))}%`,
          backgroundColor: color,
        }}
      />
    </div>
  );
}

const FUNNEL_ROW_HEIGHT = 36;

function funnelLabel(lesson: FunnelLesson) {
  return lesson.title.length > 24 ? `${lesson.title.slice(0, 23)}…` : lesson.title;
}

function FunnelChart({
  funnel,
  enrolledStudents,
}: {
  funnel: FunnelLesson[];
  enrolledStudents: number;
}) {
  const data = funnel.map((lesson) => ({ ...lesson, label: funnelLabel(lesson) }));

  return (
    <ChartContainer
      config={funnelConfig}
      className="w-full"
      style={{ height: Math.max(120, funnel.length * FUNNEL_ROW_HEIGHT + 24) }}
    >
      <BarChart
        accessibilityLayer
        layout="vertical"
        data={data}
        margin={{ left: 8, right: 16 }}
      >
        <XAxis
          type="number"
          domain={[0, 100]}
          tickLine={false}
          axisLine={false}
          tickFormatter={(value: number) => `${value}%`}
        />
        <YAxis
          type="category"
          dataKey="label"
          width={160}
          tickLine={false}
          axisLine={false}
          interval={0}
        />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              hideIndicator
              labelFormatter={(_, payload) => {
                const lesson = payload?.[0]?.payload as FunnelLesson | undefined;
                return lesson ? `${lesson.moduleTitle} · ${lesson.title}` : "";
              }}
              formatter={(value, _name, item) => {
                const lesson = item.payload as FunnelLesson;
                return `${formatPercent(Number(value))} (${lesson.completedStudents} of ${enrolledStudents})${
                  lesson.isLargestDrop ? " · largest drop" : ""
                }`;
              }}
            />
          }
        />
        <ChartBar dataKey="share" radius={4} barSize={18}>
          {data.map((lesson) => (
            <Cell
              key={lesson.lessonId}
              fill={lesson.isLargestDrop ? HIGHLIGHT_COLOR : "var(--color-share)"}
            />
          ))}
        </ChartBar>
      </BarChart>
    </ChartContainer>
  );
}

function LessonFunnel({ detail }: { detail: CourseDetailData }) {
  const { funnel, enrolledStudents } = detail;
  const largestDrop = funnel.find((lesson) => lesson.isLargestDrop);

  return (
    <Card>
      <CardHeader className="pb-2">
        <h3 className="text-sm font-medium text-muted-foreground">
          Lesson drop-off
        </h3>
        <p className="text-xs text-muted-foreground">
          Share of all {enrolledStudents} enrolled students who completed each
          lesson. The highlighted lesson follows the largest drop.
        </p>
      </CardHeader>
      <CardContent>
        {enrolledStudents === 0 ? (
          <EmptyState>No students are enrolled in this course yet.</EmptyState>
        ) : funnel.length === 0 ? (
          <EmptyState>This course has no lessons yet.</EmptyState>
        ) : (
          <>
            <FunnelChart funnel={funnel} enrolledStudents={enrolledStudents} />
            {largestDrop && (
              <p className="mt-2 text-sm">
                <HighlightBadge>Largest drop</HighlightBadge>{" "}
                <span className="font-medium">{largestDrop.title}</span>
                <span className="text-muted-foreground">
                  {" "}
                  ({largestDrop.moduleTitle})
                </span>
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function RatingDistribution({ detail }: { detail: CourseDetailData }) {
  const total = detail.ratingDistribution.reduce((sum, row) => sum + row.count, 0);
  // Highest star first, the way ratings are conventionally listed.
  const rows = [...detail.ratingDistribution].sort((a, b) => b.stars - a.stars);

  return (
    <Card>
      <CardHeader className="pb-2">
        <h3 className="text-sm font-medium text-muted-foreground">
          Rating distribution
        </h3>
      </CardHeader>
      <CardContent>
        {total === 0 ? (
          <EmptyState>No ratings yet.</EmptyState>
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.stars} className="flex items-center gap-3 text-sm">
                <span className="flex w-10 shrink-0 items-center gap-1 tabular-nums">
                  {row.stars}
                  <Star className="size-3.5 text-muted-foreground" />
                </span>
                <Bar percent={(row.count / total) * 100} color={NORMAL_COLOR} />
                <span className="w-8 shrink-0 text-right tabular-nums text-muted-foreground">
                  {row.count}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function QuizRow({ quiz }: { quiz: QuizPassRate }) {
  return (
    <li>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className={quiz.isHardest ? "font-semibold" : ""}>
          {quiz.title}
          <span className="ml-2 text-xs text-muted-foreground">
            {quiz.lessonTitle}
          </span>
          {quiz.isHardest && (
            <span className="ml-2">
              <HighlightBadge>Hardest</HighlightBadge>
            </span>
          )}
        </span>
        <span className="tabular-nums text-muted-foreground">
          {quiz.passRate === null
            ? "No attempts"
            : `${formatPercent(quiz.passRate)} (${quiz.passedAttempts}/${quiz.attempts})`}
        </span>
      </div>
      <Bar
        percent={quiz.passRate ?? 0}
        color={quiz.isHardest ? HIGHLIGHT_COLOR : NORMAL_COLOR}
      />
    </li>
  );
}

function QuizPassRates({ detail }: { detail: CourseDetailData }) {
  const hasAttempts = detail.quizzes.some((quiz) => quiz.attempts > 0);

  return (
    <Card>
      <CardHeader className="pb-2">
        <h3 className="text-sm font-medium text-muted-foreground">
          Quiz pass rates
        </h3>
        <p className="text-xs text-muted-foreground">
          Share of attempts that passed.
        </p>
      </CardHeader>
      <CardContent>
        {detail.quizzes.length === 0 ? (
          <EmptyState>This course has no quizzes yet.</EmptyState>
        ) : (
          <>
            <ul className="space-y-3">
              {detail.quizzes.map((quiz) => (
                <QuizRow key={quiz.quizId} quiz={quiz} />
              ))}
            </ul>
            {!hasAttempts && (
              <p className="mt-3 text-xs text-muted-foreground">
                No quiz attempts yet.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function CourseDetailSection({ detail }: { detail: CourseDetailData }) {
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <div className="lg:col-span-2">
        <LessonFunnel detail={detail} />
      </div>
      <RatingDistribution detail={detail} />
      <QuizPassRates detail={detail} />
    </div>
  );
}
