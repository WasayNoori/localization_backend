import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { Database } from "../../src/db/client.js";
import type { ITranslationReviewer } from "../../src/interfaces/ITranslationReviewer.js";
import type { ITranslationService } from "../../src/interfaces/ITranslationService.js";
import { getCourseStructure } from "../../src/services/catalog/getCourseStructure.js";
import { correctScaffolding } from "../../src/services/translation/correctScaffolding.js";
import { translateCourseScaffolding } from "../../src/services/translation/translateScaffolding.js";
import { seedCourse, seedLesson } from "../helpers/fixtures.js";
import { createTestDb } from "../helpers/test-db.js";

/** Prefixes the language; with custom instructions (a retry) it prefixes "[fr*]". Counts calls. */
function fakeDeepL(): ITranslationService & { calls: number; instructions: string[][] } {
  const svc = {
    calls: 0,
    instructions: [] as string[][],
    async translate(r: { text: string; targetLanguage: string }) {
      return { translatedText: `[${r.targetLanguage}] ${r.text}` };
    },
    async translateMany(r: { texts: string[]; targetLanguage: string; customInstructions?: string[] }) {
      svc.calls++;
      if (r.customInstructions) svc.instructions.push(r.customInstructions);
      const tag = r.customInstructions?.length ? `[${r.targetLanguage}*]` : `[${r.targetLanguage}]`;
      return { translatedTexts: r.texts.map((t) => `${tag} ${t}`) };
    },
    async listGlossaries() {
      return [];
    },
  };
  return svc;
}

/**
 * Flags L_02's and L_03's names (with a suggestion and an instruction). A DeepL
 * retry ("*") passes for L_02; L_03 stays flagged even after the retry.
 */
function fakeReviewer(): ITranslationReviewer & { calls: number; seen: string[] } {
  const r = {
    calls: 0,
    seen: [] as string[],
    async review(request: Parameters<ITranslationReviewer["review"]>[0]) {
      r.calls++;
      r.seen.push(...request.items.map((i) => i.key));
      return request.items.map((i) => {
        const bad = (i.key === "lessonName:L_02" && !i.translation.includes("*")) || i.key === "lessonName:L_03";
        return bad
          ? { key: i.key, flagged: true, reason: "data became references", suggestion: `Claude fix ${i.key}`, instruction: 'Translate "data" as "données".' }
          : { key: i.key, flagged: false, reason: null, suggestion: null, instruction: null };
      });
    },
  };
  return r;
}

describe("scaffolding review: DeepL retry, then Claude's suggestion", () => {
  let db: Database;
  let close: () => Promise<void>;
  before(async () => {
    ({ db, close } = await createTestDb());
    await seedCourse(db, "S");
    await seedLesson(db, "S", "L_01");
    await seedLesson(db, "S", "L_02");
    await seedLesson(db, "S", "L_03");
  });
  after(() => close());

  const lessonTranslation = async (id: string) => {
    const course = (await getCourseStructure(db, "S"))!;
    const lesson = [...course.sections.flatMap((s) => s.lessons), ...course.unsectionedLessons].find((l) => l.id === id)!;
    return lesson.translations.find((t) => t.language === "fr")!;
  };

  test("a passing DeepL retry becomes the suggestion; otherwise Claude's; DeepL's first text stays stored", async () => {
    const deepl = fakeDeepL();
    const r = await translateCourseScaffolding({ db, translationService: deepl, translationReviewer: fakeReviewer() }, "S", "fr");
    assert.deepEqual(deepl.instructions, [['Translate "data" as "données".'], ['Translate "data" as "données".']]);
    assert.equal(r.review.retried, 2);
    assert.equal(r.review.retryFixed, 1);

    const l2 = await lessonTranslation("L_02");
    assert.equal(l2.lessonName, "[fr] Lesson L_02");
    assert.equal(l2.review.status, "flagged");
    assert.deepEqual(l2.review.suggestion, { lessonName: { text: "[fr*] Lesson L_02", source: "deepl" } });

    const l3 = await lessonTranslation("L_03");
    assert.deepEqual(l3.review.suggestion, { lessonName: { text: "Claude fix lessonName:L_03", source: "claude" } });
    assert.equal((await lessonTranslation("L_01")).review.suggestion, null);
  });

  test("mode flagged re-checks only flagged rows; DeepL only for the retries", async () => {
    const reviewer = fakeReviewer();
    const deepl = fakeDeepL();
    const r = await translateCourseScaffolding({ db, translationService: deepl, translationReviewer: reviewer }, "S", "fr", "flagged");
    assert.deepEqual(reviewer.seen.slice(0, 2), ["lessonName:L_02", "lessonName:L_03"]);
    assert.equal(deepl.calls, 2);
    assert.equal(r.rechecked, 2);
    assert.equal(r.review.retryFixed, 1);
  });

  test("a hand correction clears the flag and its suggestion", async () => {
    await correctScaffolding(db, "S", "fr", { lessons: [{ lessonId: "L_02", lessonName: "Données corrigées" }] });
    const review = (await lessonTranslation("L_02")).review;
    assert.equal(review.status, null);
    assert.equal(review.suggestion, null);
  });
});
