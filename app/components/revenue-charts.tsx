import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "~/components/ui/chart";
import { formatUsd } from "~/lib/utils";
import type {
  RevenueSeries,
  SalesBreakdown,
} from "~/services/instructorAnalyticsService";

const chartConfig = {
  revenue: { label: "Gross revenue", color: "var(--chart-1)" },
} satisfies ChartConfig;

function formatBucketDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function EmptyState({ children }: { children: string }) {
  return (
    <p className="flex h-40 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function RevenueChart({
  series,
  hasSales,
}: {
  series: RevenueSeries;
  hasSales: boolean;
}) {
  return (
    <Card className="lg:col-span-2">
      <CardHeader className="pb-2">
        <h3 className="text-sm font-medium text-muted-foreground">
          Gross revenue per {series.bucket} (USD, UTC
          {series.bucket === "week" ? ", weeks start Monday" : ""})
        </h3>
      </CardHeader>
      <CardContent>
        {hasSales ? (
          <ChartContainer config={chartConfig} className="h-64 w-full">
            <LineChart
              accessibilityLayer
              data={series.points}
              margin={{ left: 8, right: 8 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="date"
                tickLine={false}
                axisLine={false}
                minTickGap={24}
                tickFormatter={formatBucketDate}
              />
              <YAxis
                width={64}
                tickLine={false}
                axisLine={false}
                tickFormatter={(cents: number) => formatUsd(cents)}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, payload) =>
                      `${series.bucket === "week" ? "Week of " : ""}${formatBucketDate(
                        String(payload?.[0]?.payload?.date ?? "")
                      )}`
                    }
                    formatter={(value) => formatUsd(Number(value))}
                  />
                }
              />
              <Line
                dataKey="revenue"
                type="monotone"
                stroke="var(--color-revenue)"
                strokeWidth={2}
                dot={false}
              />
            </LineChart>
          </ChartContainer>
        ) : (
          <EmptyState>No sales in this period yet.</EmptyState>
        )}
      </CardContent>
    </Card>
  );
}

function BreakdownTable({
  title,
  rows,
}: {
  title: string;
  rows: { key: string; label: string; sales: number; revenue: number }[];
}) {
  return (
    <div>
      <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {title}
      </h4>
      <table className="w-full text-sm">
        <thead className="sr-only">
          <tr>
            <th>{title}</th>
            <th>Sales</th>
            <th>Revenue</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t first:border-t-0">
              <td className="py-1.5 pr-2">{row.label}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums text-muted-foreground">
                {row.sales} {row.sales === 1 ? "sale" : "sales"}
              </td>
              <td className="py-1.5 text-right font-medium tabular-nums">
                {formatUsd(row.revenue)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SalesBreakdownCard({ breakdown }: { breakdown: SalesBreakdown }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <h3 className="text-sm font-medium text-muted-foreground">
          Sales by PPP tier and country
        </h3>
      </CardHeader>
      <CardContent className="space-y-4">
        {breakdown.totalSales === 0 ? (
          <EmptyState>No sales in this period yet.</EmptyState>
        ) : (
          <>
            <BreakdownTable
              title="PPP tier"
              rows={breakdown.byTier.map((row) => ({
                key: String(row.tier),
                label: row.label,
                sales: row.sales,
                revenue: row.revenue,
              }))}
            />
            <BreakdownTable
              title="Country"
              rows={breakdown.byCountry.map((row) => ({
                key: String(row.country),
                label: row.name,
                sales: row.sales,
                revenue: row.revenue,
              }))}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function RevenueCharts({
  revenueSeries,
  breakdown,
}: {
  revenueSeries: RevenueSeries;
  breakdown: SalesBreakdown;
}) {
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-3">
      <RevenueChart
        series={revenueSeries}
        hasSales={breakdown.totalSales > 0}
      />
      <SalesBreakdownCard breakdown={breakdown} />
    </div>
  );
}
