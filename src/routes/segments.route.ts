// src/routes/segments.route.ts
import type { FastifyInstance } from "fastify";
import { retranslateSegment } from "../services/translation/retranslateSegment.js";
import {
  overrideSegmentTranslation,
  OverrideSegmentTranslationError,
} from "../services/translation/overrideSegmentTranslation.js";
import { editSegmentText, EditSegmentTextError } from "../services/segments/editSegmentText.js";

export async function segmentsRoute(app: FastifyInstance) {
  app.put(
    "/segments/:segmentId",
    {
      schema: {
        description:
          "Edits one segment's English text in place — small script fixes without a re-parse (which drops the " +
          "lesson's translations and audio). Flags only this segment (text_edited_at): its translations (hand " +
          "overrides included) and clips in every language go stale; the course translation ('missing') and " +
          "generate (lesson or course, no force) redo just those. lessons.script_text gets the same edit when the " +
          "old text occurs there exactly once (scriptSynced), so the lesson isn't flagged parse-stale. Same text = " +
          "no-op (changed: false). Returns staleTranslations / staleAudio languages. 400 empty, 404 unknown segment.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["segmentId"],
          properties: { segmentId: { type: "string" } },
        },
        body: {
          type: "object",
          required: ["text"],
          properties: { text: { type: "string", minLength: 1 } },
        },
      },
    },
    async (request, reply) => {
      const { segmentId } = request.params as { segmentId: string };
      const { text } = request.body as { text: string };
      try {
        return reply.send(await editSegmentText(app.db, segmentId, text));
      } catch (err) {
        if (err instanceof EditSegmentTextError) {
          return reply.code(err.statusCode).send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        request.log.error(err, "Segment text edit failed");
        return reply.code(500).send({ error: "InternalError", message: err instanceof Error ? err.message : "Unknown error" });
      }
    }
  );

  app.put(
    "/segments/:segmentId/translations/:targetLanguage",
    {
      schema: {
        description:
          "Hand override of a segment's translation — stores translatedText as-is (no DeepL call), clears " +
          "length_warning so audio can be generated, and marks the row edited so the course translation " +
          "leaves it alone. Send DeepL's existing text back to accept it as is. Does not touch tts_clips; " +
          "regenerate audio with POST /lessons/:lessonId/localizations/:targetLanguage/generate (segmentId + force).",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["segmentId", "targetLanguage"],
          properties: {
            segmentId: { type: "string" },
            targetLanguage: { type: "string" },
          },
        },
        body: {
          type: "object",
          required: ["translatedText"],
          properties: { translatedText: { type: "string", minLength: 1 } },
        },
      },
    },
    async (request, reply) => {
      const { segmentId, targetLanguage } = request.params as { segmentId: string; targetLanguage: string };
      const { translatedText } = request.body as { translatedText: string };
      try {
        return reply.send(await overrideSegmentTranslation(app.db, segmentId, targetLanguage, translatedText));
      } catch (err) {
        if (err instanceof OverrideSegmentTranslationError) {
          return reply.code(err.statusCode).send({ error: err.statusCode === 404 ? "NotFound" : "BadRequest", message: err.message });
        }
        request.log.error(err, "Segment translation override failed");
        return reply.code(500).send({ error: "InternalError", message: err instanceof Error ? err.message : "Unknown error" });
      }
    }
  );

  app.post(
    "/segments/:segmentId/translations/:targetLanguage/retranslate",
    {
      schema: {
        description:
          "Discards the existing segment_translations row for this segment+language and re-translates via " +
          "DeepL. Deliberately decoupled from audio generation — does not touch tts_clips, so QC on a " +
          "translation can iterate without paying for ElevenLabs on every retry. Once satisfied, call " +
          "POST /lessons/:lessonId/localizations/:targetLanguage/generate with segmentId + force to " +
          "regenerate audio from the new translation.",
        security: [{ apiKey: [] }],
        params: {
          type: "object",
          required: ["segmentId", "targetLanguage"],
          properties: {
            segmentId: { type: "string" },
            targetLanguage: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const { segmentId, targetLanguage } = request.params as {
        segmentId: string;
        targetLanguage: string;
      };

      try {
        const result = await retranslateSegment(
          { db: app.db, translationService: app.translationService, termSenseResolver: app.termSenseResolver },
          segmentId,
          targetLanguage
        );

        return reply.send(result);
      } catch (err) {
        request.log.error(err, "Segment retranslation failed");
        return reply.code(500).send({
          error: "InternalError",
          message: err instanceof Error ? err.message : "Unknown error",
        });
      }
    }
  );
}
