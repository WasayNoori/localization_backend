# Monday outline module (frontend)

Imports a course's sections and lessons from its monday.com board. Backend counterpart:
`src/modules/monday-outline` (repo root).

- `monday-outline-import.svelte` — the "Monday board" mode of the Import page (`/courses/import?courseId=…&mode=monday`).
  Preview → Confirm, through the same structure import as JSON.
- `api.ts`, `types.ts` — its own API client and types.

To remove: delete this folder, the "Monday board" mode lines in `src/routes/courses/import/+page.svelte`, and the
"Import from Monday" link on the course page.
