// src/services/generation/generateLocalizationForLesson.ts
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import {
  lessonSegments,
  segmentTranslations,
  lessonLocalizations,
  ttsClips,
  type VoiceSettingsSnapshot,
} from "../../db/schema.js";
import type { ITranslationService } from "../../interfaces/ITranslationService.js";
import type { ITextToSpeechService } from "../../interfaces/ITextToSpeechService.js";
import type { IAudioQcService } from "../../interfaces/IAudioQcService.js";
import type { IFileStorageService } from "../../interfaces/IFileStorageService.js";
import type { IVoiceSettingsProvider } from "../../interfaces/IvoiceSettingsProvider.js";
import type { IClipStore } from "../../interfaces/IClipStore.js";
import { findMissingSegments } from "./findMissingSegments.js";
import { madeBeforeTextEdit } from "../segments/editSegmentText.js";
import { translateAndStoreSegment } from "../translation/translateAndStoreSegment.js";
import { buildLessonContext, type TranslationContext } from "../translation/buildLessonContext.js";

const AUDIO_FORMAT = "mp3_44100_192";
// Fixed rather than random: ElevenLabs seed reuse is best-effort only, but a
// shared constant across every clip is more useful for consistency than a
// different random value per call.
const TTS_SEED = 42;

export interface GenerateLocalizationDeps {
  db: Database;
  translationService: ITranslationService;
  ttsService: ITextToSpeechService;
  qcService: IAudioQcService;
  /** Only for verifyBoxFiles — saving goes through clipStore. Omitted by the local-folder POC run. */
  fileStorageService?: IFileStorageService;
  voiceSettingsProvider: IVoiceSettingsProvider;
  /** Where clips are saved: Box normally, a local folder for the POC (see IClipStore). */
  clipStore: IClipStore;
  /**
   * The course's top-level Box folder (clips go under it in the course
   * layout). Snapshotted onto the lesson_localizations row when it's first
   * created. Null when clips go to a local folder.
   */
  boxFolderId: string | null;
  /** Course folder for a local clip store, relative to its root. Null for Box. */
  courseFolder?: string | null;
}

export interface GenerateLocalizationResult {
  lessonId: string;
  targetLanguage: string;
  totalSegments: number;
  missingSegments: number;
  /** Of missingSegments: clips that existed but were made with a voice other than the language's current one. */
  voiceChanged: number;
  /** Of missingSegments: clips that existed but were spoken from English edited since (PUT /segments/:id). */
  textChanged: number;
  succeeded: string[];
  errors: { segmentId: string; error: string }[];
  /** True when shouldStop ended the run early. */
  stopped?: boolean;
}

export interface GenerateLocalizationOptions {
  /** Restrict processing to a single segment — for manual single-segment
   * regeneration/debugging, not just the normal find-what's-missing sweep. */
  segmentId?: string;
  /**
   * Verify each currently-"active" clip's Box file still exists before
   * trusting it, superseding + regenerating any that don't. Off by default:
   * it adds a Box API call per already-done segment, which defeats the
   * point of the missing-query being a cheap, DB-only check. Turn on when
   * Box/DB drift is actually suspected (e.g. a file was deleted out of band).
   */
  verifyBoxFiles?: boolean;
  /** Checked between segments; true stops cleanly (the rest stays missing for the next run). */
  shouldStop?: () => boolean;
  /**
   * Force-regenerate every segment for this lesson+language, regardless of
   * whether it already has an active clip — supersedes all of them up
   * front (DB-only, no Box calls), then lets the normal missing-segment
   * loop handle every segment as if it were missing. Takes priority over
   * verifyBoxFiles (redundant once everything's being regenerated anyway).
   */
  force?: boolean;
}

/**
 * Resumes translation + audio generation for one lesson + target language.
 * Idempotent: it queries what's missing rather than tracking job state, so
 * re-invoking it after a partial failure just picks up where it left off.
 * Non-transactional per segment — one segment's failure is caught and
 * recorded, never blocking the rest. See docs/pipeline-flow.md for the
 * full query-loop writeup.
 * Basically, we give this a single lesson and it generates missing clips.
 * "Missing" includes clips made with a voice other than the language's
 * current one (voice changed in Settings) and clips older than their
 * segment's English edit (text_edited_at) — those are redone too, and a
 * translation older than the edit is re-translated first.
 */
export async function generateLocalizationForLesson(
  deps: GenerateLocalizationDeps,
  lessonId: string,
  targetLanguage: string,
  options: GenerateLocalizationOptions = {}
): Promise<GenerateLocalizationResult> {
  const { db } = deps;

  // Throws VoiceNotConfiguredError for a language without a voice — never a silent default.
  const voiceSettingsRow = await deps.voiceSettingsProvider.getSettings(targetLanguage);

  // Clips made with another voice (changed in Settings since) count as missing.
  const { segments, activeClips, voiceChangedClips, textChangedClips } = await findMissingSegments(
    db,
    lessonId,
    targetLanguage,
    voiceSettingsRow.voiceId
  );

  if (segments.length === 0) {
    return { lessonId, targetLanguage, totalSegments: 0, missingSegments: 0, voiceChanged: 0, textChanged: 0, succeeded: [], errors: [] };
  }

  const activeSegmentIds = new Set(activeClips.map((c) => c.segmentId));

  // force/verifyBoxFiles/voice changes act only on the segments in scope:
  // with segmentId, just that one segment's clip — never the rest of the lesson's audio.
  const inScope = <T extends { segmentId: string }>(clips: T[]) =>
    options.segmentId ? clips.filter((c) => c.segmentId === options.segmentId) : clips;
  const supersede = (clipId: string) => db.update(ttsClips).set({ qcStatus: "superseded" }).where(eq(ttsClips.id, clipId));

  // Old-voice clips are superseded up front (the partial unique index allows
  // one active clip per segment+language) and regenerate through the normal
  // missing-segment loop below, like force.
  // Same for clips spoken from English that has been edited since (text_edited_at).
  const voiceChangedInScope = inScope(voiceChangedClips);
  const textChangedInScope = inScope(textChangedClips);
  for (const clip of [...voiceChangedInScope, ...textChangedInScope]) await supersede(clip.id);

  if (options.force) {
    // Regenerate everything in scope regardless of current state — supersede
    // those active clips up front, DB-only, no Box calls. They flow into
    // missingSegments below through the exact same path as any other
    // missing segment, no separate "force regenerate" branch below.
    for (const clip of inScope(activeClips)) {
      await supersede(clip.id);
      activeSegmentIds.delete(clip.segmentId);
    }
  } else if (options.verifyBoxFiles) {
    if (!deps.fileStorageService) throw new Error("verifyBoxFiles needs a file storage service");
    for (const clip of inScope(activeClips)) {
      if (!clip.boxFileId) {
        continue;
      }
      const exists = await deps.fileStorageService.fileExists(clip.boxFileId);
      if (!exists) {
        // Supersede the stale row and drop it from the active set — it now
        // flows into missingSegments below and regenerates through the
        // exact same per-segment loop as everything else, no separate path.
        await supersede(clip.id);
        activeSegmentIds.delete(clip.segmentId);
      }
    }
  }

  const missingSegments = segments.filter(
    (s) => !activeSegmentIds.has(s.id) && (!options.segmentId || s.id === options.segmentId)
  );

  // For previous/next-segment stitching context — index into the full,
  // sequence-ordered segment list, not just the missing subset.
  const segmentIndexById = new Map(segments.map((s, index) => [s.id, index]));
  const lessonContext = buildLessonContext(segments);

  const lessonLocalization = await getOrCreateLessonLocalization(deps, lessonId, targetLanguage);

  const succeeded: string[] = [];
  const errors: { segmentId: string; error: string }[] = [];

  let stopped = false;
  for (const segment of missingSegments) {
    if (options.shouldStop?.()) {
      stopped = true;
      break;
    }
    try {
      const text =
        targetLanguage === "en"
          ? segment.text
          : await resolveTranslatedText(
              deps,
              segment,
              targetLanguage,
              lessonContext.forIndex(segmentIndexById.get(segment.id)!)
            );

      const voiceId = voiceSettingsRow.voiceId;
      const modelId = voiceSettingsRow.modelId;
      const voiceSettings: VoiceSettingsSnapshot = voiceSettingsRow.voiceSettings;
      const seed = lessonLocalization.ttsSeed;

      const priorClip = await getLatestClip(db, segment.id, targetLanguage);
      const generationAttempt = priorClip ? priorClip.generationAttempt + 1 : 1;

      const segmentIndex = segmentIndexById.get(segment.id)!;
      const previousText = await resolveNeighborText(deps, segments[segmentIndex - 1], targetLanguage);
      const nextText = await resolveNeighborText(deps, segments[segmentIndex + 1], targetLanguage);

      const synthesized = await deps.ttsService.synthesize({
        text,
        voiceId,
        modelId,
        voiceSettings,
        seed,
        previousText,
        nextText,
        outputFormat: AUDIO_FORMAT,
        // Keeps short segments full of English UI names in the target language (v4 and other supporting models).
        languageCode: targetLanguage,
      });

      const qc = await deps.qcService.check(synthesized.audio);
      const saved = await deps.clipStore.save(
        {
          lessonId,
          language: targetLanguage,
          segmentNumber: segmentIndex + 1,
          requestId: synthesized.requestId,
          // The course's Box folder is the source of truth; the lesson row's snapshot is a fallback.
          boxFolderId: deps.boxFolderId ?? lessonLocalization.boxFolderId,
          courseFolder: deps.courseFolder ?? null,
        },
        synthesized.audio
      );

      await db.insert(ttsClips).values({
        segmentId: segment.id,
        language: targetLanguage,
        lessonLocalizationId: lessonLocalization.id,
        templateId: null,
        sentenceText: text,
        requestId: synthesized.requestId,
        seed,
        voiceId,
        modelId,
        voiceSettings,
        audioFormat: AUDIO_FORMAT,
        boxFileId: saved.boxFileId,
        boxFilePath: saved.boxFilePath,
        localPath: saved.localPath,
        previousText: previousText ?? null,
        nextText: nextText ?? null,
        qcStatus: qc.passed ? "pass" : "fail",
        qcReport: qc,
        generationAttempt,
      });

      if (priorClip && qc.passed && priorClip.qcStatus !== "superseded") {
        await db.update(ttsClips).set({ qcStatus: "superseded" }).where(eq(ttsClips.id, priorClip.id));
      }

      succeeded.push(segment.id);
    } catch (err) {
      errors.push({ segmentId: segment.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    lessonId,
    targetLanguage,
    totalSegments: segments.length,
    missingSegments: missingSegments.length,
    voiceChanged: voiceChangedInScope.length,
    textChanged: textChangedInScope.length,
    succeeded,
    errors,
    stopped,
  };
}

async function resolveTranslatedText(
  deps: GenerateLocalizationDeps,
  segment: typeof lessonSegments.$inferSelect,
  targetLanguage: string,
  context: TranslationContext
): Promise<string> {
  const { db } = deps;
  const segmentId = segment.id;

  const [existing] = await db
    .select()
    .from(segmentTranslations)
    .where(and(eq(segmentTranslations.segmentId, segmentId), eq(segmentTranslations.targetLanguage, targetLanguage)))
    .limit(1);

  // Made from English edited since (hand override or not): translate the new text below.
  const current = existing && !madeBeforeTextEdit(existing.createdAt, segment.textEditedAt) ? existing : undefined;
  if (current && !current.lengthWarning) {
    return current.translatedText;
  }
  if (current?.lengthWarning) {
    throw new Error(`${current.lengthWarning} — no audio made. Retranslate the segment (or run the course translation), then generate again.`);
  }

  const { translatedText, lengthWarning } = await translateAndStoreSegment(deps, segmentId, segment.text, targetLanguage, context);
  if (lengthWarning) throw new Error(`${lengthWarning} — no audio made. Retranslate the segment, then generate again.`);
  return translatedText;
}

// Text for previous/next-segment stitching context. Never triggers a new
// DeepL call purely for context — English always has text available
// (lesson_segments.text); a translated neighbor only contributes context if
// it's already been translated, otherwise it's omitted.
async function resolveNeighborText(
  deps: GenerateLocalizationDeps,
  neighbor: typeof lessonSegments.$inferSelect | undefined,
  targetLanguage: string
): Promise<string | undefined> {
  if (!neighbor) {
    return undefined;
  }
  if (targetLanguage === "en") {
    return neighbor.text;
  }

  const [existing] = await deps.db
    .select()
    .from(segmentTranslations)
    .where(and(eq(segmentTranslations.segmentId, neighbor.id), eq(segmentTranslations.targetLanguage, targetLanguage)))
    .limit(1);

  return existing?.translatedText;
}

async function getOrCreateLessonLocalization(deps: GenerateLocalizationDeps, lessonId: string, targetLanguage: string) {
  const { db } = deps;

  const [existing] = await db
    .select()
    .from(lessonLocalizations)
    .where(and(eq(lessonLocalizations.lessonId, lessonId), eq(lessonLocalizations.targetLanguage, targetLanguage)))
    .limit(1);

  if (existing) {
    return existing;
  }

  const [created] = await db
    .insert(lessonLocalizations)
    .values({
      lessonId,
      targetLanguage,
      ttsSeed: TTS_SEED,
      boxFolderId: deps.boxFolderId,
      status: "in_progress",
    })
    .returning();

  return created;
}

async function getLatestClip(db: Database, segmentId: string, language: string) {
  const [latest] = await db
    .select()
    .from(ttsClips)
    .where(and(eq(ttsClips.segmentId, segmentId), eq(ttsClips.language, language)))
    .orderBy(desc(ttsClips.generationAttempt))
    .limit(1);

  return latest ?? null;
}
