import { describe, it, expect } from "vitest";
import { renderCommentMarkdown } from "./markdown.server";

describe("renderCommentMarkdown", () => {
  it("renders markdown formatting and code blocks", async () => {
    const html = await renderCommentMarkdown(
      "**bold**\n\n```ts\nconst a = 1;\n```"
    );
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("const");
  });

  it("strips scripts, event handlers, images and unsafe links", async () => {
    const html = await renderCommentMarkdown(
      [
        "<script>alert(1)</script>",
        '<img src="x" onerror="alert(2)">',
        '<a href="javascript:alert(3)">click</a>',
        "[md](javascript:alert(4))",
        '<div onclick="alert(5)">hi</div>',
      ].join("\n\n")
    );
    expect(html).not.toMatch(/<script|<img|onerror|onclick|javascript:/i);
    expect(html).not.toContain("alert(1)");
  });

  it("adds safe rel and target to links", async () => {
    const html = await renderCommentMarkdown("[a](https://example.com)");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain("noopener");
  });
});
