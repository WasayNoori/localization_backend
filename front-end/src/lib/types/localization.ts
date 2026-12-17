import type { ResplitLoss, SplitStatus, SplitType } from './catalog';
// Mirrors the backend's lesson/segment localization endpoints
// (docs/endpoints-guide.md). Dates arrive as ISO strings over JSON.
import type { ScaffoldingReview } from './catalog';

export type SegmentStatus = 'not_translated' | 'translated' | 'audio_ready' | 'qc_failed';

export interface SegmentLocalization {
	id: string;
	sequenceIndex: number;
	sourceText: string;
	/** When a person last edited the English (PUT /segments/:id); null = as parsed. */
	sourceEditedAt?: string | null;
	/**
	 * lengthWarning: still looked truncated after DeepL retries — not voiced until retranslated or overridden.
	 * editedAt: set when a person overrode the text by hand (PUT /segments/:id/translations/:lang).
	 */
	translation: {
		text: string;
		translatedAt: string | null;
		contextUsed: string | null;
		lengthWarning?: string | null;
		editedAt?: string | null;
	} | null;
	clip: {
		id: string;
		qcStatus: string;
		qcIssues: string[];
		createdAt: string;
		generationAttempt: number;
	} | null;
	status: SegmentStatus;
	/** Translation made before the English was edited — translate redoes it. Always false for "en". */
	translationStale?: boolean;
	/** Clip spoken from different text than the current translation, or made before the English edit. */
	audioStale: boolean;
	/** Made with a voice other than the language's current one (changed in Settings) — Generate audio redoes it. */
	voiceChanged: boolean;
}

/** GET /lessons/:lessonId/localizations/:language */
export interface LessonLocalization {
	lesson: {
		id: string;
		lessonName: string;
		description: string | null;
		hasScript: boolean;
		parsedAt: string | null;
		parseStale: boolean;
		/** Translation needs "split"; "stale" = the script changed after the split. */
		splitStatus: SplitStatus;
		/** What re-splitting would delete; null unless split or stale. */
		resplitLoss: ResplitLoss | null;
		/** "segment" or "sentence"; null = not parsed. */
		granularity: SplitType | null;
		tags: string[];
		/** Name/description in this language; null if not translated (always null for en). */
		translation: {
			lessonName: string;
			description: string | null;
			stale: boolean;
			review: ScaffoldingReview;
		} | null;
	};
	language: string;
	segments: SegmentLocalization[];
}

export interface SegmentError {
	segmentId: string;
	error: string;
}

/** POST /lessons/:lessonId/parse */
export interface ParseLessonResult {
	lessonId: string;
	segmentCount: number;
	granularity: SplitType;
	parsedAt: string;
}

/** POST /lessons/:lessonId/translations/:targetLanguage */
export interface TranslateLessonResult {
	lessonId: string;
	targetLanguage: string;
	totalSegments: number;
	translated: string[];
	errors: SegmentError[];
	audioStale: string[];
	/** Lesson name/description — filled on whole-lesson calls only when missing or out of date. */
	titles: { translated: boolean; flagged: boolean; error: string | null };
}

/** POST /lessons/:lessonId/localizations/:targetLanguage/generate */
export interface GenerateLocalizationResult {
	lessonId: string;
	targetLanguage: string;
	totalSegments: number;
	missingSegments: number;
	/** Of missingSegments: clips redone because the language's voice changed since they were made. */
	voiceChanged: number;
	succeeded: string[];
	errors: SegmentError[];
}

/** POST /segments/:segmentId/translations/:targetLanguage/retranslate */
export interface RetranslateSegmentResult {
	segmentId: string;
	targetLanguage: string;
	translatedText: string;
	hasActiveAudio: boolean;
}

/** PUT /segments/:segmentId/translations/:lang — hand override (no DeepL call). */
export interface OverrideSegmentTranslationResult extends RetranslateSegmentResult {
	editedAt: string;
}

/** PUT /segments/:segmentId — edit one segment's English. staleTranslations/staleAudio are language codes. */
export interface EditSegmentTextResult {
	segmentId: string;
	lessonId: string;
	text: string;
	changed: boolean;
	textEditedAt: string | null;
	/** The same edit was applied to the lesson's stored script (old text found there exactly once). */
	scriptSynced: boolean;
	staleTranslations: string[];
	staleAudio: string[];
}
