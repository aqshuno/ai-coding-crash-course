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
import { getInstructorDashboard } from "./instructorAnalyticsService";

// Wednesday, mid-day UTC. "30d" therefore covers 2025-05-18..2025-06-16 (UTC
// days) and the previous period covers 2025-04-18..2025-05-17.
const NOW = new Date("2025-06-16T12:00:00.000Z");

let emailCounter = 0;
const uniqueEmail = (prefix: string) => `${prefix}-${++emailCounter}@example.com`;

function addStudent(email: string) {
  return testDb
    .insert(schema.users)
    .values({ name: email, email, role: schema.UserRole.Student })
    .returning()
    .get();
}

function addPurchase(
  courseId: number,
  amountPaid: number,
  createdAt: string,
  country: string | null = "US"
) {
  const student = addStudent(uniqueEmail("buyer"));
  return testDb
    .insert(schema.purchases)
    .values({ userId: student.id, courseId, amountPaid, country, createdAt })
    .returning()
    .get();
}

function addEnrollment(courseId: number, enrolledAt: string) {
  const student = addStudent(uniqueEmail("enrollee"));
  return testDb
    .insert(schema.enrollments)
    .values({ userId: student.id, courseId, enrolledAt })
    .returning()
    .get();
}

function addCourse(
  instructorId: number,
  slug: string,
  status = schema.CourseStatus.Published
) {
  return testDb
    .insert(schema.courses)
    .values({
      title: `Course ${slug}`,
      slug,
      description: "d",
      salesCopy: "s",
      instructorId,
      categoryId: base.category.id,
      status,
    })
    .returning()
    .get();
}

function dashboard(
  filters: { range?: string | null; course?: string | null } = {},
  instructorId = base.instructor.id
) {
  return getInstructorDashboard(instructorId, filters, NOW);
}

describe("instructorAnalyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  describe("KPI totals", () => {
    it("sums revenue, sales and enrollments for the default 30 day range", () => {
      addPurchase(base.course.id, 4999, "2025-06-10T09:00:00.000Z");
      addPurchase(base.course.id, 2500, "2025-06-01T09:00:00.000Z");
      addEnrollment(base.course.id, "2025-06-10T09:00:00.000Z");
      addEnrollment(base.course.id, "2025-06-01T09:00:00.000Z");
      addEnrollment(base.course.id, "2025-06-02T09:00:00.000Z");

      const { filters, kpis } = dashboard();

      expect(filters).toEqual({ range: "30d", courseId: null });
      expect(kpis.revenue.current).toBe(7499);
      expect(kpis.sales.current).toBe(2);
      expect(kpis.enrollments.current).toBe(3);
    });

    it("counts a team purchase once and a coupon redemption as an enrollment without revenue", () => {
      const buyer = addStudent("team-buyer@example.com");
      const purchase = testDb
        .insert(schema.purchases)
        .values({
          userId: buyer.id,
          courseId: base.course.id,
          amountPaid: 15000,
          country: "US",
          createdAt: "2025-06-10T09:00:00.000Z",
        })
        .returning()
        .get();
      const team = testDb.insert(schema.teams).values({}).returning().get();
      const redeemers = [addStudent("r1@example.com"), addStudent("r2@example.com")];
      redeemers.forEach((redeemer, index) => {
        testDb
          .insert(schema.coupons)
          .values({
            teamId: team.id,
            courseId: base.course.id,
            code: `CODE-${index}`,
            purchaseId: purchase.id,
            redeemedByUserId: redeemer.id,
            redeemedAt: "2025-06-11T09:00:00.000Z",
          })
          .run();
        testDb
          .insert(schema.enrollments)
          .values({
            userId: redeemer.id,
            courseId: base.course.id,
            enrolledAt: "2025-06-11T09:00:00.000Z",
          })
          .run();
      });

      const { kpis } = dashboard();

      expect(kpis.sales.current).toBe(1);
      expect(kpis.revenue.current).toBe(15000);
      expect(kpis.enrollments.current).toBe(2);
    });

    it("counts free enrollments as enrollments but not as sales", () => {
      const free = addCourse(base.instructor.id, "free");
      addEnrollment(free.id, "2025-06-10T09:00:00.000Z");

      const { kpis } = dashboard();

      expect(kpis.enrollments.current).toBe(1);
      expect(kpis.sales.current).toBe(0);
      expect(kpis.revenue.current).toBe(0);
    });
  });

  describe("ranges", () => {
    it.each([
      ["7d", "2025-06-10T00:00:00.000Z", "2025-06-09T23:59:59.999Z"],
      ["30d", "2025-05-18T00:00:00.000Z", "2025-05-17T23:59:59.999Z"],
      ["90d", "2025-03-19T00:00:00.000Z", "2025-03-18T23:59:59.999Z"],
    ])(
      "%s includes the first UTC day of the period and excludes the instant before it",
      (range, inside, outside) => {
        addPurchase(base.course.id, 1000, inside);
        addPurchase(base.course.id, 700, outside);

        const { kpis } = dashboard({ range });

        expect(kpis.revenue.current).toBe(1000);
        expect(kpis.revenue.previous).toBe(700);
      }
    );

    it("includes the whole of today and excludes tomorrow", () => {
      addPurchase(base.course.id, 1000, "2025-06-16T23:59:59.999Z");
      addPurchase(base.course.id, 500, "2025-06-17T00:00:00.000Z");

      expect(dashboard().kpis.revenue.current).toBe(1000);
    });

    it("compares against the previous period of equal length", () => {
      addPurchase(base.course.id, 3000, "2025-06-01T00:00:00.000Z");
      addPurchase(base.course.id, 2000, "2025-05-01T00:00:00.000Z");
      // Older than the previous period: ignored entirely
      addPurchase(base.course.id, 9999, "2025-04-17T23:59:59.999Z");

      const { revenue } = dashboard().kpis;

      expect(revenue.previous).toBe(2000);
      expect(revenue.changePercent).toBe(50);
    });

    it("reports a negative change when the period shrinks", () => {
      addPurchase(base.course.id, 1000, "2025-06-01T00:00:00.000Z");
      addPurchase(base.course.id, 4000, "2025-05-01T00:00:00.000Z");

      expect(dashboard().kpis.revenue.changePercent).toBe(-75);
    });

    it("shows no percentage when the previous period is zero", () => {
      addPurchase(base.course.id, 1000, "2025-06-01T00:00:00.000Z");

      const { kpis } = dashboard();

      expect(kpis.revenue.previous).toBe(0);
      expect(kpis.revenue.changePercent).toBeNull();
      expect(kpis.sales.changePercent).toBeNull();
    });

    it("all time spans everything and has no previous period or change", () => {
      addPurchase(base.course.id, 1000, "2025-06-01T00:00:00.000Z");
      addPurchase(base.course.id, 2000, "2020-01-01T00:00:00.000Z");
      addEnrollment(base.course.id, "2020-01-01T00:00:00.000Z");

      const { kpis } = dashboard({ range: "all" });

      expect(kpis.revenue).toEqual({
        current: 3000,
        previous: null,
        changePercent: null,
      });
      expect(kpis.sales.current).toBe(2);
      expect(kpis.enrollments.changePercent).toBeNull();
    });
  });

  describe("filters", () => {
    it("falls back to 30 days and all courses for invalid values", () => {
      const { filters } = dashboard({ range: "bogus", course: "abc" });

      expect(filters).toEqual({ range: "30d", courseId: null });
    });

    it("restricts KPIs to a selected owned course", () => {
      const other = addCourse(base.instructor.id, "other");
      addPurchase(base.course.id, 1000, "2025-06-10T00:00:00.000Z");
      addPurchase(other.id, 400, "2025-06-10T00:00:00.000Z");

      const { filters, kpis } = dashboard({ course: String(other.id) });

      expect(filters.courseId).toBe(other.id);
      expect(kpis.revenue.current).toBe(400);
    });

    it("ignores a course filter for a course the instructor does not own", () => {
      const rival = testDb
        .insert(schema.users)
        .values({
          name: "Rival",
          email: "rival@example.com",
          role: schema.UserRole.Instructor,
        })
        .returning()
        .get();
      const rivalCourse = addCourse(rival.id, "rival-course");
      addPurchase(rivalCourse.id, 8000, "2025-06-10T00:00:00.000Z");
      addPurchase(base.course.id, 1000, "2025-06-10T00:00:00.000Z");

      const { filters, kpis } = dashboard({ course: String(rivalCourse.id) });

      expect(filters.courseId).toBeNull();
      expect(kpis.revenue.current).toBe(1000);
    });
  });

  describe("ownership scoping", () => {
    it("never includes another instructor's purchases or enrollments", () => {
      const rival = testDb
        .insert(schema.users)
        .values({
          name: "Rival",
          email: "rival@example.com",
          role: schema.UserRole.Instructor,
        })
        .returning()
        .get();
      const rivalCourse = addCourse(rival.id, "rival-course");
      addPurchase(rivalCourse.id, 8000, "2025-06-10T00:00:00.000Z");
      addEnrollment(rivalCourse.id, "2025-06-10T00:00:00.000Z");

      const mine = dashboard();
      const theirs = dashboard({}, rival.id);

      expect(mine.kpis.revenue.current).toBe(0);
      expect(mine.kpis.enrollments.current).toBe(0);
      expect(theirs.kpis.revenue.current).toBe(8000);
      expect(theirs.courses.map((c) => c.id)).toEqual([rivalCourse.id]);
    });

    it("includes draft and archived courses in totals and the course list", () => {
      const draft = addCourse(base.instructor.id, "draft", schema.CourseStatus.Draft);
      const archived = addCourse(
        base.instructor.id,
        "archived",
        schema.CourseStatus.Archived
      );
      addPurchase(draft.id, 100, "2025-06-10T00:00:00.000Z");
      addPurchase(archived.id, 200, "2025-06-10T00:00:00.000Z");

      const { courses, kpis } = dashboard();

      expect(kpis.revenue.current).toBe(300);
      expect(courses.map((c) => c.status).sort()).toEqual([
        "archived",
        "draft",
        "published",
      ]);
    });
  });

  describe("an instructor with no courses", () => {
    it("returns zeroed, well-formed results", () => {
      const newcomer = testDb
        .insert(schema.users)
        .values({
          name: "New",
          email: "new@example.com",
          role: schema.UserRole.Instructor,
        })
        .returning()
        .get();

      const { courses, kpis } = dashboard({ range: "all" }, newcomer.id);

      expect(courses).toEqual([]);
      expect(kpis.revenue.current).toBe(0);
      expect(kpis.sales.current).toBe(0);
      expect(kpis.enrollments.current).toBe(0);
      expect(kpis.revenue.changePercent).toBeNull();
    });
  });
});
