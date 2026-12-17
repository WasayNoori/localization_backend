// src/routes/lessons.route.ts
import { courseBoxFolderForLesson, LessonCourseError } from "../services/catalog/courseBoxFolderForLesson.js";
import type { SegmentGranularity } from "../db/schema.js";
import type { FastifyInstance } from "fastify";
import { VoiceNotConfiguredError } from "../interfaces/IvoiceSettingsProvider.js";
import { eq } from "drizzle-orm";
import { lessons } from "../db/schema.js";
import { generateLocalizationForLesson } from "../services/generation/generateLocalizationForLesson.js";
import { splitLesson, SplitLessonError } from "../services/parsing/splitLesson.js";
import { JobConflictError } from "../services/jobs/courseJobQueue.js";
import { LessonsNotSplitError } from "../services/readiness/lessonReadiness.js";
import { translateLessonSegments, TranslateLessonError } from "../services/translation/translateLessonSegments.js";
import { getLessonLocalization } from "../services/catalog/getLessonLocalization.js";
import { currentVoiceIdFor } from "../services/generation/findMissingSegments.js";
import { defaultEmptyBody } from "./default-empty-body.js";

export async function lessonsRoute(app: FastifyInstance) {
  // Plain CRUD against `lessons` — no service/interface layer, same pattern
  // as jobs.route.ts, since there's no external system involved here, just
  // an insert. `id` is caller-assigned (never rekeyed — see
  // docs/decisions.md), so this is also how you register a lesson whose
  // English script is already sitting in Box before parsing it.
  app.post(
    "/lessons",
    {
      schema: {
        description:
          "Registers a lesson — plain CRUD insert, no service layer. id is caller-assigned and never " +
          "rekeyed. Typically called once the lesson's English script is already uploaded to Box and you " +
          "have the boxFileId, before calling POST /lessons/:lessonId/parse. 409 if id already exists.",
        security: [{ apiKey: [] }],
        body: {
          type: "object",
          required: ["id", "lessonName"],
          properties: {
            id: { type: "string" },
            lessonName: { type: "string" },
            boxFileId: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const { id, lessonName, boxFileId } = request.body as {
        id: string;
        lessonName: string;
        boxFileId?: string;
      };

      const [existing] = await app.db.select().from(lessons).where(eq(lessons.id, id)).limit(1);
      if (existing) {
        return reply.code(409).send({ error: "Conflict", message: `Lesson "${id}" already exists` });
      }

      const [created] = await app.db
        .insert(lessons)
        .values({ id, lessonName, boxFileId: boxFileId ?? null })
        .returning();

      return reply.code(201).send(created);
    }
  );

  app.post(
    "/lessons/:lessonId/parse",
    {
      schema: {
        description:
          "Splits a lesson's English script (lessons.script_text, falling back to Box via boxFileId) into " +
          "lesson_segments via spaCy — one transaction. Same rules as the course split job " +
          "(POST /courses/:courseId/parse): a lesson not split yet is split; one already split — current or " +
          "stale (script changed since the split) — is re-split only with resplit: true, because re-splitting " +
          "cascades to delete its segment_translations/tts_clips in every language (GET " +
          "/lessons/:lessonId/localizations/:lang shows splitStatus and resplitLoss first). Body " +
          "{ type?: 'segment' | 'sentence', resplit?: boolean }: 'segment' packs sentences into ~85-250 " +
          "character segments, 'sentence' makes one segment per sentence. Omitted type = what the lesson was " +
          "split with last ('segment' if never). Returns { lessonId, segmentCount, granularity, parsedAt }. " +
          "400 no script; 404 unknown lesson; 409 re-split not confirmed (with readiness), or a translate, " +
          "generate or split job is active for a course the lesson is in (with the job).",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["lessonId"],
          properties: {
            lessonId: { type: "string" },
          },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { type: { type: "string", enum: ["segment", "sentence"] }, resplit: { type: "boolean" } },
        },
      },
      preValidation: defaultEmptyBody,
    },
    async (request, reply) => {
      const { lessonId } = request.params as { lessonId: string };
      const { type, resplit } = request.body as { type?: SegmentGranularity; resplit?: boolean };

      try {
        const result = await splitLesson(
          {
            db: app.db,
            fileStorageService: app.fileStorageService,
            nlpService: app.nlpService,
            lessonReadiness: app.lessonReadiness,
          },
          lessonId,
          { granularity: type, resplit }
        );

        return reply.send(result);
      } catch (err) {
        if (err instanceof SplitLessonError) {
          const error = err.statusCode === 404 ? "NotFound" : err.statusCode === 409 ? "Conflict" : "BadRequest";
          return reply.code(err.statusCode).send({ error, message: err.message, readiness: err.readiness });
        }
        if (err instanceof JobConflictError) {
          return reply.code(409).send({ error: "Conflict", message: err.message, jobId: err.job.id, job: err.job });
        }
        request.log.error(err, "Lesson parse failed");
        return reply.code(500).send({
          error: "InternalError",
          message: err instanceof Error ? err.message : "Unknown error",
        });
      }
    }
  );

  app.get(
    "/lessons/:lessonId/localizations/:language",
    {
      schema: {
        description:
          "Read-only: the lesson's segments side by side with their translation and current (non-superseded) " +
          "clip in one language, each with status (not_translated | translated | audio_ready | qc_failed) and " +
          "audioStale (clip spoken from different text than the current translation, or older than an English edit), " +
          "translationStale (translation older than an English edit — PUT /segments/:id), sourceEditedAt, and voiceChanged (clip made " +
          "with a voice other than the language's current one — generate redoes it). For 'en' the source text " +
          "is the translation. lesson.splitStatus (no-script | not-split | split | stale) and lesson.resplitLoss " +
          "({ segments, translations: { lang: n }, activeClips } — what a re-split deletes). 404 if the lesson doesn't exist.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["lessonId", "language"],
          properties: { lessonId: { type: "string" }, language: { type: "string" } },
        },
      },
    },
    async (request, reply) => {
      const { lessonId, language } = request.params as { lessonId: string; language: string };
      const voiceId = await currentVoiceIdFor(app.voiceSettingsProvider, language);
      const result = await getLessonLocalization(app.db, app.lessonReadiness, lessonId, language, voiceId);
      if (!result) {
        return reply.code(404).send({ error: "NotFound", message: `No lesson with id "${lessonId}"` });
      }
      return reply.send(result);
    }
  );

  app.post(
    "/lessons/:lessonId/translations/:targetLanguage",
    {
      preValidation: defaultEmptyBody,
      schema: {
        description:
          "Translates every segment of the lesson (or only segmentIds) via DeepL with the full lesson script " +
          "as context, overwriting existing translations. Text only — never touches audio; audioStale lists " +
          "segments whose current audio no longer matches the new text (regenerate via the generate endpoint " +
          "with segmentId + force). Sync, per-segment: failures land in errors[]. The lesson must be split from its " +
          "current script — never splits; otherwise 400 with lessons: [{ lessonId, status, reason }]. 400 also if " +
          "the lesson doesn't exist, has no segments, segmentIds aren't in it, or targetLanguage is 'en'.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["lessonId", "targetLanguage"],
          properties: {
            lessonId: { type: "string" },
            targetLanguage: { type: "string" },
          },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            segmentIds: { type: "array", items: { type: "string" }, minItems: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const { lessonId, targetLanguage } = request.params as { lessonId: string; targetLanguage: string };
      const { segmentIds } = (request.body ?? {}) as { segmentIds?: string[] };

      try {
        const result = await translateLessonSegments(
          {
            db: app.db,
            translationService: app.translationService,
            translationReviewer: app.translationReviewer,
            termSenseResolver: app.termSenseResolver,
            lessonReadiness: app.lessonReadiness,
          },
          lessonId,
          targetLanguage,
          { segmentIds }
        );
        return reply.send(result);
      } catch (err) {
        if (err instanceof LessonsNotSplitError) {
          return reply.code(400).send({ error: "BadRequest", message: err.message, lessons: err.lessons });
        }
        if (err instanceof TranslateLessonError) {
          return reply.code(400).send({ error: "BadRequest", message: err.message });
        }
        request.log.error(err, "Lesson translation failed");
        return reply.code(500).send({
          error: "InternalError",
          message: err instanceof Error ? err.message : "Unknown error",
        });
      }
    }
  );

  app.post(
    "/lessons/:lessonId/localizations/:targetLanguage/generate",
    {
      preValidation: defaultEmptyBody,
      schema: {
        description:
          "Resumable 'find what's missing' generate loop for one lesson + target language: translates " +
          "(DeepL, reusing any existing segment_translations row) and synthesizes audio (ElevenLabs) for " +
          "every segment lacking an active tts_clips row — or whose clip was made with a voice other than the " +
          "language's current one (voice changed in Settings), or that is older than its segment's English edit " +
          "(PUT /segments/:segmentId; a translation older than the edit is re-translated first) — uploads to Box, and records the clip. " +
          "Non-transactional per segment — one segment's failure is caught into errors[] rather than " +
          "aborting the rest, and re-calling this picks up exactly what's still missing. Requires the " +
          "lesson to already be parsed. To retranslate a single segment without paying for audio " +
          "regeneration, use POST /segments/:segmentId/translations/:targetLanguage/retranslate instead, " +
          "then call this with segmentId + force once satisfied. force without segmentId regenerates every clip " +
          "of the lesson in that language ('en' included). Result voiceChanged / textChanged = how many were redone for a voice change / an English edit. Clips go to the course's Box folder " +
          "(<LANG>/<lessonId>/<Language> Clips/); pass courseId when the lesson is in more than one course.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["lessonId", "targetLanguage"],
          properties: {
            lessonId: { type: "string" },
            targetLanguage: { type: "string" },
          },
        },
        body: {
          type: "object",
          properties: {
            // Which course's Box folder — only needed when the lesson is in several courses.
            courseId: { type: "string" },
            // Optional: restrict this call to one segment, for manual
            // single-segment regeneration/debugging rather than the normal
            // find-what's-missing sweep over the whole lesson.
            segmentId: { type: "string" },
            // Optional: verify each already-"active" clip's Box file still
            // exists, superseding + regenerating any that don't. Off by
            // default — see GenerateLocalizationOptions for why.
            verifyBoxFiles: { type: "boolean" },
            // Optional: regenerate every segment for this lesson+language
            // regardless of current state. Takes priority over verifyBoxFiles.
            force: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const { lessonId, targetLanguage } = request.params as {
        lessonId: string;
        targetLanguage: string;
      };
      const { courseId, segmentId, verifyBoxFiles, force } = (request.body ?? {}) as {
        courseId?: string;
        segmentId?: string;
        verifyBoxFiles?: boolean;
        force?: boolean;
      };

      let boxFolderId: string;
      try {
        ({ boxFolderId } = await courseBoxFolderForLesson(app.db, lessonId, courseId));
      } catch (err) {
        if (err instanceof LessonCourseError) return reply.code(400).send({ error: "BadRequest", message: err.message });
        throw err;
      }

      try {
        const result = await generateLocalizationForLesson(
          {
            db: app.db,
            translationService: app.translationService,
            ttsService: app.ttsService,
            qcService: app.qcService,
            fileStorageService: app.fileStorageService,
            voiceSettingsProvider: app.voiceSettingsProvider,
            clipStore: app.clipStore,
            boxFolderId,
          },
          lessonId,
          targetLanguage,
          { segmentId, verifyBoxFiles, force }
        );

        return reply.send(result);
      } catch (err) {
        if (err instanceof VoiceNotConfiguredError) {
          return reply.code(400).send({ error: "BadRequest", message: err.message });
        }
        request.log.error(err, "Localization generation failed");
        return reply.code(500).send({
          error: "InternalError",
          message: err instanceof Error ? err.message : "Unknown error",
        });
      }
    }
  );
}
