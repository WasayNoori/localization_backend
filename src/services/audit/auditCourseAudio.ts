// src/services/audit/auditCourseAudio.ts
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { courses, lessons, lessonSegments, segmentTranslations, ttsClips } from "../../db/schema.js";
import type { IFileStorageService, StoredItem } from "../../interfaces/IFileStorageService.js";
import type { ICourseAuditCheck } from "../../interfaces/ICourseAuditCheck.js";
import { courseLessonOrder } from "../translation/translateCourseLessons.js";
import { clipFileName, clipsDirInCourse, languageFolder, lessonDirInCourse, segmentsFileName } from "../output/outputLayout.js";

export interface AuditCourseAudioDeps {
  db: Database;
  fileStorageService: IFileStorageService;
  /** Course-level checks run besides audio (app.courseAuditChecks: outline, quiz…). */
  courseAuditChecks?: ICourseAuditCheck[];
}

export interface CourseAudioAudit {
  courseId: string;
  language: string;
  checkedAt: string;
  /** True when the language is complete: nothing missing and nothing wrong. */
  ok: boolean;
  lessons: number;
  /** Lessons with nothing missing and nothing wrong. */
  lessonsOk: number;
  totals: { segments: number; clipsInDb: number; clipsInBox: number };
  /** Something is there but wrong (a clip in Box isn't the one the database points to, failed QC…). */
  problems: { lessonId?: string; problem: string }[];
  /**
   * Not done yet — incomplete, not an error ("Missing script", "Missing
   * audio", "Missing quiz"…). Grouped: one entry per kind, with the lessons
   * it applies to (none = course-level, e.g. the quiz).
   */
  missing: MissingGroup[];
  /** Worth a look, but not wrong in themselves (e.g. a gap in lesson numbering, an extra file). */
  warnings: { lessonId?: string; warning: string }[];
}

export interface MissingGroup {
  /** Short label, e.g. "Missing script". */
  what: string;
  /** Where/how, for course-level items (e.g. the quiz workbook's Box path). */
  detail?: string;
  lessonIds: string[];
}

export class AuditError extends Error {
  constructor(public readonly statusCode: 400 | 404, message: string) {
    super(message);
  }
}

/**
 * Checks that a course's audio for one language is complete and in place:
 * for every lesson, the database has one Box-linked clip per segment, and
 * Box has the lesson folder, its Segments.txt and exactly the clips
 * 001…N — each the file the database points to. Also warns about gaps in
 * lesson numbering (25Sim03_01, 25Sim03_03 — no 03_02) and lesson folders in
 * Box that aren't in the course. Then the course-level checks (outline
 * translated and in Box, quiz workbook in Box — translated languages only);
 * their findings have no lessonId and start with the check's name. Reads Box
 * fresh; changes nothing.
 *
 * Two kinds of finding: `missing` = not done yet (no script, not split, not
 * translated, no audio yet) — the course is incomplete, nothing failed;
 * `problems` = something exists but is wrong. Both keep `ok` false; only
 * problems fail the audio job.
 */
export async function auditCourseAudio(deps: AuditCourseAudioDeps, courseId: string, language: string): Promise<CourseAudioAudit> {
  const { db, fileStorageService: box } = deps;
  const [course] = await db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
  if (!course) throw new AuditError(404, `No course with id "${courseId}"`);
  if (!course.boxFolderId) throw new AuditError(400, `Course "${courseId}" has no Box folder`);

  const audit: CourseAudioAudit = {
    courseId,
    language,
    checkedAt: new Date().toISOString(),
    ok: false,
    lessons: 0,
    lessonsOk: 0,
    totals: { segments: 0, clipsInDb: 0, clipsInBox: 0 },
    problems: [],
    missing: [],
    warnings: [],
  };
  const missingByWhat = new Map<string, MissingGroup>();
  const addMissing = (what: string, lessonId?: string, detail?: string) => {
    const group = missingByWhat.get(what) ?? { what, ...(detail ? { detail } : {}), lessonIds: [] };
    if (lessonId) group.lessonIds.push(lessonId);
    missingByWhat.set(what, group);
  };
  const lessonIds = await courseLessonOrder(db, courseId);
  audit.lessons = lessonIds.length;
  audit.warnings.push(...numberingGaps(lessonIds).map((warning) => ({ warning })));

  for (const check of deps.courseAuditChecks ?? []) {
    try {
      const found = await check.check({ db, fileStorageService: box, course: { id: course.id, boxFolderId: course.boxFolderId, mondayBoardId: course.mondayBoardId }, language });
      audit.problems.push(...found.problems.map((p) => ({ problem: `${check.name}: ${p}` })));
      for (const m of found.missing) addMissing(m.what, undefined, m.detail);
      audit.warnings.push(...found.warnings.map((w) => ({ warning: `${check.name}: ${w}` })));
    } catch (err) {
      audit.problems.push({ problem: `${check.name}: check couldn't run — ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  // No language folder isn't a finding by itself: each lesson below reports
  // its own state (no audio yet = missing; clips the database says are in Box = problem).
  const languageFolderId = await box.findFolderPath(course.boxFolderId, [languageFolder(language)]);
  if (languageFolderId) {
    const inCourse = new Set(lessonIds);
    for (const item of await box.listItems(languageFolderId)) {
      if (item.type === "folder" && !inCourse.has(item.name)) {
        audit.warnings.push({ lessonId: item.name, warning: `Folder ${languageFolder(language)}/${item.name} in Box isn't a lesson of this course` });
      }
    }
  }

  for (const lessonId of lessonIds) {
    const found = await auditLesson(deps, course.boxFolderId, languageFolderId !== null, lessonId, language, audit);
    audit.problems.push(...found.problems.map((problem) => ({ lessonId, problem })));
    for (const m of found.missing) addMissing(m, lessonId);
    if (!found.problems.length && !found.missing.length) audit.lessonsOk++;
  }
  audit.missing = [...missingByWhat.values()];
  audit.ok = audit.problems.length === 0 && audit.missing.length === 0;
  return audit;
}

interface LessonFindings {
  problems: string[];
  /** Same text for the same kind across lessons, so they group (segment ranges make partial ones their own group). */
  missing: string[];
}

async function auditLesson(
  deps: AuditCourseAudioDeps,
  courseFolderId: string,
  languageFolderInBox: boolean,
  lessonId: string,
  language: string,
  audit: CourseAudioAudit
): Promise<LessonFindings> {
  const { db, fileStorageService: box } = deps;
  const problems: string[] = [];
  const missing: string[] = [];
  const target = { lessonId, language };

  const segments = await db
    .select({ id: lessonSegments.id })
    .from(lessonSegments)
    .where(eq(lessonSegments.lessonId, lessonId))
    .orderBy(asc(lessonSegments.sequenceIndex));
  if (!segments.length) {
    // Parsing reads script_text, falling back to the Box source script.
    const [lesson] = await db.select({ scriptText: lessons.scriptText, boxFileId: lessons.boxFileId }).from(lessons).where(eq(lessons.id, lessonId)).limit(1);
    return { problems, missing: [lesson?.scriptText || lesson?.boxFileId ? "Not split" : "Missing script"] };
  }
  audit.totals.segments += segments.length;
  const segmentIds = segments.map((s) => s.id);

  // Audio skips a lesson not fully translated, so it can't have clips yet.
  if (language !== "en") {
    const translated = await db
      .select({ segmentId: segmentTranslations.segmentId })
      .from(segmentTranslations)
      .where(and(eq(segmentTranslations.targetLanguage, language), inArray(segmentTranslations.segmentId, segmentIds)));
    if (translated.length < segments.length) return { problems, missing: ["Missing translation"] };
  }

  // Database: one active (not superseded) clip per segment, with a Box file id.
  const clips = await db
    .select({ segmentId: ttsClips.segmentId, boxFileId: ttsClips.boxFileId, qcStatus: ttsClips.qcStatus })
    .from(ttsClips)
    .where(and(eq(ttsClips.language, language), ne(ttsClips.qcStatus, "superseded"), inArray(ttsClips.segmentId, segmentIds)));
  if (!clips.length) return { problems, missing: ["Missing audio"] };

  const clipBySegment = new Map<string, (typeof clips)[number]>();
  for (const c of clips) {
    if (clipBySegment.has(c.segmentId)) problems.push(`Segment ${segmentNumberOf(segments, c.segmentId)} has more than one active clip`);
    clipBySegment.set(c.segmentId, c);
  }
  const expectedIds = new Map<string, string>(); // clip file name → Box file id the database expects
  const noClip: number[] = [];
  const noBoxId: number[] = [];
  const qcFailed: number[] = [];
  segments.forEach((s, i) => {
    const clip = clipBySegment.get(s.id);
    if (!clip) return void noClip.push(i + 1);
    if (clip.qcStatus === "fail") qcFailed.push(i + 1);
    if (!clip.boxFileId) return void noBoxId.push(i + 1);
    audit.totals.clipsInDb++;
    expectedIds.set(clipFileName(target, i + 1), clip.boxFileId);
  });
  if (noClip.length) missing.push(`Missing clip(s) ${ranges(noClip)} of ${segments.length}`);
  if (noBoxId.length) problems.push(`Clip(s) ${ranges(noBoxId)} not in Box (no Box file id)`);
  if (qcFailed.length) problems.push(`Clip(s) ${ranges(qcFailed)} failed QC`);
  if (!expectedIds.size) return { problems, missing };

  // Box: lesson folder, Segments.txt, and exactly clips 001…N, each the file the database points to.
  // From here the database says clips are in Box, so whatever Box lacks is a problem.
  const lessonFolderId = languageFolderInBox ? await box.findFolderPath(courseFolderId, lessonDirInCourse(target)) : null;
  if (!lessonFolderId) return { problems: [...problems, `No lesson folder ${lessonDirInCourse(target).join("/")} in Box`], missing };
  const lessonItems = byName(await box.listItems(lessonFolderId));
  if (lessonItems.get(segmentsFileName(target))?.type !== "file") missing.push(`Missing ${segmentsFileName(target)}`);

  const clipsFolderName = clipsDirInCourse(target).at(-1)!;
  const clipsFolder = lessonItems.get(clipsFolderName);
  if (clipsFolder?.type !== "folder") return { problems: [...problems, `No "${clipsFolderName}" folder in Box`], missing };
  const files = byName((await box.listItems(clipsFolder.id)).filter((i) => i.type === "file"));

  const missingInBox: number[] = [];
  const wrongFile: number[] = [];
  for (let n = 1; n <= segments.length; n++) {
    const name = clipFileName(target, n);
    const file = files.get(name);
    const expected = expectedIds.get(name);
    if (!file) {
      // Only a clip the database says is in Box; one not generated yet is already missing above.
      if (expected) missingInBox.push(n);
      continue;
    }
    audit.totals.clipsInBox++;
    if (expected && expected !== file.id) wrongFile.push(n);
  }
  if (missingInBox.length) problems.push(`Clip file(s) ${ranges(missingInBox)} missing in Box (the database says they're there)`);
  if (wrongFile.length) problems.push(`Clip(s) ${ranges(wrongFile)}: the Box file isn't the one the database points to`);

  const expectedNames = new Set(Array.from({ length: segments.length }, (_, i) => clipFileName(target, i + 1)));
  const extra = [...files.keys()].filter((name) => !expectedNames.has(name)).sort();
  if (extra.length) {
    audit.warnings.push({ lessonId, warning: `Extra file(s) in "${clipsFolderName}": ${extra.join(", ")} (left from an earlier, longer version?)` });
  }
  return { problems, missing };
}

const byName = (items: StoredItem[]) => new Map(items.map((i) => [i.name, i]));

const segmentNumberOf = (segments: { id: string }[], segmentId: string) => segments.findIndex((s) => s.id === segmentId) + 1;

/** [1,2,3,5,7,8] → "001–003, 005, 007–008" */
function ranges(numbers: number[]): string {
  const pad = (n: number) => String(n).padStart(3, "0");
  const out: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
    out.push(i === j ? pad(numbers[i]) : `${pad(numbers[i])}–${pad(numbers[j])}`);
    i = j;
  }
  return out.join(", ");
}

/**
 * Gaps in lesson numbering, from ids ending in <section>_<lesson>
 * (25Sim03_01): a section missing from the sequence, or a lesson number
 * skipped within a section. Ids that don't follow the pattern are ignored.
 */
export function numberingGaps(lessonIds: string[]): string[] {
  const bySection = new Map<number, Set<number>>();
  let prefix = "";
  for (const id of lessonIds) {
    const m = /^(.*?)(\d+)_(\d+)$/.exec(id);
    if (!m) continue;
    prefix ||= m[1];
    const section = Number(m[2]);
    if (!bySection.has(section)) bySection.set(section, new Set());
    bySection.get(section)!.add(Number(m[3]));
  }
  const gaps: string[] = [];
  const two = (n: number) => String(n).padStart(2, "0");
  const sections = [...bySection.keys()].sort((a, b) => a - b);
  for (let s = 1; s <= (sections.at(-1) ?? 0); s++) {
    const lessons = bySection.get(s);
    if (!lessons) {
      gaps.push(`No lessons numbered ${prefix}${two(s)}_xx — section ${s} skipped?`);
      continue;
    }
    const max = Math.max(...lessons);
    const missing = Array.from({ length: max }, (_, i) => i + 1).filter((n) => !lessons.has(n));
    if (missing.length) gaps.push(`Lesson number(s) skipped in section ${s}: ${missing.map((n) => `${prefix}${two(s)}_${two(n)}`).join(", ")}`);
  }
  return gaps;
}
