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

function addRival() {
  return testDb
    .insert(schema.users)
    .values({
      name: "Rival",
      email: "rival@example.com",
      role: schema.UserRole.Instructor,
    })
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

function addLessons(courseId: number, count: number) {
  const module = testDb
    .insert(schema.modules)
    .values({ courseId, title: "Module", position: 1 })
    .returning()
    .get();
  return Array.from({ length: count }, (_, index) =>
    testDb
      .insert(schema.lessons)
      .values({ moduleId: module.id, title: `Lesson ${index + 1}`, position: index + 1 })
      .returning()
      .get()
  );
}

/** Enrolls a new student who has completed the given lessons. */
function addStudentWithProgress(
  courseId: number,
  completedLessonIds: number[],
  inProgressLessonIds: number[] = []
) {
  const enrollment = addEnrollment(courseId, "2025-01-10T00:00:00.000Z");
  const progress = [
    ...completedLessonIds.map((lessonId) => ({
      lessonId,
      status: schema.LessonProgressStatus.Completed,
    })),
    ...inProgressLessonIds.map((lessonId) => ({
      lessonId,
      status: schema.LessonProgressStatus.InProgress,
    })),
  ];
  for (const { lessonId, status } of progress) {
    testDb
      .insert(schema.lessonProgress)
      .values({ userId: enrollment.userId, lessonId, status })
      .run();
  }
  return enrollment;
}

function addRating(courseId: number, rating: number) {
  const student = addStudent(uniqueEmail("rater"));
  testDb
    .insert(schema.courseRatings)
    .values({ userId: student.id, courseId, rating })
    .run();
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

  describe("revenue series", () => {
    it("buckets by UTC day for a 7 day range and zero-fills empty days", () => {
      addPurchase(base.course.id, 1000, "2025-06-10T00:00:00.000Z");
      addPurchase(base.course.id, 500, "2025-06-10T23:59:59.999Z");
      addPurchase(base.course.id, 2000, "2025-06-14T08:00:00.000Z");

      const { revenueSeries } = dashboard({ range: "7d" });

      expect(revenueSeries.bucket).toBe("day");
      expect(revenueSeries.points).toEqual([
        { date: "2025-06-10", revenue: 1500, sales: 2 },
        { date: "2025-06-11", revenue: 0, sales: 0 },
        { date: "2025-06-12", revenue: 0, sales: 0 },
        { date: "2025-06-13", revenue: 0, sales: 0 },
        { date: "2025-06-14", revenue: 2000, sales: 1 },
        { date: "2025-06-15", revenue: 0, sales: 0 },
        { date: "2025-06-16", revenue: 0, sales: 0 },
      ]);
    });
    it("includes the first day and today, and excludes the instant before and after, for 30 day buckets", () => {
      addPurchase(base.course.id, 100, "2025-05-17T23:59:59.999Z"); // before range
      addPurchase(base.course.id, 200, "2025-05-18T00:00:00.000Z"); // first day
      addPurchase(base.course.id, 300, "2025-06-16T23:59:59.999Z"); // end of today
      addPurchase(base.course.id, 400, "2025-06-17T00:00:00.000Z"); // tomorrow

      const { points } = dashboard({ range: "30d" }).revenueSeries;

      expect(points).toHaveLength(30);
      expect(points[0]).toEqual({ date: "2025-05-18", revenue: 200, sales: 1 });
      expect(points[29]).toEqual({ date: "2025-06-16", revenue: 300, sales: 1 });
    });

    it("buckets by UTC week (Monday start) for a 90 day range and zero-fills empty weeks", () => {
      addPurchase(base.course.id, 100, "2025-03-18T23:59:59.999Z"); // before range
      addPurchase(base.course.id, 1000, "2025-03-19T00:00:00.000Z");
      addPurchase(base.course.id, 200, "2025-03-23T23:59:59.999Z"); // Sunday
      addPurchase(base.course.id, 300, "2025-03-24T00:00:00.000Z"); // Monday
      addPurchase(base.course.id, 400, "2025-06-16T12:00:00.000Z");

      const { revenueSeries } = dashboard({ range: "90d" });
      const { points } = revenueSeries;

      expect(revenueSeries.bucket).toBe("week");
      expect(points).toHaveLength(14);
      expect(points[0]).toEqual({ date: "2025-03-17", revenue: 1200, sales: 2 });
      expect(points[1]).toEqual({ date: "2025-03-24", revenue: 300, sales: 1 });
      expect(points[2]).toEqual({ date: "2025-03-31", revenue: 0, sales: 0 });
      expect(points[13]).toEqual({ date: "2025-06-16", revenue: 400, sales: 1 });
    });

    it("uses weekly buckets from the first sale for all time", () => {
      addPurchase(base.course.id, 700, "2025-05-07T10:00:00.000Z"); // Wed
      addPurchase(base.course.id, 300, "2025-06-02T10:00:00.000Z"); // Mon

      const { revenueSeries } = dashboard({ range: "all" });

      expect(revenueSeries.bucket).toBe("week");
      expect(revenueSeries.points.map((p) => p.date)).toEqual([
        "2025-05-05",
        "2025-05-12",
        "2025-05-19",
        "2025-05-26",
        "2025-06-02",
        "2025-06-09",
        "2025-06-16",
      ]);
      expect(revenueSeries.points[0].revenue).toBe(700);
      expect(revenueSeries.points[4].revenue).toBe(300);
    });

    it("returns no points for all time when there are no sales", () => {
      expect(dashboard({ range: "all" }).revenueSeries.points).toEqual([]);
    });

    it("excludes other instructors' sales and respects the course filter", () => {
      const other = addCourse(base.instructor.id, "other");
      const rivalCourse = addCourse(addRival().id, "rival-course");
      addPurchase(base.course.id, 1000, "2025-06-16T09:00:00.000Z");
      addPurchase(other.id, 400, "2025-06-16T09:00:00.000Z");
      addPurchase(rivalCourse.id, 9000, "2025-06-16T09:00:00.000Z");

      const total = (series: { points: { revenue: number }[] }) =>
        series.points.reduce((sum, p) => sum + p.revenue, 0);

      expect(total(dashboard({ range: "7d" }).revenueSeries)).toBe(1400);
      expect(
        total(dashboard({ range: "7d", course: String(other.id) }).revenueSeries)
      ).toBe(400);
    });
  });

  describe("PPP and country breakdown", () => {
    it("groups sales and revenue by tier and by country, with an Unknown group for no country", () => {
      addPurchase(base.course.id, 10000, "2025-06-10T00:00:00.000Z", "US");
      addPurchase(base.course.id, 9000, "2025-06-11T00:00:00.000Z", "us");
      addPurchase(base.course.id, 5000, "2025-06-12T00:00:00.000Z", "IN");
      addPurchase(base.course.id, 5000, "2025-06-12T00:00:00.000Z", "ID");
      addPurchase(base.course.id, 3000, "2025-06-13T00:00:00.000Z", "NG");
      addPurchase(base.course.id, 7000, "2025-06-13T00:00:00.000Z", null);
      addPurchase(base.course.id, 1000, "2025-06-13T00:00:00.000Z", "");

      const { breakdown } = dashboard();

      expect(breakdown.totalSales).toBe(7);
      expect(breakdown.byTier).toEqual([
        { tier: 1, label: "Full Price", sales: 2, revenue: 19000 },
        { tier: 3, label: "50% off", sales: 2, revenue: 10000 },
        { tier: null, label: "Unknown", sales: 2, revenue: 8000 },
        { tier: 4, label: "70% off", sales: 1, revenue: 3000 },
      ]);
      expect(breakdown.byCountry).toEqual([
        { country: "US", name: "United States", sales: 2, revenue: 19000 },
        { country: null, name: "Unknown", sales: 2, revenue: 8000 },
        { country: "ID", name: "Indonesia", sales: 1, revenue: 5000 },
        { country: "IN", name: "India", sales: 1, revenue: 5000 },
        { country: "NG", name: "Nigeria", sales: 1, revenue: 3000 },
      ]);
    });

    it("only includes sales inside the range and for the selected course", () => {
      const other = addCourse(base.instructor.id, "other");
      addPurchase(base.course.id, 1000, "2025-06-10T00:00:00.000Z", "US");
      addPurchase(base.course.id, 2000, "2025-05-17T23:59:59.999Z", "US"); // previous period
      addPurchase(other.id, 400, "2025-06-10T00:00:00.000Z", "IN");

      expect(dashboard().breakdown.totalSales).toBe(2);
      const single = dashboard({ course: String(base.course.id) }).breakdown;
      expect(single.byCountry).toEqual([
        { country: "US", name: "United States", sales: 1, revenue: 1000 },
      ]);
      expect(dashboard({ range: "all" }).breakdown.totalSales).toBe(3);
    });

    it("counts a team purchase once and ignores coupon redemptions and other instructors", () => {
      const buyer = addStudent("team-buyer@example.com");
      const purchase = testDb
        .insert(schema.purchases)
        .values({
          userId: buyer.id,
          courseId: base.course.id,
          amountPaid: 15000,
          country: "PL",
          createdAt: "2025-06-10T09:00:00.000Z",
        })
        .returning()
        .get();
      const team = testDb.insert(schema.teams).values({}).returning().get();
      const redeemer = addStudent("r1@example.com");
      testDb
        .insert(schema.coupons)
        .values({
          teamId: team.id,
          courseId: base.course.id,
          code: "CODE-0",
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
      addPurchase(addCourse(addRival().id, "rival-course").id, 8000, "2025-06-10T00:00:00.000Z", "PL");

      const { breakdown } = dashboard();

      expect(breakdown.byTier).toEqual([
        { tier: 2, label: "30% off", sales: 1, revenue: 15000 },
      ]);
    });

    it("is empty when there are no sales", () => {
      expect(dashboard().breakdown).toEqual({
        totalSales: 0,
        byTier: [],
        byCountry: [],
      });
    });
  });

  describe("completion", () => {
    it("counts a student as completed only when every lesson is completed", () => {
      const [a, b, c, d] = addLessons(base.course.id, 4);
      addStudentWithProgress(base.course.id, [a.id, b.id, c.id, d.id]);
      addStudentWithProgress(base.course.id, [a.id, b.id], [c.id]);

      const { completion } = dashboard().kpis;

      expect(completion.enrolledStudents).toBe(2);
      expect(completion.completedStudents).toBe(1);
      expect(completion.rate).toBe(50);
    });

    it("averages per-student progress as a percentage of the course's lessons", () => {
      const [a, b, c, d] = addLessons(base.course.id, 4);
      addStudentWithProgress(base.course.id, [a.id, b.id, c.id, d.id]); // 100%
      addStudentWithProgress(base.course.id, [a.id, b.id]); // 50%
      addStudentWithProgress(base.course.id, [], [a.id]); // 0%: in progress only

      expect(dashboard().kpis.completion.averageProgress).toBe(50);
    });

    it("includes free and coupon enrollments that have no purchase", () => {
      const [a] = addLessons(base.course.id, 1);
      addStudentWithProgress(base.course.id, [a.id]);
      addPurchase(base.course.id, 1000, "2025-06-10T00:00:00.000Z");

      const { completion, sales } = dashboard().kpis;

      expect(sales.current).toBe(1);
      expect(completion.enrolledStudents).toBe(1);
      expect(completion.rate).toBe(100);
    });

    it("has no value when the course has no lessons", () => {
      addEnrollment(base.course.id, "2025-06-10T00:00:00.000Z");

      expect(dashboard().kpis.completion).toMatchObject({
        rate: null,
        averageProgress: null,
      });
    });

    it("has no value when the course has no enrollments", () => {
      addLessons(base.course.id, 3);

      expect(dashboard().kpis.completion).toMatchObject({
        rate: null,
        averageProgress: null,
        enrolledStudents: 0,
      });
    });

    it("ignores the selected range", () => {
      const [a] = addLessons(base.course.id, 1);
      addStudentWithProgress(base.course.id, [a.id]); // enrolled 2025-01-10

      expect(dashboard({ range: "7d" }).kpis.completion.rate).toBe(100);
    });

    it("excludes another instructor's students and progress", () => {
      const rival = addRival();
      const rivalCourse = addCourse(rival.id, "rival-course");
      const [lesson] = addLessons(rivalCourse.id, 1);
      addStudentWithProgress(rivalCourse.id, [lesson.id]);
      addLessons(base.course.id, 1);
      addStudentWithProgress(base.course.id, []);

      expect(dashboard().kpis.completion).toMatchObject({
        rate: 0,
        enrolledStudents: 1,
        completedStudents: 0,
      });
      expect(dashboard({}, rival.id).kpis.completion.rate).toBe(100);
    });

    it("is restricted to the selected course", () => {
      const other = addCourse(base.instructor.id, "other");
      const [a] = addLessons(base.course.id, 1);
      addLessons(other.id, 1);
      addStudentWithProgress(base.course.id, [a.id]);
      addStudentWithProgress(other.id, []);

      expect(dashboard().kpis.completion.rate).toBe(50);
      expect(dashboard({ course: String(other.id) }).kpis.completion.rate).toBe(0);
    });
  });

  describe("rating", () => {
    it("weights the average by rating count across courses", () => {
      const other = addCourse(base.instructor.id, "other");
      [5, 5, 4].forEach((rating) => addRating(base.course.id, rating)); // avg 4.67
      addRating(other.id, 1); // avg 1

      const { rating } = dashboard().kpis;

      expect(rating.count).toBe(4);
      // (5+5+4+1)/4, not the mean of per-course averages (2.83)
      expect(rating.average).toBe(3.75);
    });

    it("has no value when there are no ratings", () => {
      expect(dashboard().kpis.rating).toEqual({ average: null, count: 0 });
    });

    it("follows the selected course and ignores the range", () => {
      const other = addCourse(base.instructor.id, "other");
      addRating(base.course.id, 5);
      addRating(other.id, 2);

      expect(dashboard({ course: String(other.id), range: "7d" }).kpis.rating).toEqual({
        average: 2,
        count: 1,
      });
    });

    it("excludes another instructor's ratings", () => {
      const rival = addRival();
      addRating(addCourse(rival.id, "rival-course").id, 1);
      addRating(base.course.id, 5);

      expect(dashboard().kpis.rating).toEqual({ average: 5, count: 1 });
    });
  });

  describe("course summary", () => {
    it("lists enrollments, revenue, completion rate and rating for every owned course", () => {
      const quiet = addCourse(base.instructor.id, "quiet", schema.CourseStatus.Draft);
      const [a, b] = addLessons(base.course.id, 2);
      addStudentWithProgress(base.course.id, [a.id, b.id]);
      addStudentWithProgress(base.course.id, [a.id]);
      addPurchase(base.course.id, 4999, "2025-06-10T00:00:00.000Z");
      addPurchase(base.course.id, 1000, "2025-06-11T00:00:00.000Z");
      addRating(base.course.id, 5);
      addRating(base.course.id, 4);
      // Enrollments created by addStudentWithProgress are dated 2025-01-10; add two in range.
      addEnrollment(base.course.id, "2025-06-12T00:00:00.000Z");
      addEnrollment(base.course.id, "2025-06-13T00:00:00.000Z");

      const { courseSummary } = dashboard();

      expect(courseSummary).toEqual([
        {
          id: quiet.id,
          title: "Course quiet",
          status: "draft",
          enrollments: 0,
          revenue: 0,
          completionRate: null,
          averageRating: null,
          ratingCount: 0,
        },
        {
          id: base.course.id,
          title: "Test Course",
          status: "published",
          enrollments: 2,
          revenue: 5999,
          completionRate: 25, // 1 of 4 enrolled students finished
          averageRating: 4.5,
          ratingCount: 2,
        },
      ]);
    });

    it("scopes revenue and enrollments to the range but not completion or rating", () => {
      const [a] = addLessons(base.course.id, 1);
      addStudentWithProgress(base.course.id, [a.id]); // enrolled 2025-01-10
      addPurchase(base.course.id, 1000, "2025-06-10T00:00:00.000Z");
      addPurchase(base.course.id, 700, "2025-03-01T00:00:00.000Z");
      addRating(base.course.id, 3);

      const [row] = dashboard({ range: "7d" }).courseSummary;

      expect(row).toMatchObject({
        enrollments: 0,
        revenue: 1000,
        completionRate: 100,
        averageRating: 3,
      });
      expect(dashboard({ range: "all" }).courseSummary[0]).toMatchObject({
        enrollments: 1,
        revenue: 1700,
      });
    });

    it("shows no completion rate for a course with enrollments but no lessons", () => {
      addEnrollment(base.course.id, "2025-06-10T00:00:00.000Z");

      expect(dashboard().courseSummary[0]).toMatchObject({
        enrollments: 1,
        completionRate: null,
      });
    });

    it("excludes another instructor's courses", () => {
      const rival = addRival();
      addPurchase(addCourse(rival.id, "rival-course").id, 8000, "2025-06-10T00:00:00.000Z");

      expect(dashboard().courseSummary.map((row) => row.id)).toEqual([base.course.id]);
    });

    it("is empty when a single course is selected", () => {
      addPurchase(base.course.id, 1000, "2025-06-10T00:00:00.000Z");

      expect(dashboard({ course: String(base.course.id) }).courseSummary).toEqual([]);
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
