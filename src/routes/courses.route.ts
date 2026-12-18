// src/routes/courses.route.ts
import type { FastifyInstance } from "fastify";
import {
  createCourse,
  updateCourseDetails,
  CourseDetailsError,
  type CourseDetailsInput,
  type NewCourseInput,
} from "../services/catalog/saveCourseDetails.js";
import { eq } from "drizzle-orm";
import { courses, courseLessons, lessons } from "../db/schema.js";
import { currentVoiceIdFor, findMissingSegments } from "../services/generation/findMissingSegments.js";
import {
  importCourseStructure,
  CourseImportValidationError,
  type ImportCourseInput,
} from "../services/catalog/importCourseStructure.js";
import { getCourseStructure, withReadiness } from "../services/catalog/getCourseStructure.js";
import { listCourses } from "../services/catalog/listCourses.js";
import { getCourseCharacterCounts, CharacterCountError } from "../services/catalog/getCourseCharacterCounts.js";
import { defaultEmptyBody } from "./default-empty-body.js";
import {
  translateCourseScaffolding,
  TranslateScaffoldingError,
  type ScaffoldingMode,
} from "../services/translation/translateScaffolding.js";
import { writeCourseSegmentsFiles, WriteSegmentsError } from "../services/output/writeCourseSegmentsFiles.js";
import { startCourseAudioJob, CourseAudioJobError } from "../services/jobs/courseAudioJob.js";
import { auditCourseAudio, AuditError } from "../services/audit/auditCourseAudio.js";
import { VoiceNotConfiguredError } from "../interfaces/IvoiceSettingsProvider.js";
import { startCourseTranslationJob, JobConflictError } from "../services/jobs/courseTranslationJob.js";
import { CourseSplitError, previewCourseSplit, startCourseSplitJob, type CourseSplitJobDeps } from "../services/jobs/courseSplitJob.js";
import { LessonsNotSplitError } from "../services/readiness/lessonReadiness.js";
import type { SegmentGranularity } from "../db/schema.js";
import { TranslateCourseError, type CourseTranslationMode } from "../services/translation/translateCourseLessons.js";
import { correctScaffolding, type ScaffoldingCorrections } from "../services/translation/correctScaffolding.js";
import { updateCourseScripts, CourseScriptsError, type CourseScriptInput } from "../services/catalog/updateCourseScripts.js";

const dryRunQuerystring = {
  type: "object",
  properties: { dryRun: { type: "boolean" } },
} as const;

const lessonImportSchema = {
  type: "object",
  required: ["id", "lessonName"],
  additionalProperties: false,
  properties: {
    id: { type: "string", minLength: 1 },
    lessonName: { type: "string", minLength: 1 },
    description: { type: "string" },
    tags: { type: "array", items: { type: "string" } },
  },
} as const;

const sectionImportSchema = {
  type: "object",
  required: ["sectionIndex", "title", "lessons"],
  additionalProperties: false,
  properties: {
    sectionIndex: { type: "integer", minimum: 1 },
    title: { type: "string", minLength: 1 },
    lessons: { type: "array", items: lessonImportSchema },
  },
} as const;

export async function coursesRoute(app: FastifyInstance) {
  // One actor, one action: load/refresh a whole course structure in one call
  // (see docs/decisions.md, "Course structure is imported in one call").
  app.post(
    "/courses/import",
    {
      schema: {
        description:
          "Idempotent upsert of a full course structure in one transaction: course details → ordered sections → " +
          "ordered lessons (names, descriptions, tags). Structure and metadata only — scripts come through " +
          "PUT /courses/:courseId/scripts (the console's script-file upload). The payload is the complete " +
          "desired structure — sections/memberships missing from it are removed from this course (lessons " +
          "themselves are never deleted). 400 on duplicate section indexes or " +
          "lesson ids. ?dryRun=true runs the same writes and rolls them back — a preview that returns the same " +
          "result shape (sectionsAdded/Removed, lessonsCreated/Updated/Unchanged/RemovedFromCourse, …) with " +
          "dryRun: true and nothing saved.",
        security: [{ apiKey: [] }],
        querystring: dryRunQuerystring,
        body: {
          type: "object",
          required: ["id", "courseName", "sections"],
          additionalProperties: false,
          properties: {
            id: { type: "string", minLength: 1 },
            courseName: { type: "string", minLength: 1 },
            description: { type: "string" },
            status: { type: "string", enum: ["Released", "Draft"] },
            boxFolderId: { type: "string" },
            mondayBoardId: { type: "string" },
            sections: { type: "array", items: sectionImportSchema },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { dryRun } = request.query as { dryRun?: boolean };
        const result = await importCourseStructure(app.db, request.body as ImportCourseInput, { dryRun });
        return reply.send(result);
      } catch (err) {
        if (err instanceof CourseImportValidationError) {
          return reply.code(400).send({ error: "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  const courseDetailsProperties = {
    courseName: { type: "string", minLength: 1 },
    description: { type: "string" },
    status: { type: "string", enum: ["Released", "Draft"] },
    boxFolderId: { type: "string" },
    mondayBoardId: { type: "string" },
  } as const;

  app.post(
    "/courses",
    {
      schema: {
        description:
          "Creates a course with its details only (id, name, description, status, Box folder) — sections and " +
          "lessons come in through POST /courses/import. The id is also the lesson-id prefix (25Sim → 25Sim01_01) " +
          "and can't change later: letters, digits, '-', '_'. boxFolderId is the course's top-level Box folder " +
          "(numeric); mondayBoardId the course's monday.com board (numeric). 201 created, 400 invalid, 409 id taken.",
        security: [{ apiKey: [] }],
        body: {
          type: "object",
          required: ["id", "courseName"],
          additionalProperties: false,
          properties: { id: { type: "string", minLength: 1 }, ...courseDetailsProperties },
        },
      },
    },
    async (request, reply) => {
      try {
        return reply.code(201).send(await createCourse(app.db, request.body as NewCourseInput));
      } catch (err) {
        if (err instanceof CourseDetailsError) return reply.code(err.statusCode).send({ error: "BadRequest", message: err.message });
        throw err;
      }
    }
  );

  app.patch(
    "/courses/:courseId",
    {
      // Editing details is how a Released course is set back to Draft.
      config: { courseLockExempt: true },
      schema: {
        description:
          "Edits a course's details: name, description (\"\" clears), status, boxFolderId and mondayBoardId (\"\" clears). " +
          "Omitted fields are unchanged; the id can't be changed. 400 invalid, 404 unknown course.",
        security: [{ apiKey: [] }],
        params: { type: "object", required: ["courseId"], properties: { courseId: { type: "string" } } },
        body: { type: "object", additionalProperties: false, properties: courseDetailsProperties },
      },
    },
    async (request, reply) => {
      const { courseId } = request.params as { courseId: string };
      try {
        return reply.send(await updateCourseDetails(app.db, courseId, request.body as CourseDetailsInput));
      } catch (err) {
        if (err instanceof CourseDetailsError) {
          return reply.code(err.statusCode).send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  // Different action from import (scripts arrive separately, often later),
  // and a partial payload must not touch structure — hence its own endpoint.
  app.put(
    "/courses/:courseId/scripts",
    {
      bodyLimit: 20 * 1024 * 1024,
      schema: {
        description:
          "Scripts-only upload for lessons already in the course: sets lessons.script_text (bumping " +
          "script_updated_at when the text actually changes). Structure and membership are untouched, so a " +
          "partial list is safe. All-or-nothing: 400 if any lessonId is duplicated or isn't in this course, 404 " +
          "if the course doesn't exist. Never parses — needsReparse lists changed scripts on parsed lessons. " +
          "?dryRun=true previews without saving.",
        security: [{ apiKey: [] }],
        querystring: dryRunQuerystring,
        params: {
          type: "object",
          required: ["courseId"],
          properties: { courseId: { type: "string" } },
        },
        body: {
          type: "object",
          required: ["scripts"],
          additionalProperties: false,
          properties: {
            scripts: {
              type: "array",
              items: {
                type: "object",
                required: ["lessonId", "scriptText"],
                additionalProperties: false,
                properties: {
                  lessonId: { type: "string", minLength: 1 },
                  scriptText: { type: "string", minLength: 1 },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { courseId } = request.params as { courseId: string };
      const { dryRun } = request.query as { dryRun?: boolean };
      const { scripts } = request.body as { scripts: CourseScriptInput[] };
      try {
        return reply.send(await updateCourseScripts(app.db, courseId, scripts, { dryRun }));
      } catch (err) {
        if (err instanceof CourseScriptsError) {
          return reply
            .code(err.statusCode)
            .send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    "/courses/:courseId/scaffolding/translations/:targetLanguage",
    {
      preValidation: defaultEmptyBody,
      schema: {
        description:
          "Scaffolding command: translates the course name, section titles and lesson names + descriptions into " +
          "one language via DeepL (glossary + course outline as context), then Claude sanity-checks the results " +
          "and flags only clearly wrong items. Each flagged item is retried once with DeepL using Claude's word-choice " +
          "instruction; a retry Claude passes becomes the suggested fix (source 'deepl'), else Claude's wording (source " +
          "'claude') — never applied, DeepL's first text stays stored. review.retried / retryFixed count them. mode: " +
          "'missing' (default — never-translated or English-changed items only), 'all', or 'flagged' (nothing " +
          "re-translated: Claude re-checks what's flagged now, with the same retry; rechecked = items sent). A reviewer failure is reported in " +
          "review.error; translations are still saved. 400 for 'en', 404 unknown course, 502 if DeepL fails.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["courseId", "targetLanguage"],
          properties: { courseId: { type: "string" }, targetLanguage: { type: "string" } },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { mode: { type: "string", enum: ["missing", "all", "flagged"] } },
        },
      },
    },
    async (request, reply) => {
      const { courseId, targetLanguage } = request.params as { courseId: string; targetLanguage: string };
      const { mode } = (request.body ?? {}) as { mode?: ScaffoldingMode };
      try {
        return reply.send(
          await translateCourseScaffolding(
            {
              db: app.db,
              translationService: app.translationService,
              translationReviewer: app.translationReviewer,
            },
            courseId,
            targetLanguage,
            mode ?? "missing"
          )
        );
      } catch (err) {
        if (err instanceof TranslateScaffoldingError) {
          return reply
            .code(err.statusCode)
            .send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        request.log.error(err, "Scaffolding translation failed");
        return reply.code(502).send({ error: "UpstreamError", message: err instanceof Error ? err.message : "Unknown error" });
      }
    }
  );

  app.put(
    "/courses/:courseId/scaffolding/translations/:targetLanguage",
    {
      schema: {
        description:
          "Hand corrections to a course's scaffolding in one language — course name, section titles, lesson " +
          "names/descriptions; every field optional. Stored as typed (no DeepL/Claude call), marked edited, " +
          "Claude's flag cleared. 'Re-translate all' keeps corrections; only a change to the English replaces " +
          "them. All-or-nothing. 400 bad/empty input or ids not in the course, 404 unknown course.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["courseId", "targetLanguage"],
          properties: { courseId: { type: "string" }, targetLanguage: { type: "string" } },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            courseName: { type: "string" },
            courseDescription: { type: "string" },
            sections: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["sectionId", "title"],
                properties: { sectionId: { type: "string", format: "uuid" }, title: { type: "string" } },
              },
            },
            lessons: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["lessonId"],
                properties: { lessonId: { type: "string" }, lessonName: { type: "string" }, description: { type: "string" } },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { courseId, targetLanguage } = request.params as { courseId: string; targetLanguage: string };
      try {
        return reply.send(await correctScaffolding(app.db, courseId, targetLanguage, request.body as ScaffoldingCorrections));
      } catch (err) {
        if (err instanceof TranslateScaffoldingError) {
          return reply
            .code(err.statusCode)
            .send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  // Its own step, before translation: a different action from translating
  // (destructive when re-splitting), and translation refuses unsplit lessons.
  app.post(
    "/courses/:courseId/parse",
    {
      preValidation: defaultEmptyBody,
      schema: {
        description:
          "Course split job: cuts the course's scripts into lesson_segments (spaCy), lesson by lesson in course " +
          "order. Not split → split; stale (script changed since the split) → re-split only with resplitStale: true " +
          "(deletes those lessons' translations and audio in every language); already split → skipped (switch " +
          "granularity per lesson: POST /lessons/:lessonId/parse with resplit); no script → skipped and listed. " +
          "Body { granularity?: 'segment' | 'sentence' (omitted: new splits 'segment', re-splits keep theirs), " +
          "proofread?: boolean (Claude typo check first — only lessons this job splits whose script was never " +
          "proofread; mechanical fixes applied, the rest in progress.review), resplitStale?: boolean (default false) }. " +
          "?dryRun=true: 200 with the plan — per lesson { lessonId, status, action: split | resplit | skip, reason, " +
          "granularity, proofread, loss } and totals (loss = segments, translations per language, active clips a " +
          "re-split deletes); changes nothing. Otherwise async — 202 { jobId } (type 'parse', no language); poll " +
          "GET /jobs/:jobId (succeeded = split, skipped, failed, stats { proofread, fixesApplied, split, resplit }, " +
          "review, notes). Runs on the same course queue as translate jobs. 409 (with the job) while a split, " +
          "translate or generate job is pending or running for the course; 404 unknown course.",
        security: [{ apiKey: [] }],
        querystring: dryRunQuerystring,
        params: { type: "object", required: ["courseId"], properties: { courseId: { type: "string" } } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            granularity: { type: "string", enum: ["segment", "sentence"] },
            proofread: { type: "boolean" },
            resplitStale: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const { courseId } = request.params as { courseId: string };
      const { dryRun } = request.query as { dryRun?: boolean };
      const body = (request.body ?? {}) as { granularity?: SegmentGranularity; proofread?: boolean; resplitStale?: boolean };
      const options = { granularity: body.granularity, proofread: body.proofread === true, resplitStale: body.resplitStale === true };
      const deps: CourseSplitJobDeps = {
        db: app.db,
        nlpService: app.nlpService,
        fileStorageService: app.fileStorageService,
        scriptProofreader: app.scriptProofreader,
        lessonReadiness: app.lessonReadiness,
      };
      try {
        if (dryRun) return reply.send({ dryRun: true, ...(await previewCourseSplit(deps, courseId, options)) });
        const job = await startCourseSplitJob(deps, courseId, options);
        return reply.code(202).send({ jobId: job.id, job });
      } catch (err) {
        if (err instanceof JobConflictError) {
          return reply.code(409).send({ error: "Conflict", message: err.message, jobId: err.job.id, job: err.job });
        }
        if (err instanceof CourseSplitError) {
          return reply.code(err.statusCode).send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    "/courses/:courseId/translations/:targetLanguage",
    {
      preValidation: defaultEmptyBody,
      schema: {
        description:
          "Course-level translation job for one language. Every lesson must be split from its current script " +
          "first (POST /courses/:courseId/parse) — translation never splits or proofreads; otherwise 400 before any " +
          "work with lessons: [{ lessonId, status, reason }]. Then: (1) decides the senses of ambiguous terms " +
          "(undecided only); (2) translates the scaffolding (course/section/lesson names, descriptions — missing or " +
          "stale); (3) translates the scripts, lesson by lesson. Async — 202 { jobId }; poll GET /jobs/:jobId " +
          "(progress: phase, total, succeeded, failed, skipped, stats, notes). Waits on the course queue behind " +
          "split and other translate jobs ('pending'). mode 'missing' (default) only fills what's missing, so " +
          "re-running continues; 'all' re-translates every segment. proofread and parseType are no longer accepted " +
          "here (400) — they belong to the split job. Never generates audio. 409 (with the job) if this course + " +
          "language already has an active job; 400 for 'en'; 404 unknown course.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["courseId", "targetLanguage"],
          properties: { courseId: { type: "string" }, targetLanguage: { type: "string" } },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            mode: { type: "string", enum: ["missing", "all"] },
            proofread: { type: "boolean" },
            parseType: { type: "string", enum: ["segment", "sentence"] },
          },
        },
      },
    },
    async (request, reply) => {
      const { courseId, targetLanguage } = request.params as { courseId: string; targetLanguage: string };
      const { mode, proofread, parseType } = (request.body ?? {}) as {
        mode?: CourseTranslationMode;
        proofread?: boolean;
        parseType?: string;
      };
      if (proofread !== undefined || parseType !== undefined) {
        return reply.code(400).send({
          error: "BadRequest",
          message: "proofread and parseType moved to the split job (POST /courses/:courseId/parse: proofread, granularity) — translation never splits",
        });
      }
      try {
        const job = await startCourseTranslationJob(
          {
            db: app.db,
            translationService: app.translationService,
            translationReviewer: app.translationReviewer,
            termSenseResolver: app.termSenseResolver,
            lessonReadiness: app.lessonReadiness,
          },
          courseId,
          targetLanguage,
          { mode: mode ?? "missing" }
        );
        return reply.code(202).send({ jobId: job.id, job });
      } catch (err) {
        if (err instanceof LessonsNotSplitError) {
          return reply.code(400).send({ error: "BadRequest", message: err.message, lessons: err.lessons });
        }
        if (err instanceof JobConflictError) {
          return reply.code(409).send({ error: "Conflict", message: err.message, jobId: err.job.id, job: err.job });
        }
        if (err instanceof TranslateCourseError) {
          return reply
            .code(err.statusCode)
            .send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    "/courses/:courseId/localizations/:targetLanguage/generate",
    {
      preValidation: defaultEmptyBody,
      schema: {
        description:
          "Course-level audio job for one language ('en' included), into the course's Box folder: per lesson, " +
          "writes '<Language> Segments.txt' (unchanged files skipped), then generates every missing clip " +
          "with the language's voice settings — <LANG>/<lessonId>/<Language> Clips/<lessonId>_<lang>_NNN.mp3. " +
          "{ segmentsOnly: true } writes the Segments.txt files only (no voice needed, no clips, no audit; " +
          "files not written are in skipped). { scriptOnly: true } does the same with '<Language> Script.txt' — " +
          "the full lesson script, unnumbered, one paragraph, next to Segments.txt (stats { scriptFiles }). " +
          "Lessons not fully translated are skipped (never calls DeepL). Async — 202 { jobId }; poll " +
          "GET /jobs/:jobId (progress: succeeded, failed, skipped, stats { segmentFiles, clips, characters }). " +
          "Re-running continues where it stopped. 400 no Box folder / no voice for the language, 404 unknown " +
          "course, 409 (with the running job) if this course + language already has an active job, or a split job " +
          "(POST /courses/:courseId/parse) is active for the course.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["courseId", "targetLanguage"],
          properties: { courseId: { type: "string" }, targetLanguage: { type: "string" } },
        },
        body: { type: "object", additionalProperties: false, properties: { segmentsOnly: { type: "boolean" }, scriptOnly: { type: "boolean" } } },
      },
    },
    async (request, reply) => {
      const { courseId, targetLanguage } = request.params as { courseId: string; targetLanguage: string };
      try {
        const job = await startCourseAudioJob(
          {
            db: app.db,
            translationService: app.translationService,
            ttsService: app.ttsService,
            qcService: app.qcService,
            fileStorageService: app.fileStorageService,
            voiceSettingsProvider: app.voiceSettingsProvider,
            courseAuditChecks: app.courseAuditChecks,
          },
          courseId,
          targetLanguage.toLowerCase(),
          {
            segmentsOnly: (request.body as { segmentsOnly?: boolean }).segmentsOnly === true,
            scriptOnly: (request.body as { scriptOnly?: boolean }).scriptOnly === true,
          }
        );
        return reply.code(202).send({ jobId: job.id, job });
      } catch (err) {
        if (err instanceof JobConflictError) {
          return reply.code(409).send({ error: "Conflict", message: err.message, jobId: err.job.id, job: err.job });
        }
        if (err instanceof CourseAudioJobError) {
          return reply.code(err.statusCode).send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        if (err instanceof VoiceNotConfiguredError) return reply.code(400).send({ error: "BadRequest", message: err.message });
        throw err;
      }
    }
  );

  app.get(
    "/courses/:courseId/localizations/:targetLanguage/audit",
    {
      schema: {
        description:
          "Completeness audit of a course's audio in one language (also run at the end of every course audio job). " +
          "Per lesson: one Box-linked clip per segment in the database, and in Box the lesson folder, " +
          "'<Language> Segments.txt' and exactly clips 001…N, each the file the database points to. missing[] = not done " +
          "yet, grouped { what, lessonIds } (no script, not split, not translated, no audio yet, quiz/outline not in Box); " +
          "problems[] = something there but wrong. ok = neither. Warnings: gaps in " +
          "lesson numbering, extra files, lesson folders not in the course. Reads Box fresh; changes nothing. " +
          "Sync. 400 no Box folder, 404 unknown course.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["courseId", "targetLanguage"],
          properties: { courseId: { type: "string" }, targetLanguage: { type: "string" } },
        },
      },
    },
    async (request, reply) => {
      const { courseId, targetLanguage } = request.params as { courseId: string; targetLanguage: string };
      try {
        return reply.send(await auditCourseAudio({ db: app.db, fileStorageService: app.fileStorageService, courseAuditChecks: app.courseAuditChecks }, courseId, targetLanguage.toLowerCase()));
      } catch (err) {
        if (err instanceof AuditError) {
          return reply.code(err.statusCode).send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  app.get(
    "/courses/:courseId/characters",
    {
      schema: {
        description:
          "Character counts for estimating cost and time, computed on demand (nothing stored). English: parsed " +
          "segments plus the scripts of lessons not parsed yet. Per language: translation done/remaining in English " +
          "characters (what DeepL bills; null for en) and audio done/remaining in spoken characters (what ElevenLabs " +
          "bills) — remaining audio uses the translation where it exists, otherwise English × the language's " +
          "expansion ratio (that part reported as remainingEstimated). ?languages=fr,es (default: en + every " +
          "language with a voice or translation setting). Read-only. 400 bad language code, 404 unknown course.",
        security: [{ apiKey: [] }],
        params: { type: "object", required: ["courseId"], properties: { courseId: { type: "string" } } },
        querystring: { type: "object", additionalProperties: false, properties: { languages: { type: "string" } } },
      },
    },
    async (request, reply) => {
      const { courseId } = request.params as { courseId: string };
      const { languages } = request.query as { languages?: string };
      try {
        const codes = languages?.split(",").map((l) => l.trim()).filter(Boolean);
        return reply.send(await getCourseCharacterCounts(app.db, courseId, codes));
      } catch (err) {
        if (err instanceof CharacterCountError) {
          return reply.code(err.statusCode).send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    "/courses/:courseId/outputs/segments",
    {
      schema: {
        description:
          "Writes '<Language> Segments.txt' for every parsed lesson, per language, into the course folder " +
          "under LOCAL_OUTPUT_ROOT: <courseFolder>/<LANG>/<lessonId>/<Language> Segments.txt. 'en' = the " +
          "English segments. Numbered 001, 002… (matches future clip names). A translated file is only " +
          "written when every segment is translated — otherwise listed in skipped. courseFolder is relative " +
          "(default: the course name). Overwrites existing files. 400 if LOCAL_OUTPUT_ROOT isn't set.",
        security: [{ apiKey: [] }],
        params: { type: "object", required: ["courseId"], properties: { courseId: { type: "string" } } },
        body: {
          type: "object",
          required: ["languages"],
          additionalProperties: false,
          properties: {
            languages: { type: "array", minItems: 1, items: { type: "string", minLength: 2 } },
            courseFolder: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const { courseId } = request.params as { courseId: string };
      const { languages, courseFolder } = request.body as { languages: string[]; courseFolder?: string };
      if (!app.lessonOutputStore) {
        return reply.code(400).send({ error: "BadRequest", message: "LOCAL_OUTPUT_ROOT is not set — no output folder configured" });
      }
      try {
        return reply.send(
          await writeCourseSegmentsFiles({ db: app.db, outputStore: app.lessonOutputStore }, courseId, { languages, courseFolder })
        );
      } catch (err) {
        if (err instanceof WriteSegmentsError) {
          return reply.code(err.statusCode).send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        throw err;
      }
    }
  );

  app.get(
    "/courses",
    {
      schema: {
        description:
          "Read-only list of every course: status (Draft/Released; new courses start as Draft), section/lesson/segment " +
          "counts, and per-language coverage (translated / audioReady segment counts, lessonsComplete). " +
          "Languages with no work yet are absent from coverage — treat as zero.",
        security: [{ apiKey: [] }],
      },
    },
    async (_request, reply) => reply.send(await listCourses(app.db))
  );

  app.get(
    "/courses/:courseId",
    {
      schema: {
        description:
          "Read-only course structure: ordered sections → ordered lessons, each with hasScript, parsedAt, " +
          "segmentCount, parseStale (script changed since last parse), splitStatus (no-script | not-split | split | " +
          "stale) and resplitLoss (what a re-split deletes). readiness: { total, split, notSplit, stale, noScript } — " +
          "translation needs every lesson split. 404 if courseId doesn't exist.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["courseId"],
          properties: { courseId: { type: "string" } },
        },
      },
    },
    async (request, reply) => {
      const { courseId } = request.params as { courseId: string };
      const structure = await getCourseStructure(app.db, courseId);
      if (!structure) {
        return reply.code(404).send({ error: "NotFound", message: `No course with id "${courseId}"` });
      }
      return reply.send(withReadiness(structure, await app.lessonReadiness.forCourse(courseId)));
    }
  );

  // Read-only reporting — no DeepL/ElevenLabs calls, no writes. Reuses the
  // same missing-segments query as generateLocalizationForLesson (see
  // docs/pipeline-flow.md, generate-stage section), so "complete" here means
  // exactly what that generate endpoint would consider already-done.
  app.get(
    "/courses/:courseId/localizations/:targetLanguage/status",
    {
      schema: {
        description:
          "Read-only completeness report for a course + target language — no DeepL/ElevenLabs calls, no " +
          "writes. For each lesson in the course, reports whether every segment has an active tts_clips " +
          "row for this language (via the same findMissingSegments query generateLocalizationForLesson " +
          "uses — a clip made with a voice other than the language's current one counts as missing) and how many are still missing. courseComplete is true iff every lesson is complete " +
          "(vacuously true for a course with no lessons, matching a lesson with no segments being " +
          "vacuously complete). 404 if courseId doesn't exist.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["courseId", "targetLanguage"],
          properties: {
            courseId: { type: "string" },
            targetLanguage: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const { courseId, targetLanguage } = request.params as {
        courseId: string;
        targetLanguage: string;
      };

      const [course] = await app.db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
      if (!course) {
        return reply.code(404).send({ error: "NotFound", message: `No course with id "${courseId}"` });
      }

      const lessonRows = await app.db
        .select({ lessonId: lessons.id })
        .from(courseLessons)
        .innerJoin(lessons, eq(courseLessons.lessonId, lessons.id))
        .where(eq(courseLessons.courseId, courseId))
        .orderBy(courseLessons.position, lessons.id);

      // Clips made with a voice changed since count as missing, as in generate.
      const voiceId = await currentVoiceIdFor(app.voiceSettingsProvider, targetLanguage);
      const lessonStatuses = await Promise.all(
        lessonRows.map(async ({ lessonId }) => {
          const { missingSegments } = await findMissingSegments(app.db, lessonId, targetLanguage, voiceId);
          return {
            lessonId,
            complete: missingSegments.length === 0,
            missingSegments: missingSegments.length,
          };
        })
      );

      return reply.send({
        courseId,
        targetLanguage,
        lessons: lessonStatuses,
        courseComplete: lessonStatuses.every((l) => l.complete),
      });
    }
  );
}
