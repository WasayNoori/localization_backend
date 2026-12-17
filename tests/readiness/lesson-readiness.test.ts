import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { Database } from "../../src/db/client.js";
import { DbLessonReadinessService } from "../../src/services/readiness/DbLessonReadinessService.js";
import { classifyLesson, countReadiness, notSplitLessons } from "../../src/services/readiness/lessonReadiness.js";
import { seedClip, seedCourse, seedLesson, seedTranslation, segmentIdsOf } from "../helpers/fixtures.js";
import { createTestDb } from "../helpers/test-db.js";

const t0 = new Date("2026-01-01T00:00:00Z");
const t1 = new Date("2026-01-02T00:00:00Z");

describe("classifyLesson", () => {
  test("no script and never split → no-script", () => {
    assert.equal(classifyLesson({ hasScript: false, parsedAt: null, scriptUpdatedAt: null, segmentCount: 0 }), "no-script");
  });
  test("script, never split → not-split", () => {
    assert.equal(classifyLesson({ hasScript: true, parsedAt: null, scriptUpdatedAt: t0, segmentCount: 0 }), "not-split");
  });
  test("split after the last script change → split", () => {
    assert.equal(classifyLesson({ hasScript: true, parsedAt: t1, scriptUpdatedAt: t0, segmentCount: 3 }), "split");
  });
  test("script changed after the split → stale", () => {
    assert.equal(classifyLesson({ hasScript: true, parsedAt: t0, scriptUpdatedAt: t1, segmentCount: 3 }), "stale");
  });
  test("segments without parsed_at (imported) count as split", () => {
    assert.equal(classifyLesson({ hasScript: true, parsedAt: null, scriptUpdatedAt: t1, segmentCount: 2 }), "split");
  });
});

describe("DbLessonReadinessService", () => {
  let db: Database;
  let close: () => Promise<void>;
  before(async () => {
    ({ db, close } = await createTestDb());
    const c = await seedCourse(db);
    await seedLesson(db, c, "01_01", { script: null });
    await seedLesson(db, c, "01_02");
    await seedLesson(db, c, "01_03", { split: ["A.", "B."] });
    await seedLesson(db, c, "01_04", { split: ["A.", "B.", "C."], stale: true });
    const [s1, s2] = await segmentIdsOf(db, "01_04");
    await seedTranslation(db, s1, "fr");
    await seedTranslation(db, s2, "fr");
    await seedTranslation(db, s1, "es");
    await seedClip(db, s1, "fr");
    await seedClip(db, s2, "fr", "superseded");
  });
  after(() => close());

  test("statuses in course order, with re-split loss for split lessons", async () => {
    const readiness = await new DbLessonReadinessService(db).forCourse("C1");
    assert.deepEqual(
      readiness.map((r) => [r.lessonId, r.status]),
      [
        ["01_01", "no-script"],
        ["01_02", "not-split"],
        ["01_03", "split"],
        ["01_04", "stale"],
      ]
    );
    assert.equal(readiness[0].loss, null);
    assert.equal(readiness[1].loss, null);
    assert.deepEqual(readiness[2].loss, { segments: 2, translations: {}, activeClips: 0 });
    // Superseded clips don't count.
    assert.deepEqual(readiness[3].loss, { segments: 3, translations: { fr: 2, es: 1 }, activeClips: 1 });
    assert.equal(readiness[3].granularity, "segment");
  });

  test("counts and the reasons that block translation", async () => {
    const readiness = await new DbLessonReadinessService(db).forCourse("C1");
    assert.deepEqual(countReadiness(readiness), { total: 4, split: 1, notSplit: 1, stale: 1, noScript: 1 });
    assert.deepEqual(notSplitLessons(readiness), [
      { lessonId: "01_01", status: "no-script", reason: "no script" },
      { lessonId: "01_02", status: "not-split", reason: "not split" },
      { lessonId: "01_04", status: "stale", reason: "script changed since split" },
    ]);
  });

  test("forLessons keeps the given order and leaves out unknown ids", async () => {
    const readiness = await new DbLessonReadinessService(db).forLessons(["01_03", "nope", "01_01"]);
    assert.deepEqual(readiness.map((r) => r.lessonId), ["01_03", "01_01"]);
  });
});
