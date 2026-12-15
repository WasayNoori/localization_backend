// Quiz module (detachable — see README.md). Mirrors the backend's src/modules/quiz endpoints.

/** GET /courses/:courseId/quiz — what the source holds, read live. */
export interface QuizSourceSummary {
	courseId: string;
	source: string;
	questions: number;
	byStatus: Record<string, number>;
	withoutQuestionText: string[];
	lessonsNotInCourse: string[];
}
