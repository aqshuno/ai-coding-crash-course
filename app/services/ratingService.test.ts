import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

// Import after mock so the module picks up our test db
import {
  getCourseRatingSummary,
  getUserRating,
  setCourseRating,
} from "./ratingService";

function createEnrolledStudent(email: string) {
  const student = testDb
    .insert(schema.users)
    .values({ name: email, email, role: schema.UserRole.Student })
    .returning()
    .get();
  testDb
    .insert(schema.enrollments)
    .values({ userId: student.id, courseId: base.course.id })
    .run();
  return student;
}

describe("ratingService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
    testDb
      .insert(schema.enrollments)
      .values({ userId: base.user.id, courseId: base.course.id })
      .run();
  });

  describe("setCourseRating", () => {
    it("stores a rating for an enrolled user", () => {
      const result = setCourseRating(base.user.id, base.course.id, 4);

      expect(result.rating).toBe(4);
      expect(getUserRating(base.user.id, base.course.id)).toBe(4);
    });

    it("updates the existing rating instead of adding a second one", () => {
      setCourseRating(base.user.id, base.course.id, 2);
      setCourseRating(base.user.id, base.course.id, 5);

      expect(getUserRating(base.user.id, base.course.id)).toBe(5);
      expect(getCourseRatingSummary(base.course.id)).toEqual({
        average: 5,
        count: 1,
      });
    });

    it.each([0, 6, 3.5, NaN])("rejects invalid rating %s", (rating) => {
      expect(() => setCourseRating(base.user.id, base.course.id, rating)).toThrow(
        "Rating must be a whole number between 1 and 5"
      );
    });

    it("rejects users who are not enrolled", () => {
      expect(() =>
        setCourseRating(base.instructor.id, base.course.id, 5)
      ).toThrow("Only enrolled students can rate a course");
    });
  });

  describe("getUserRating", () => {
    it("returns null when the user has not rated the course", () => {
      expect(getUserRating(base.user.id, base.course.id)).toBeNull();
    });
  });

  describe("getCourseRatingSummary", () => {
    it("returns a null average and zero count when there are no ratings", () => {
      expect(getCourseRatingSummary(base.course.id)).toEqual({
        average: null,
        count: 0,
      });
    });

    it("averages ratings rounded to one decimal place", () => {
      const second = createEnrolledStudent("second@example.com");
      const third = createEnrolledStudent("third@example.com");
      setCourseRating(base.user.id, base.course.id, 5);
      setCourseRating(second.id, base.course.id, 4);
      setCourseRating(third.id, base.course.id, 4);

      expect(getCourseRatingSummary(base.course.id)).toEqual({
        average: 4.3,
        count: 3,
      });
    });
  });
});
