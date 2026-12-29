import { useState } from "react";
import { useFetcher } from "react-router";
import { Star } from "lucide-react";
import { cn } from "~/lib/utils";

/** Interactive 1-5 star input; each star submits the rating to the course route action. */
export function RatingInput({
  courseSlug,
  currentRating,
}: {
  courseSlug: string;
  currentRating: number | null;
}) {
  const fetcher = useFetcher<{ error?: string }>();
  const [hovered, setHovered] = useState<number | null>(null);

  const submitting = fetcher.state !== "idle";
  const pending = fetcher.formData
    ? Number(fetcher.formData.get("rating"))
    : null;
  const shown = hovered ?? pending ?? currentRating ?? 0;

  return (
    <fetcher.Form
      method="post"
      action={`/courses/${courseSlug}`}
      onMouseLeave={() => setHovered(null)}
    >
      <div className="flex items-center gap-0.5" role="group" aria-label="Rate this course">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="submit"
            name="rating"
            value={star}
            disabled={submitting}
            onMouseEnter={() => setHovered(star)}
            onFocus={() => setHovered(star)}
            onBlur={() => setHovered(null)}
            aria-label={`${star} ${star === 1 ? "star" : "stars"}`}
            aria-pressed={currentRating === star}
            className="rounded p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Star
              className={cn(
                "size-6 transition-colors",
                star <= shown
                  ? "fill-yellow-400 text-yellow-400"
                  : "text-muted-foreground/40"
              )}
            />
          </button>
        ))}
      </div>
      {fetcher.data?.error && (
        <p className="mt-1 text-xs text-destructive">{fetcher.data.error}</p>
      )}
    </fetcher.Form>
  );
}
