import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { Database } from "../../src/db/client.js";
import { lessons, lessonSegments, processingJobs, segmentTranslations } from "../../src/db/schema.js";
import { JobConflictError } from "../../src/services/jobs/courseJobQueue.js";
import { previewCourseSplit, startCourseSplitJob, type CourseSplitJobDeps } from "../../src/services/jobs/courseSplitJob.js";
import { splitLesson, SplitLessonError } from "../../src/services/parsing/splitLesson.js";
import { DbLessonReadinessService } from "../../src/services/readiness/DbLessonReadinessService.js";
import { fakeNlp, fakeProofreader, seedActiveJob, seedCourse, seedLesson, seedTranslation, segmentIdsOf, waitForJob } from "../helpers/fixtures.js";
import { createTestDb } from "../helpers/test-db.js";

describe("course split job", () => {
  let db: Database;
  let close: () => Promise<void>;
  let deps: CourseSplitJobDeps;

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    deps = { db, nlpService: fakeNlp, lessonReadiness: new DbLessonReadinessService(db) };
    const c = await seedCourse(db);
    await seedLesson(db, c, "01_01", { script: null });
    await seedLesson(db, c, "01_02", { script: "One. Two. Three." });
    await seedLesson(db, c, "01_03", { split: ["Kept as is."] });
    await seedLesson(db, c, "01_04", { script: "New one. New two.", split: ["Old."], stale: true });
    await seedTranslation(db, (await segmentIdsOf(db, "01_04"))[0], "fr");
  });
  afterEach(() => close());

  const segmentTexts = async (lessonId: string) =>
    (await db.select().from(lessonSegments).where(eq(lessonSegments.lessonId, lessonId))).sort((a, b) => a.sequenceIndex - b.sequenceIndex).map((s) => s.text);

  test("splits not-split lessons, skips split, stale and no-script ones", async () => {
    const job = await startCourseSplitJob(deps, "C1", { proofread: false, resplitStale: false });
    assert.equal(job.type, "parse");
    assert.equal(job.targetLanguage, null);
    const done = await waitForJob(db, job.id);

    assert.equal(done.status, "completed");
    assert.deepEqual(done.progress.succeeded, ["01_02"]);
    assert.deepEqual(done.progress.skipped, [
      { lessonId: "01_01", reason: "no script" },
      { lessonId: "01_03", reason: "already split" },
      { lessonId: "01_04", reason: "script changed since split; re-split not requested" },
    ]);
    assert.deepEqual(await segmentTexts("01_02"), ["One.", "Two.", "Three."]);
    assert.deepEqual(await segmentTexts("01_03"), ["Kept as is."]);
    assert.deepEqual(await segmentTexts("01_04"), ["Old."]);
  });

  test("resplitStale re-splits stale lessons, deleting their translations", async () => {
    const job = await startCourseSplitJob(deps, "C1", { proofread: false, resplitStale: true, granularity: "sentence" });
    const done = await waitForJob(db, job.id);

    assert.deepEqual(done.progress.succeeded, ["01_02", "01_04"]);
    assert.deepEqual(done.progress.stats, { proofread: 0, fixesApplied: 0, split: 1, resplit: 1 });
    assert.deepEqual(await segmentTexts("01_04"), ["New one.", "New two."]);
    assert.equal((await db.select().from(segmentTranslations)).length, 0);
    const [row] = await db.select().from(lessonSegments).where(eq(lessonSegments.lessonId, "01_04")).limit(1);
    assert.equal(row.granularity, "sentence");
    const after = await deps.lessonReadiness.forCourse("C1");
    assert.deepEqual(after.map((r) => r.status), ["no-script", "split", "split", "split"]);
  });

  test("dryRun previews actions and what a re-split deletes, changing nothing", async () => {
    const plan = await previewCourseSplit(deps, "C1", { proofread: false, resplitStale: true });
    assert.deepEqual(plan.lessons.map((l) => [l.lessonId, l.action]), [
      ["01_01", "skip"],
      ["01_02", "split"],
      ["01_03", "skip"],
      ["01_04", "resplit"],
    ]);
    assert.deepEqual(plan.totals.loss, { segments: 1, translations: { fr: 1 }, activeClips: 0 });
    assert.equal((await db.select().from(processingJobs)).length, 0);
    assert.deepEqual(await segmentTexts("01_04"), ["Old."]);
  });

  for (const type of ["translate", "generate"]) {
    test(`refuses while a ${type} job is active for the course`, async () => {
      await seedActiveJob(db, "C1", type);
      await assert.rejects(startCourseSplitJob(deps, "C1", { proofread: false, resplitStale: false }), JobConflictError);
      assert.equal((await db.select().from(processingJobs).where(eq(processingJobs.type, "parse"))).length, 0);
    });
  }

  test("proofreads only the lessons it splits, once", async () => {
    const proofreader = fakeProofreader([{ original: "Tow", corrected: "Two", reason: "typo", needsReview: false }]);
    await db.update(lessons).set({ scriptText: "One. Tow. Three." }).where(eq(lessons.id, "01_02"));
    const job = await startCourseSplitJob({ ...deps, scriptProofreader: proofreader }, "C1", { proofread: true, resplitStale: false });
    const done = await waitForJob(db, job.id);

    assert.deepEqual(proofreader.calls, ["01_02"]);
    assert.equal(done.progress.stats?.fixesApplied, 1);
    assert.deepEqual(await segmentTexts("01_02"), ["One.", "Two.", "Three."]);
    const [lesson] = await db.select().from(lessons).where(eq(lessons.id, "01_02"));
    assert.equal(lesson.scriptSourceText, "One. Tow. Three.");
    // The fix happened before the split, so the lesson is split, not stale.
    assert.equal((await deps.lessonReadiness.forLessons(["01_02"]))[0].status, "split");
  });
});

describe("lesson split", () => {
  let db: Database;
  let close: () => Promise<void>;
  let deps: Parameters<typeof splitLesson>[0];

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    deps = { db, nlpService: fakeNlp, lessonReadiness: new DbLessonReadinessService(db) };
    const c = await seedCourse(db);
    await seedLesson(db, c, "01_01", { script: "A. B." });
    await seedLesson(db, c, "01_02", { script: "New. Text.", split: ["Old."], stale: true });
  });
  afterEach(() => close());

  test("splits a lesson that isn't split", async () => {
    const result = await splitLesson(deps, "01_01");
    assert.equal(result.segmentCount, 2);
  });

  test("a stale lesson needs resplit: true", async () => {
    await assert.rejects(splitLesson(deps, "01_02"), (err: unknown) => err instanceof SplitLessonError && err.statusCode === 409);
    const result = await splitLesson(deps, "01_02", { resplit: true });
    assert.equal(result.segmentCount, 2);
  });

  test("refused while a course job is active", async () => {
    await seedActiveJob(db, "C1", "generate");
    await assert.rejects(splitLesson(deps, "01_01"), JobConflictError);
  });
});
