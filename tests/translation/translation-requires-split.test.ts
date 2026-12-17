import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { Database } from "../../src/db/client.js";
import { lessons, processingJobs, segmentTranslations } from "../../src/db/schema.js";
import { startCourseTranslationJob, type CourseTranslationJobDeps } from "../../src/services/jobs/courseTranslationJob.js";
import { DbLessonReadinessService } from "../../src/services/readiness/DbLessonReadinessService.js";
import { LessonsNotSplitError } from "../../src/services/readiness/lessonReadiness.js";
import { translateLessonSegments } from "../../src/services/translation/translateLessonSegments.js";
import { fakeProofreader, fakeTranslation, okReviewer, seedCourse, seedLesson, waitForJob } from "../helpers/fixtures.js";
import { createTestDb } from "../helpers/test-db.js";

describe("translation requires the split", () => {
  let db: Database;
  let close: () => Promise<void>;
  let translation: ReturnType<typeof fakeTranslation>;
  let deps: CourseTranslationJobDeps;

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    translation = fakeTranslation();
    deps = { db, translationService: translation, translationReviewer: okReviewer, lessonReadiness: new DbLessonReadinessService(db) };
    await seedCourse(db);
  });
  afterEach(() => close());

  test("course translation refuses with the list of lessons that aren't split, before any work", async () => {
    await seedLesson(db, "C1", "01_03", { split: ["Ready."] });
    await seedLesson(db, "C1", "01_04", { split: ["Old."], stale: true });
    await seedLesson(db, "C1", "02_01");

    await assert.rejects(startCourseTranslationJob(deps, "C1", "fr"), (err: unknown) => {
      assert.ok(err instanceof LessonsNotSplitError);
      assert.deepEqual(err.lessons, [
        { lessonId: "01_04", status: "stale", reason: "script changed since split" },
        { lessonId: "02_01", status: "not-split", reason: "not split" },
      ]);
      return true;
    });
    assert.equal(translation.calls, 0);
    assert.equal((await db.select().from(processingJobs)).length, 0);
  });

  test("lesson translation refuses a lesson that isn't split", async () => {
    await seedLesson(db, "C1", "02_01");
    await assert.rejects(translateLessonSegments(deps, "02_01", "fr"), LessonsNotSplitError);
    assert.equal(translation.calls, 0);
  });

  test("a split course translates without proofreading or touching the scripts", async () => {
    await seedLesson(db, "C1", "01_01", { script: "One. Tow.", split: ["One.", "Tow."] });
    const proofreader = fakeProofreader([{ original: "Tow", corrected: "Two", reason: "typo", needsReview: false }]);

    // Extra deps are ignored: translation has no proofreading step any more.
    const job = await startCourseTranslationJob({ ...deps, scriptProofreader: proofreader } as CourseTranslationJobDeps, "C1", "fr");
    const done = await waitForJob(db, job.id);

    assert.equal(done.status, "completed", JSON.stringify(done.progress));
    assert.deepEqual(done.progress.succeeded, ["01_01"]);
    assert.deepEqual(proofreader.calls, []);
    const [lesson] = await db.select().from(lessons).where(eq(lessons.id, "01_01"));
    assert.equal(lesson.scriptText, "One. Tow.");
    assert.equal(lesson.scriptSourceText, null);
    assert.equal((await db.select().from(segmentTranslations)).length, 2);
  });
});
