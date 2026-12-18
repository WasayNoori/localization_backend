import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { Database } from "../../src/db/client.js";
import { courseLessons, courseTranslations, lessonTranslations, processingJobs, segmentTranslations } from "../../src/db/schema.js";
import { DbDashboardService } from "../../src/services/dashboard/DbDashboardService.js";
import { DbLessonReadinessService } from "../../src/services/readiness/DbLessonReadinessService.js";
import { seedActiveJob, seedCourse, seedLesson, seedTranslation, segmentIdsOf } from "../helpers/fixtures.js";
import { createTestDb } from "../helpers/test-db.js";

// Audits are checked "now" unless a test backdates them; jobs default to now too.
const CHECKED = new Date(Date.now() + 60_000).toISOString();
const audit = (ok: boolean, checkedAt = CHECKED) => ({
  ok,
  checkedAt,
  lessons: 1,
  lessonsOk: ok ? 1 : 0,
  totals: { segments: 1, clipsInDb: 1, clipsInBox: ok ? 1 : 0 },
  problems: ok ? [] : [{ lessonId: "A_01", problem: "clip missing in Box" }],
  warnings: [],
});

async function job(db: Database, courseId: string, type: string, lang: string | null, status: string, extra: object = {}, createdAt = new Date()) {
  await db.insert(processingJobs).values({
    scope: "course",
    targetId: courseId,
    type,
    targetLanguage: lang,
    status,
    progress: { total: 1, succeeded: [], failed: [], ...extra },
    createdAt,
    updatedAt: createdAt,
  });
}

describe("DbDashboardService", () => {
  let db: Database;
  let close: () => Promise<void>;
  const old = new Date(Date.now() - 86400_000);
  const older = new Date(Date.now() - 2 * 86400_000);
  before(async () => {
    ({ db, close } = await createTestDb());
    await seedCourse(db, "A");
    await seedLesson(db, "A", "A_01", { split: ["One.", "Two."] });
    await seedLesson(db, "A", "A_02", { split: ["X."], stale: true });
    await seedCourse(db, "B");
    await seedLesson(db, "B", "B_01");
    // A lesson in two courses counts once per course, its segments once.
    await db.insert(courseLessons).values({ courseId: "B", lessonId: "A_01", position: 2 });

    const [s1] = await segmentIdsOf(db, "A_01");
    await seedTranslation(db, s1, "fr");
    await db.update(segmentTranslations).set({ billedCharacters: 120 }).where(eq(segmentTranslations.segmentId, s1));

    await seedActiveJob(db, "A", "translate", "es");
    // fr translate: an old failure, then a newer success → not attention.
    await job(db, "A", "translate", "fr", "failed", { error: "old" }, older);
    await job(db, "A", "translate", "fr", "completed", {}, old);
    // fr audio: audit failed. A later Segments.txt-only job doesn't hide it.
    await job(db, "A", "generate", "fr", "completed", { audit: audit(false) }, old);
    await job(db, "A", "generate", "fr", "completed", { options: { segmentsOnly: "true" } });
    // B split failed.
    await job(db, "B", "parse", null, "failed", { error: "spaCy down" });
    // B en audio: lessons with no script yet are missing, not a failure → no attention.
    await job(db, "B", "generate", "en", "completed", {
      audit: { ...audit(false), problems: [], missing: [{ what: "Missing script", lessonIds: ["B_01"] }, { what: "Missing quiz", lessonIds: [] }] },
    });
    // B es audio failed only by its audit's problems → one audit-failed item, no failed-job.
    await job(db, "B", "generate", "es", "failed", { audit: audit(false) });
    // A de audio failed by its audit, then the quiz finished later → audit out of date: no attention, audio not "failed".
    await job(db, "A", "generate", "de", "failed", { audit: audit(false, older.toISOString()) }, older);
    await job(db, "A", "quiz", "de", "completed");

    await db.insert(courseTranslations).values({ courseId: "A", targetLanguage: "fr", courseName: "Cours A", sourceCourseName: "Course A" });
    await db.insert(lessonTranslations).values([
      { lessonId: "A_01", targetLanguage: "fr", lessonName: "L", sourceLessonName: "Lesson A_01", reviewStatus: "flagged" },
      { lessonId: "A_02", targetLanguage: "fr", lessonName: "L", sourceLessonName: "old English" },
    ]);
  });
  after(() => close());

  test("jobs in progress and recently completed", async () => {
    const d = await new DbDashboardService(db, new DbLessonReadinessService(db)).get();
    assert.deepEqual(d.inProgress.map((j) => [j.courseName, j.type, j.targetLanguage]), [["Course A", "translate", "es"]]);
    assert.equal(d.recentlyCompleted.length, 5);
    assert.ok(d.recentlyCompleted.every((j) => j.status === "completed"));
  });

  test("attention: newest failures, failed audit, stale lessons, flagged names", async () => {
    const d = await new DbDashboardService(db, new DbLessonReadinessService(db)).get();
    assert.deepEqual(
      d.attention.map((a) => [a.kind, a.courseId, a.language, a.count]),
      [
        ["failed-job", "B", null, 0],
        ["audit-failed", "A", "fr", 1],
        // A job failed only by its audit is that audit's item, not also a failed job; B en's missing work isn't listed.
        ["audit-failed", "B", "es", 1],
        ["stale-lessons", "A", null, 1],
        ["flagged-names", "A", "fr", 1],
        // A_01 sits in B too.
        ["flagged-names", "B", "fr", 1],
      ]
    );
    assert.equal(d.attention[0].detail, "spaCy down");
  });

  test("per course readiness and language state", async () => {
    const d = await new DbDashboardService(db, new DbLessonReadinessService(db)).get();
    const a = d.courses.find((c) => c.id === "A")!;
    const b = d.courses.find((c) => c.id === "B")!;
    assert.deepEqual(a.readiness, { total: 2, split: 1, notSplit: 0, stale: 1, noScript: 0 });
    assert.deepEqual(b.readiness, { total: 2, split: 1, notSplit: 1, stale: 0, noScript: 0 });
    assert.equal(a.scaffoldingTotal, 3);
    const fr = a.languages.find((l) => l.language === "fr")!;
    assert.equal(fr.translated, 1);
    // Course name + A_01 current; A_02's English changed since.
    assert.deepEqual(fr.scaffolding, { translated: 2, flagged: 1 });
    assert.deepEqual(fr.audit, { ok: false, problems: 1, missing: 0, checkedAt: CHECKED, outdated: false });
    // Missing work: one lesson + one course-level item.
    assert.deepEqual(b.languages.find((l) => l.language === "en")!.audit, { ok: false, problems: 0, missing: 2, checkedAt: CHECKED, outdated: false });
    assert.deepEqual(fr.latestJobs, { translate: "completed", generate: "completed" });
    const de = a.languages.find((l) => l.language === "de")!;
    assert.deepEqual(de.audit, { ok: false, problems: 1, missing: 0, checkedAt: older.toISOString(), outdated: true });
    assert.deepEqual(de.latestJobs, { generate: "completed", quiz: "completed" });
    assert.equal(a.languages[0].language, "en");
    assert.equal(a.languages[0].translated, 3);
    assert.equal(d.usage.deeplBilledCharactersThisMonth, 120);
  });
});
