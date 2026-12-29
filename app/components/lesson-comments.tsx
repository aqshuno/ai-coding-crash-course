import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { UserAvatar } from "~/components/user-avatar";
import { COMMENT_MAX_LENGTH } from "~/lib/comments";
import { cn } from "~/lib/utils";

export type LessonCommentView = {
  id: number;
  userId: number;
  authorName: string;
  authorAvatarUrl: string | null;
  badge: "instructor" | "admin" | null;
  bodyHtml: string;
  // Raw markdown, only used to pre-fill the author's edit box.
  bodyMarkdown: string;
  isDeleted: boolean;
  isEdited: boolean;
  createdAt: string;
  replies: LessonCommentView[];
};

type FetcherData = { commentSuccess?: boolean; commentError?: string };

function countComments(comments: LessonCommentView[]): number {
  return comments.reduce(
    (n, c) => n + (c.isDeleted ? 0 : 1) + countComments(c.replies),
    0
  );
}

export function LessonComments({
  lessonId,
  comments,
  viewerId,
  canModerate,
}: {
  lessonId: number;
  comments: LessonCommentView[];
  viewerId: number;
  canModerate: boolean;
}) {
  return (
    <section className="mb-8 border-t pt-6" aria-labelledby="comments-heading">
      <h2 id="comments-heading" className="mb-4 text-lg font-semibold">
        Comments ({countComments(comments)})
      </h2>

      <CommentForm
        key={`new-${lessonId}`}
        placeholder="Ask a question or share a thought… Markdown is supported."
        submitLabel="Post comment"
      />

      {comments.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">
          No comments yet. Start the conversation.
        </p>
      ) : (
        <ul className="mt-6 space-y-6">
          {comments.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              viewerId={viewerId}
              canModerate={canModerate}
              isReply={false}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function CommentForm({
  intent = "add-comment",
  parentId,
  commentId,
  initialValue = "",
  placeholder,
  submitLabel,
  onDone,
  onCancel,
}: {
  intent?: "add-comment" | "edit-comment";
  parentId?: number;
  commentId?: number;
  initialValue?: string;
  placeholder?: string;
  submitLabel: string;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const fetcher = useFetcher<FetcherData>();
  const [value, setValue] = useState(initialValue);
  const isSubmitting = fetcher.state !== "idle";
  const handledRef = useRef<FetcherData | undefined>(undefined);

  useEffect(() => {
    if (fetcher.state !== "idle") return;
    if (!fetcher.data?.commentSuccess || handledRef.current === fetcher.data) {
      return;
    }
    handledRef.current = fetcher.data;
    if (intent === "add-comment") setValue("");
    onDone?.();
  }, [fetcher.state, fetcher.data, intent, onDone]);

  const trimmedLength = value.trim().length;

  return (
    <fetcher.Form method="post" className="space-y-2">
      <input type="hidden" name="intent" value={intent} />
      {parentId !== undefined && (
        <input type="hidden" name="parentId" value={parentId} />
      )}
      {commentId !== undefined && (
        <input type="hidden" name="commentId" value={commentId} />
      )}
      <Textarea
        name="body"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        maxLength={COMMENT_MAX_LENGTH}
        rows={3}
        aria-label={placeholder ?? "Comment"}
      />
      {fetcher.data?.commentError && (
        <p className="text-sm text-destructive" role="alert">
          {fetcher.data.commentError}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={isSubmitting || !trimmedLength}>
          {isSubmitting ? "Saving..." : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          {value.length}/{COMMENT_MAX_LENGTH}
        </span>
      </div>
    </fetcher.Form>
  );
}

function CommentItem({
  comment,
  viewerId,
  canModerate,
  isReply,
}: {
  comment: LessonCommentView;
  viewerId: number;
  canModerate: boolean;
  isReply: boolean;
}) {
  const [mode, setMode] = useState<"view" | "reply" | "edit">("view");
  const deleteFetcher = useFetcher<FetcherData>();
  const isOwn = comment.userId === viewerId;
  const isDeleting = deleteFetcher.state !== "idle";
  const closeForm = () => setMode("view");

  if (comment.isDeleted) {
    return (
      <li>
        <p className="text-sm italic text-muted-foreground">[deleted]</p>
        <Replies
          comment={comment}
          viewerId={viewerId}
          canModerate={canModerate}
        />
      </li>
    );
  }

  return (
    <li className={cn(isDeleting && "opacity-50")}>
      <div className="flex gap-3">
        <UserAvatar
          name={comment.authorName}
          avatarUrl={comment.authorAvatarUrl}
          className="shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{comment.authorName}</span>
            {comment.badge && (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                {comment.badge === "admin" ? "Admin" : "Instructor"}
              </span>
            )}
            <time
              dateTime={comment.createdAt}
              className="text-xs text-muted-foreground"
            >
              {new Date(comment.createdAt).toLocaleDateString("en-US", {
                year: "numeric",
                month: "short",
                day: "numeric",
              })}
            </time>
            {comment.isEdited && (
              <span className="text-xs text-muted-foreground">(edited)</span>
            )}
          </div>

          {mode === "edit" ? (
            <div className="mt-2">
              <CommentForm
                intent="edit-comment"
                commentId={comment.id}
                initialValue={comment.bodyMarkdown}
                submitLabel="Save"
                onDone={closeForm}
                onCancel={closeForm}
              />
            </div>
          ) : (
            <div
              className="prose prose-sm prose-neutral dark:prose-invert mt-1 max-w-none"
              dangerouslySetInnerHTML={{ __html: comment.bodyHtml }}
            />
          )}

          {mode === "view" && (
            <div className="mt-1 flex gap-3 text-xs text-muted-foreground">
              {!isReply && (
                <button
                  type="button"
                  className="hover:text-foreground"
                  onClick={() => setMode("reply")}
                >
                  Reply
                </button>
              )}
              {isOwn && (
                <button
                  type="button"
                  className="hover:text-foreground"
                  onClick={() => setMode("edit")}
                >
                  Edit
                </button>
              )}
              {(isOwn || canModerate) && (
                <deleteFetcher.Form
                  method="post"
                  onSubmit={(e) => {
                    if (!window.confirm("Delete this comment?")) {
                      e.preventDefault();
                    }
                  }}
                >
                  <input type="hidden" name="intent" value="delete-comment" />
                  <input type="hidden" name="commentId" value={comment.id} />
                  <button
                    type="submit"
                    className="hover:text-destructive"
                    disabled={isDeleting}
                  >
                    Delete
                  </button>
                </deleteFetcher.Form>
              )}
            </div>
          )}

          {deleteFetcher.data?.commentError && (
            <p className="mt-1 text-xs text-destructive" role="alert">
              {deleteFetcher.data.commentError}
            </p>
          )}

          {mode === "reply" && (
            <div className="mt-3">
              <CommentForm
                parentId={comment.id}
                placeholder={`Reply to ${comment.authorName}…`}
                submitLabel="Reply"
                onDone={closeForm}
                onCancel={closeForm}
              />
            </div>
          )}

          <Replies
            comment={comment}
            viewerId={viewerId}
            canModerate={canModerate}
          />
        </div>
      </div>
    </li>
  );
}

function Replies({
  comment,
  viewerId,
  canModerate,
}: {
  comment: LessonCommentView;
  viewerId: number;
  canModerate: boolean;
}) {
  if (comment.replies.length === 0) return null;
  return (
    <ul className="mt-4 space-y-4 border-l pl-4">
      {comment.replies.map((reply) => (
        <CommentItem
          key={reply.id}
          comment={reply}
          viewerId={viewerId}
          canModerate={canModerate}
          isReply
        />
      ))}
    </ul>
  );
}
