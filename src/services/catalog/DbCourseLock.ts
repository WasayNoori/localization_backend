// src/services/catalog/DbCourseLock.ts
import { and, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { courseLessons, courses, lessonSegments } from "../../db/schema.js";
import type { CourseLockTarget, ICourseLock } from "../../interfaces/ICourseLock.js";

/** One indexed query per request: course by id, or lesson/segment → course_lessons → courses. */
export class DbCourseLock implements ICourseLock {
  constructor(private readonly db: Database) {}

  async releasedCourse(target: CourseLockTarget): Promise<{ id: string; courseName: string } | null> {
    const released = eq(courses.status, "Released");
    const columns = { id: courses.id, courseName: courses.courseName };
    if (target.courseId) {
      const [row] = await this.db.select(columns).from(courses).where(and(eq(courses.id, target.courseId), released)).limit(1);
      return row ?? null;
    }
    let lessonId = target.lessonId;
    if (!lessonId && target.segmentId) {
      const [segment] = await this.db
        .select({ lessonId: lessonSegments.lessonId })
        .from(lessonSegments)
        .where(eq(lessonSegments.id, target.segmentId))
        .limit(1);
      lessonId = segment?.lessonId;
    }
    if (!lessonId) return null;
    const [row] = await this.db
      .select(columns)
      .from(courseLessons)
      .innerJoin(courses, eq(courses.id, courseLessons.courseId))
      .where(and(eq(courseLessons.lessonId, lessonId), released))
      .limit(1);
    return row ?? null;
  }
}
