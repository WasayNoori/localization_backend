# Quiz module (frontend)

Interim quiz translation, detachable. Backend counterpart: `src/modules/quiz` (repo root).

- `quiz-translation-panel.svelte` — mounted with one line on the course page (`src/routes/courses/[courseId]/+page.svelte`).
- `api.ts`, `types.ts` — its own API client and types.

To remove: delete this folder and the panel's import + tag on the course page. The course jobs panel already ignores
jobs of type `quiz`, so nothing else changes.
