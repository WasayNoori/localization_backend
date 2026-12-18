// Seed rows and fake external services for tests.
import { eq } from "drizzle-orm";
import type { Database } from "../../src/db/client.js";
import { courseLessons, courses, lessons, lessonSegments, processingJobs, segmentTranslations, ttsClips } from "../../src/db/schema.js";
import type { INlpService } from "../../src/interfaces/INlpService.js";
import type { IScriptProofreader, ScriptCorrection } from "../../src/interfaces/IScriptProofreader.js";
import type { ITranslationReviewer } from "../../src/interfaces/ITranslationReviewer.js";
import type { ITranslationService } from "../../src/interfaces/ITranslationService.js";

const HOUR = 3600_000;

export async function seedCourse(db: Database, courseId = "C1"): Promise<string> {
  await db.insert(courses).values({ id: courseId, courseName: `Course ${courseId}` });
  return courseId;
}

/** A lesson in the course, in insertion order. `split` adds segments (and parsed_at); `stale` bumps the script after the split. */
export async function seedLesson(
  db: Database,
  courseId: string,
  id: string,
  state: { script?: string | null; split?: string[]; stale?: boolean; proofread?: boolean } = {}
): Promise<void> {
  const script = state.script === undefined ? `Script of ${id}. Second sentence.` : state.script;
  const parsedAt = state.split ? new Date(Date.now() - 2 * HOUR) : null;
  await db.insert(lessons).values({
    id,
    lessonName: `Lesson ${id}`,
    scriptText: script,
    scriptSourceText: state.proofread ? script : null,
    parsedAt,
    scriptUpdatedAt: state.stale ? new Date(Date.now() - HOUR) : parsedAt ? new Date(parsedAt.getTime() - HOUR) : null,
  });
  const position = (await db.select().from(courseLessons).where(eq(courseLessons.courseId, courseId))).length + 1;
  await db.insert(courseLessons).values({ courseId, lessonId: id, position });
  if (state.split?.length) {
    await db.insert(lessonSegments).values(state.split.map((text, sequenceIndex) => ({ lessonId: id, sequenceIndex, text })));
  }
}

export async function segmentIdsOf(db: Database, lessonId: string): Promise<string[]> {
  return (await db.select({ id: lessonSegments.id }).from(lessonSegments).where(eq(lessonSegments.lessonId, lessonId))).map((r) => r.id);
}

export async function seedTranslation(db: Database, segmentId: string, targetLanguage: string): Promise<void> {
  await db.insert(segmentTranslations).values({ segmentId, targetLanguage, translatedText: `[${targetLanguage}]` });
}

export async function seedClip(db: Database, segmentId: string, language: string, qcStatus = "pass"): Promise<void> {
  await db.insert(ttsClips).values({
    segmentId,
    language,
    sentenceText: "x",
    seed: 1,
    voiceId: "v",
    modelId: "m",
    voiceSettings: { stability: 0.5, similarityBoost: 0.75 },
    audioFormat: "mp3",
    qcStatus,
    generationAttempt: 1,
  });
}

export async function seedActiveJob(db: Database, courseId: string, type: string, targetLanguage: string | null = "fr"): Promise<void> {
  await db.insert(processingJobs).values({
    scope: "course",
    targetId: courseId,
    type,
    targetLanguage,
    status: "running",
    progress: { total: 0, succeeded: [], failed: [] },
  });
}

/** Waits until the job leaves pending/running. */
export async function waitForJob(db: Database, jobId: string, timeoutMs = 5000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const [job] = await db.select().from(processingJobs).where(eq(processingJobs.id, jobId));
    if (job.status !== "pending" && job.status !== "running") return job;
    if (Date.now() > until) throw new Error(`Job ${jobId} still ${job.status}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Splits on ". " — one piece per sentence. */
export const fakeNlp: INlpService = {
  async segment(text, options) {
    const sentences = text.split(/(?<=\.)\s+/).filter(Boolean);
    return { sentences, granularity: options?.granularity ?? "segment", originalLength: text.length, grammarCorrected: false };
  },
};

/** Records calls; proposes the given corrections for every script. */
export function fakeProofreader(corrections: ScriptCorrection[] = []): IScriptProofreader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async proofread({ lessonId }) {
      calls.push(lessonId);
      return corrections;
    },
  };
}

/** Prefixes the language; counts calls. */
export function fakeTranslation(): ITranslationService & { calls: number } {
  const svc = {
    calls: 0,
    async translate(r: { text: string; targetLanguage: string }) {
      svc.calls++;
      return { translatedText: `[${r.targetLanguage}] ${r.text}` };
    },
    async translateMany(r: { texts: string[]; targetLanguage: string }) {
      svc.calls++;
      return { translatedTexts: r.texts.map((t) => `[${r.targetLanguage}] ${t}`) };
    },
    async listGlossaries() {
      return [];
    },
  };
  return svc;
}

export const okReviewer: ITranslationReviewer = {
  async review(request) {
    return request.items.map((i) => ({ key: i.key, flagged: false, reason: null, suggestion: null, instruction: null }));
  },
};
