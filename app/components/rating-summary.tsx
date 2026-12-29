import { Star } from "lucide-react";
import { cn } from "~/lib/utils";

const STARS = [1, 2, 3, 4, 5];

/** Read-only average rating: stars (fractional fill) + "4.3 (12)". */
export function RatingSummary({
  average,
  count,
  className,
}: {
  average: number | null;
  count: number;
  className?: string;
}) {
  if (average === null || count === 0) {
    return (
      <span className={cn("text-xs text-muted-foreground", className)}>
        No ratings yet
      </span>
    );
  }

  return (
    <span
      className={cn("inline-flex items-center gap-1", className)}
      title={`${average} out of 5 stars from ${count} ${count === 1 ? "rating" : "ratings"}`}
    >
      <span className="flex" aria-hidden="true">
        {STARS.map((star) => {
          const fill = Math.min(1, Math.max(0, average - (star - 1)));
          return (
            <span key={star} className="relative inline-flex">
              <Star className="size-3.5 text-muted-foreground/40" />
              <span
                className="absolute inset-0 overflow-hidden"
                style={{ width: `${fill * 100}%` }}
              >
                <Star className="size-3.5 fill-yellow-400 text-yellow-400" />
              </span>
            </span>
          );
        })}
      </span>
      <span className="font-medium text-foreground">{average.toFixed(1)}</span>
      <span className="text-muted-foreground">({count})</span>
      <span className="sr-only">
        {average} out of 5 stars from {count}{" "}
        {count === 1 ? "rating" : "ratings"}
      </span>
    </span>
  );
}
