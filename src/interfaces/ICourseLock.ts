// src/interfaces/ICourseLock.ts

/** What a write request touches: a course, a lesson or a segment (whichever the route names). */
export interface CourseLockTarget {
  courseId?: string;
  lessonId?: string;
  segmentId?: string;
}

/**
 * Released courses are read-only (a fail-safe against changing a live
 * course's translations by accident). A lesson
 * or segment is locked when any course it belongs to is Released.
 */
export interface ICourseLock {
  /** The first Released course the target belongs to, or null when it may be changed. */
  releasedCourse(target: CourseLockTarget): Promise<{ id: string; courseName: string } | null>;
}
