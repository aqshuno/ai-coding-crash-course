import { Link } from "react-router";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { formatUsd } from "~/lib/utils";
import type {
  CourseSummaryRow,
  DashboardRange,
} from "~/services/instructorAnalyticsService";

export function formatPercent(value: number | null) {
  return value === null ? "—" : `${Math.round(value)}%`;
}

export function formatRating(average: number | null) {
  return average === null ? "—" : `${average.toFixed(1)} / 5`;
}

export function CourseSummaryTable({
  rows,
  range,
}: {
  rows: CourseSummaryRow[];
  range: DashboardRange;
}) {
  return (
    <Card className="mt-4">
      <CardHeader className="pb-2">
        <h3 className="text-sm font-medium text-muted-foreground">
          Courses at a glance
        </h3>
        <p className="text-xs text-muted-foreground">
          Enrollments and revenue follow the selected range; completion and
          rating are current.
        </p>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
            No courses yet.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-1.5 pr-2 font-medium">Course</th>
                <th className="py-1.5 pr-2 text-right font-medium">
                  New enrollments
                </th>
                <th className="py-1.5 pr-2 text-right font-medium">Revenue</th>
                <th className="py-1.5 pr-2 text-right font-medium">
                  Completion
                </th>
                <th className="py-1.5 text-right font-medium">Rating</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="py-1.5 pr-2">
                    <Link
                      to={`?range=${range}&course=${row.id}`}
                      className="font-medium hover:underline"
                    >
                      {row.title}
                    </Link>
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">
                    {row.enrollments}
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">
                    {formatUsd(row.revenue)}
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">
                    {formatPercent(row.completionRate)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {formatRating(row.averageRating)}
                    {row.ratingCount > 0 && (
                      <span className="ml-1 text-xs text-muted-foreground">
                        ({row.ratingCount})
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
