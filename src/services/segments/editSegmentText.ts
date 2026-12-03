// src/services/segments/editSegmentText.ts
import { and, eq, ne } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { lessons, lessonSegments, segmentTermSenses, segmentTranslations, ttsClips } from "../../db/schema.js";

export class EditSegmentTextError extends Error {
  constructor(
    public readonly statusCode: 400 | 404,
    message: string
  ) {
    super(message);
  }
}

export interface EditSegmentTextResult {
  segmentId: string;
  lessonId: string;
  text: string;
  /** False when the text was already this — nothing flagged, nothing else touched. */
  changed: boolean;
  /** The segment's change flag (lesson_segments.text_edited_at); null if never edited. */
  textEditedAt: Date | null;
  /**
   * lessons.script_text got the same edit, so the lesson isn't flagged for a
   * re-parse. False when the old text wasn't found exactly once in the script
   * (e.g. it spans a paragraph break): the segment is still edited, and the
   * script differs from the segments until the next re-parse or script load.
   */
  scriptSynced: boolean;
  /** Languages whose translation of this segment is now stale (redone by "missing" translation or by generate). */
  staleTranslations: string[];
  /** Languages (English included) with an active clip spoken from the old text (redone by generate missing). */
  staleAudio: string[];
}

/**
 * True when a translation or clip was made before its segment's English was
 * last edited — made from the old text, so stale. Null = never edited.
 */
export function madeBeforeTextEdit(createdAt: Date, textEditedAt: Date | null): boolean {
  return !!textEditedAt && createdAt < textEditedAt;
}

/**
 * Edits one segment's English in place — for small script fixes without a
 * re-parse (which would drop every translation and clip in the lesson). Sets
 * text_edited_at, the per-segment change flag: this segment's translations
 * (hand overrides included) and clips in every language become stale and are
 * redone by the normal "missing" translation/audio runs; the rest of the
 * lesson is untouched. Nothing is deleted — stale rows stay readable until
 * replaced. Claude's ambiguous-term decisions for the segment are dropped
 * (re-checked against the new text); a person's are kept.
 */
export async function editSegmentText(db: Database, segmentId: string, newText: string): Promise<EditSegmentTextResult> {
  const text = newText.trim();
  if (!text) throw new EditSegmentTextError(400, "text is empty");

  const [segment] = await db.select().from(lessonSegments).where(eq(lessonSegments.id, segmentId)).limit(1);
  if (!segment) throw new EditSegmentTextError(404, `No segment with id "${segmentId}"`);

  const base = { segmentId, lessonId: segment.lessonId, text };
  if (segment.text === text) {
    return { ...base, changed: false, textEditedAt: segment.textEditedAt, scriptSynced: true, staleTranslations: [], staleAudio: [] };
  }

  const now = new Date();
  let scriptSynced = false;
  await db.transaction(async (tx) => {
    await tx.update(lessonSegments).set({ text, textEditedAt: now }).where(eq(lessonSegments.id, segmentId));
    await tx.delete(segmentTermSenses).where(and(eq(segmentTermSenses.segmentId, segmentId), ne(segmentTermSenses.decidedBy, "person")));

    // Same edit in the script, with parsed_at moved along: the segments still
    // match the script, so the lesson isn't flagged parse-stale (that flag
    // means "re-parse the whole lesson", which this edit exists to avoid).
    const [lesson] = await tx.select({ scriptText: lessons.scriptText }).from(lessons).where(eq(lessons.id, segment.lessonId)).limit(1);
    const script = lesson?.scriptText ?? null;
    if (script !== null && script.split(segment.text).length === 2) {
      await tx
        .update(lessons)
        .set({ scriptText: script.replace(segment.text, () => text), scriptUpdatedAt: now, parsedAt: now, updatedAt: now })
        .where(eq(lessons.id, segment.lessonId));
      scriptSynced = true;
    }
  });

  const [translations, clips] = await Promise.all([
    db.select({ language: segmentTranslations.targetLanguage }).from(segmentTranslations).where(eq(segmentTranslations.segmentId, segmentId)),
    db
      .select({ language: ttsClips.language })
      .from(ttsClips)
      .where(and(eq(ttsClips.segmentId, segmentId), ne(ttsClips.qcStatus, "superseded"))),
  ]);

  return {
    ...base,
    changed: true,
    textEditedAt: now,
    scriptSynced,
    staleTranslations: [...new Set(translations.map((t) => t.language))].sort(),
    staleAudio: [...new Set(clips.map((c) => c.language))].sort(),
  };
}
