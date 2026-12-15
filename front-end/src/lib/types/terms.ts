// Ambiguous terms — common words kept out of the DeepL glossaries; the sense per
// segment is decided before translation and sent to DeepL as an instruction.

export interface TermSense {
	id: string;
	/** English description Claude chooses from. */
	meaning: string;
	/** Translation per target language (lowercase code → text). */
	translations: Record<string, string>;
}

export interface AmbiguousTerm {
	id: string;
	term: string;
	note: string | null;
	active: boolean;
	senses: TermSense[];
	/** Segments with a decision for this term. */
	segmentCount: number;
	updatedAt: string;
}

export interface SaveTermInput {
	term: string;
	note?: string | null;
	active?: boolean;
	senses: { id?: string; meaning: string; translations: Record<string, string> }[];
}

export type TermOutcome = 'sense' | 'other' | 'unclear';

export interface SegmentTermDecision {
	segmentId: string;
	segmentNumber: number;
	termId: string;
	term: string;
	/** unchecked = the term is in the segment but nothing is decided yet. */
	outcome: TermOutcome | 'unchecked';
	senseId: string | null;
	meaning: string | null;
	decidedBy: 'claude' | 'person' | null;
	note: string | null;
	decidedAt: string | null;
}

export interface TermCheckResult {
	lessonId: string;
	segmentsWithTerms: number;
	asked: number;
	outcomes: { sense: number; other: number; unclear: number };
	error: string | null;
}
