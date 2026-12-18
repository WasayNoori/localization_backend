// src/interfaces/ITranslationReviewer.ts

/** One translated piece of course text (scaffolding or a quiz question/answer) to sanity-check. */
export interface ReviewItem {
  /** Caller's id for matching verdicts back (e.g. "section:<uuid>"). */
  key: string;
  kind: "course" | "courseDescription" | "section" | "lessonName" | "lessonDescription" | "quizQuestion" | "quizAnswer";
  source: string;
  translation: string;
}

export interface ReviewRequest {
  /** Target language code, e.g. "fr". Source is always English. */
  targetLanguage: string;
  /** English course outline (course, section and lesson titles) for context. */
  context: string;
  items: ReviewItem[];
}

export interface ReviewVerdict {
  key: string;
  /** True only when the translation is clearly wrong — never for style or preference. */
  flagged: boolean;
  /** One sentence, only when flagged. */
  reason: string | null;
  /** Only when flagged: the translation with the smallest change that fixes the error. Advice — never stored as the text. */
  suggestion: string | null;
  /**
   * Only when flagged: a short word-choice instruction for the translator (DeepL custom_instructions),
   * e.g. 'Translate "data" as "données" (information), never as a reference.' Used to retry the item.
   */
  instruction: string | null;
}

/**
 * Second opinion on machine translations. Biased toward the translation:
 * flags clearly wrong items only, and for those suggests a minimal fix.
 * DeepL's text is always what's stored; a person applies a suggestion.
 */
export interface ITranslationReviewer {
  review(request: ReviewRequest): Promise<ReviewVerdict[]>;
}
