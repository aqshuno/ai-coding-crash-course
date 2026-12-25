import { Star } from "lucide-react";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { formatPercent } from "~/lib/utils";
import type {
  CourseDetail as CourseDetailData,
  QuizPassRate,
} from "~/services/instructorAnalyticsService";

function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function Bar({
  percent,
  className,
}: {
  percent: number;
  className: string;
}) {
  return (
    <div className="h-2.5 w-full rounded-full bg-muted">
      <div
        className={`h-full rounded-full ${className}`}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </div>
  );
}

function LessonFunnel({ detail }: { detail: CourseDetailData }) {
  const { funnel, enrolledStudents } = detail;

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
          <ol className="space-y-3">
            {funnel.map((lesson) => (
              <li key={lesson.lessonId}>
                <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                  <span className={lesson.isLargestDrop ? "font-semibold" : ""}>
                    {lesson.title}
                    <span className="ml-2 text-xs text-muted-foreground">
                      {lesson.moduleTitle}
                    </span>
                    {lesson.isLargestDrop && (
                      <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700">
                        Largest drop
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatPercent(lesson.share)}
                  </span>
                </div>
                <Bar
                  percent={lesson.share ?? 0}
                  className={lesson.isLargestDrop ? "bg-red-500" : "bg-primary"}
                />
              </li>
            ))}
          </ol>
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
                <Bar
                  percent={(row.count / total) * 100}
                  className="bg-amber-400"
                />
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
            <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700">
              Hardest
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
        className={quiz.isHardest ? "bg-red-500" : "bg-primary"}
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
