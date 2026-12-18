// Mirrors the backend's catalog read endpoints
// (docs/endpoints-guide.md: GET /courses, GET /courses/:courseId).
// Dates arrive as ISO strings over JSON.

export type CourseStatus = 'Released' | 'Draft';

/** Claude's sanity check of a scaffolding translation: flags clearly wrong items only. null = not reviewed. */
export interface ScaffoldingReview {
	status: 'ok' | 'flagged' | null;
	note: string | null;
	/**
	 * Suggested fix per flagged field (courseName, description, title, lessonName); null if none. Advice — applied as a correction.
	 * source 'deepl' = DeepL retried with Claude's instruction and Claude passed it; 'claude' = Claude's own wording.
	 */
	suggestion: Record<string, { text: string; source: 'deepl' | 'claude' }> | null;
	/** A person corrected the text by hand (status/note are then null). */
	edited: boolean;
}

/** Per-language counts. Languages with no work yet are absent — treat as zero. */
export interface LanguageCoverage {
	language: string;
	translated: number;
	audioReady: number;
}

export interface CourseLanguageCoverage extends LanguageCoverage {
	lessonsComplete: number;
}

export interface CourseListItem {
	id: string;
	courseName: string;
	status: CourseStatus;
	sectionCount: number;
	lessonCount: number;
	segmentCount: number;
	coverage: CourseLanguageCoverage[];
	updatedAt: string;
}

export interface CourseStructureLesson {
	id: string;
	lessonName: string;
	description: string | null;
	position: number | null;
	hasScript: boolean;
	boxFileId: string | null;
	parsedAt: string | null;
	segmentCount: number;
	/** How the script was split: "segment" (~85–250 characters) or "sentence"; null = not parsed. */
	granularity: SplitType | null;
	parseStale: boolean;
	/** Translation needs "split"; "stale" = the script changed after the split. */
	splitStatus: SplitStatus;
	/** What re-splitting would delete; null unless split or stale. */
	resplitLoss: ResplitLoss | null;
	localization: LanguageCoverage[];
	tags: string[];
	/** Name/description per language; `stale` = English changed after translating. */
	translations: {
		language: string;
		lessonName: string;
		description: string | null;
		stale: boolean;
		review: ScaffoldingReview;
	}[];
}

export interface CourseStructureSection {
	id: string;
	sectionIndex: number;
	title: string;
	translations: { language: string; title: string; stale: boolean; review: ScaffoldingReview }[];
	lessons: CourseStructureLesson[];
}

export interface CourseStructure {
	id: string;
	courseName: string;
	/** Learner-facing course description (scaffolding). */
	description: string | null;
	status: CourseStatus;
	/** Top-level Box folder for this course's audio and segments; null = not set. */
	boxFolderId: string | null;
	/** The course's monday.com board; null = not set. */
	mondayBoardId: string | null;
	updatedAt: string;
	segmentCount: number;
	coverage: CourseLanguageCoverage[];
	translations: { language: string; courseName: string; description: string | null; stale: boolean; review: ScaffoldingReview }[];
	/** Lessons per split status — translation needs every lesson split. */
	readiness: CourseReadiness;
	sections: CourseStructureSection[];
	unsectionedLessons: CourseStructureLesson[];
}

/** POST /courses/import body. Array order = display order. */
export interface ImportCourseInput {
	id: string;
	courseName: string;
	/** Omit to keep the stored description; "" clears it. */
	description?: string;
	status?: CourseStatus;
	/** Top-level Box folder id. Omit to keep the stored one; "" clears it. */
	boxFolderId?: string;
	/** monday.com board id. Omit to keep the stored one; "" clears it. */
	mondayBoardId?: string;
	sections: {
		sectionIndex: number;
		title: string;
		/** Structure and metadata only — scripts are uploaded as files (updateCourseScripts). */
		lessons: { id: string; lessonName: string; description?: string; tags?: string[] }[];
	}[];
}

/** POST /courses/import result (also the ?dryRun=true preview). */
export interface ImportCourseResult {
	courseId: string;
	dryRun: boolean;
	courseCreated: boolean;
	/** Existing course whose name, description or status changed. */
	courseUpdated: boolean;
	sectionCount: number;
	lessonCount: number;
	sectionsAdded: { sectionIndex: number; title: string }[];
	sectionsRemoved: { sectionIndex: number; title: string }[];
	lessonsCreated: string[];
	lessonsUpdated: string[];
	lessonsUnchanged: string[];
	lessonsRemovedFromCourse: string[];
}

/** PUT /courses/:courseId/scripts body item. */
export interface CourseScriptInput {
	lessonId: string;
	scriptText: string;
}

/** PUT /courses/:courseId/scripts result (also the ?dryRun=true preview). */
export interface UpdateCourseScriptsResult {
	courseId: string;
	dryRun: boolean;
	scriptsChanged: string[];
	unchanged: string[];
	needsReparse: string[];
}

/** flagged = no DeepL: Claude re-checks what's flagged now and adds suggested fixes. */
export type ScaffoldingMode = 'missing' | 'all' | 'flagged';

/** POST /courses/:courseId/scaffolding/translations/:targetLanguage */
export interface TranslateScaffoldingResult {
	courseId: string;
	targetLanguage: string;
	mode: ScaffoldingMode;
	translated: { course: number; sections: number; lessons: number };
	skipped: { course: number; sections: number; lessons: number };
	/** Hand corrections left as they are (also counted in skipped). */
	keptCorrections: number;
	/** mode 'flagged' only: flagged items Claude re-checked. */
	rechecked?: number;
	/** Claude's review of this run. `error` = reviewer unavailable; translations still saved. */
	review: { ran: boolean; flagged: number; retried: number; retryFixed: number; error: string | null };
}

/** PUT /courses/:courseId/scaffolding/translations/:lang body — hand corrections, every part optional. */
export interface ScaffoldingCorrections {
	courseName?: string;
	courseDescription?: string;
	sections?: { sectionId: string; title: string }[];
	lessons?: { lessonId: string; lessonName?: string; description?: string }[];
}

export interface CorrectScaffoldingResult {
	courseId: string;
	targetLanguage: string;
	corrected: { course: number; sections: number; lessons: number };
}

/** Course-level details (POST /courses, PATCH /courses/:id) — not sections or lessons. */
export interface CourseDetailsInput {
	courseName?: string;
	/** "" clears it. */
	description?: string;
	status?: CourseStatus;
	/** Numeric Box folder id; "" clears it. */
	boxFolderId?: string;
	/** Numeric monday.com board id; "" clears it. */
	mondayBoardId?: string;
}

export interface NewCourseInput extends CourseDetailsInput {
	/** Also the lesson-id prefix (25Sim → 25Sim01_01). Fixed once created. */
	id: string;
	courseName: string;
}

/** The stored course row returned by create/edit. */
export interface CourseDetails {
	id: string;
	courseName: string;
	description: string | null;
	status: CourseStatus;
	boxFolderId: string | null;
	mondayBoardId: string | null;
	updatedAt: string;
}

/** GET /courses/:courseId/characters — counted on demand, nothing stored. */
export interface CharacterProgress {
	done: number;
	remaining: number;
}
export interface LanguageCharacterCounts {
	language: string;
	/** English characters sent to DeepL (what DeepL bills). Null for English. */
	translation: CharacterProgress | null;
	/** Spoken characters (what ElevenLabs bills); `remainingEstimated` is the part of `remaining` estimated from English. */
	audio: CharacterProgress & { remainingEstimated: number };
	expansionRatio: number | null;
}
export interface CourseCharacterCounts {
	courseId: string;
	countedAt: string;
	english: {
		characters: number;
		segments: number;
		segmentCharacters: number;
		unparsedLessons: number;
		unparsedCharacters: number;
		lessonsWithoutScript: number;
	};
	languages: LanguageCharacterCounts[];
}

/** How a lesson's script is split for translation and audio. */
export type SplitType = 'segment' | 'sentence';

/** Where a lesson stands before translation (backend ILessonReadinessService). */
export type SplitStatus = 'no-script' | 'not-split' | 'split' | 'stale';

/** What re-splitting a lesson deletes. */
export interface ResplitLoss {
	segments: number;
	/** Segment translations per language, e.g. { fr: 42 }. */
	translations: Record<string, number>;
	/** Clips not superseded, all languages. */
	activeClips: number;
}

export interface CourseReadiness {
	total: number;
	split: number;
	notSplit: number;
	stale: number;
	noScript: number;
}

/** POST /courses/:courseId/parse body. */
export interface CourseSplitOptions {
	/** Omitted: new splits are segments, re-splits keep the lesson's own. */
	granularity?: SplitType;
	proofread: boolean;
	resplitStale: boolean;
}

/** POST /courses/:courseId/parse?dryRun=true — what the split job would do. */
export interface CourseSplitPlan {
	dryRun: true;
	lessons: {
		lessonId: string;
		status: SplitStatus;
		action: 'split' | 'resplit' | 'skip';
		reason: string | null;
		granularity: SplitType | null;
		proofread: boolean;
		loss: ResplitLoss | null;
	}[];
	totals: { split: number; resplit: number; skipped: number; proofread: number; loss: ResplitLoss };
}
