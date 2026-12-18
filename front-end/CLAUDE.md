# Project: [App Name] — Localization Pipeline Frontend

## What this is
Svelte frontend for the localization pipeline backend (separate Fastify/TS
API + repo). This app calls that API; it does not implement business logic,
touch the database, or hold any secrets (DeepL/ElevenLabs/Box/Azure Key
Vault keys stay server-side, behind ISecretsProvider, in the API project).

## Current state
The localization console, built from the "Localization Console" design:
- `/` — Home (`GET /dashboard`): "How it works" (the 7 steps), jobs in
  progress across courses (polled), needs attention — one row per course
  with short labels ("Job failed · FR", "Flagged translation · ES"), its
  items and links under "Details" (failed jobs, audit problems, stale
  lessons, flagged names), recent jobs, ElevenLabs/DeepL usage, voices.
  No course table (that's `/courses`).
- `/courses` — course list (Released/Draft filter in `?status=`, search,
  audio per language incl. EN: done = bare code `FR`, partial = % bar, 0% hidden).
- **New course** — a dialog from Home and the course list
  (`new-course-dialog.svelte`; `/courses/new` shows the same
  `new-course-flow.svelte` as a page). Step 1 Details (Box folder required,
  monday.com board optional) creates the course; step 2 Structure, only once
  it exists: From monday.com (preselected with a board) or Upload JSON (a
  sample for this course to download) → the import page's preview and
  confirm → course page; or Later. Import is never offered before the course
  exists.
- `/courses/[courseId]` — a pipeline first: the 7-step stepper (done /
  current / needs attention with the reason, e.g. "Flagged names · FR, ES" /
  not started; each tile goes to where that step is done or fixed —
  flagged names open `?lang=…&flagged=1`), a **Next step** card with the
  one recommended action (Translate and Generate audio take language
  checkboxes: missing work pre-ticked, running ones disabled, one button
  "… · N languages"; jobs queue on the backend), and a languages grid
  (translation and audio as % bars with segment counts, voice, outline ("N flagged" opens the flagged view), quiz, audit). Everything else sits
  below in collapsible sections, unchanged inside: Lessons, Jobs (the
  course requests panel), Names & descriptions, Quiz, Usage & details.
  Lessons section:
  sections → lessons, stage, per-language chips,
  parse and lesson-level translation requests. `?lang=` shows translated
  titles/descriptions under the English (Claude's flags in red, with a
  suggested fix — a DeepL retry with Claude's instruction when Claude
  passes it, else Claude's wording, labelled — and "Use suggestion…" → the
  correction form prefilled;
  "Re-check flags" in Course scaffolding adds suggestions to older flags;
  `&flagged=1` shows only flagged items, with "Get suggested fixes" when older flags have none; sections holding a flag open by default); the "Course scaffolding" panel
  runs the scaffolding command per language (Translate missing /
  Re-translate all). The "Course requests" panel starts the split job
  ("Split scripts": granularity, typo check, re-split stale with a loss
  preview) and keeps Translate disabled until every lesson is split.
  Workflow: glossary → scaffolding → review flags → split → scripts.
- `/courses/[courseId]/lessons/[lessonId]?lang=fr` (`?lang=en` = English tab, audio only) — segments side by side
  with translations, status, audio playback, per-segment and multi-select
  actions. Stale lessons show "Script changed after split" and offer
  Re-split (with what it deletes); translate actions are disabled until split.
- `/courses/import` — import from JSON: course structure (full course) or
  scripts only; Preview (`?dryRun=true`) → Confirm → "Parse N lessons".
- `/tools/tts-test` — the original `POST /tts/test` test form.
- `/ask` — **admin only** (tab hidden, `+page.ts` redirects others home): UI
  shell for the planned read-only assistant; not wired to a backend yet —
  its endpoint must enforce the admin role too.
Client-rendered (`ssr = false` in `src/routes/+layout.ts`): data loads in
the browser through the API base URL. Auth is still the dummy dev key (see
below). Build the real thing incrementally: no throwaway component/route
names that will get renamed later.

## Backend
The backend (repo root) serves its API under `/api` and, deployed, also
serves this app's static build at `/` (`src/plugins/frontend.ts`) — one
origin. Locally it runs at `http://localhost:3000`. The base URL lives in
one place (`API_BASE_URL` in `src/lib/api/api-client.ts`) — never hardcoded per call site.

## Stack
- Svelte 5 (runes), SvelteKit, TypeScript (strict, via `sv create`)
- All API calls go through one `/api` prefix (`API_BASE_URL` in `api-client.ts`),
  which is where the backend's routes live. In dev the Vite server proxies
  `/api/*` to `localhost:3000` unchanged (`vite.config.ts`); the backend has
  no CORS plugin and doesn't need one. One prefix rather than one per
  resource because backend paths like `/courses` collide with this app's
  page routes.
- Built with `adapter-static` (`fallback: 'index.html'`, `ssr = false`) into
  `build/`; `pnpm build` here, or `pnpm run build:all` at the repo root.
- No state management library — page data comes from `+page.ts` `load`
  functions; actions reload with `invalidateAll()`.
- Shared design tokens + button/card styles: `src/lib/styles/tokens.css`.
  Target languages: `src/lib/config/languages.ts` (the one place to add one).

## Auth (interim local logins, until Entra ID)
Username/password login (`/login`) against the backend's local-auth module
(`src/modules/local-auth`, repo root); the session is an HttpOnly cookie the
browser sends itself — no key or token in frontend code, and the API key
must never come back here. `+layout.ts` loads the user (`GET /auth/me`) and
redirects to `/login` on 401; `apiFetch` does the same mid-session. Admins
get `/settings/users` (create/reset/remove logins). Calls live in
`src/lib/api/auth.ts`. Entra ID later replaces the login page and `auth.ts`;
pages read only `data.user`.

## API contract
`POST /tts/test` — request body per `docs/endpoints-guide.md` /
`src/routes/tts-test.route.ts` (repo root). Response is
**raw audio bytes** (`Content-Type` from ElevenLabs, e.g. `audio/mpeg`),
not JSON — the ElevenLabs `requestId` comes back in the `x-request-id`
response header, not the body. Errors are JSON: `502 {error, message}`.
As more endpoints get wired up, treat endpoints-guide.md as the source of
truth; if something's missing there, flag it rather than assuming a shape.

## Product rules (settled in the backend — follow them in the UI)
- **Released courses are read-only.** The backend answers 409
  (`CourseReleased`) to any change. Course and lesson pages show
  `released-banner.svelte` ("Switch to Draft") and wrap their actions in a
  `<fieldset disabled>`. New action areas go inside that fieldset.
- **Request scope is explicit.** Translation/audio requests are made at
  **course, lesson, or segment** level; every request carries its scope.
  One request dialog serves all three — it never infers scope.
- **Split before translate.** Splitting is its own step (course split job
  or lesson Split). Translation never splits; it needs every lesson in scope
  `split` (`splitStatus`) — disable translate actions otherwise and say why.
  Re-splitting deletes translations and audio: preview the loss and confirm.
- **Sync vs async follows the backend.** Lesson- and segment-level calls
  are synchronous: await the result, then refresh. Course-level calls
  return a `processing_jobs` id: show progress and poll `GET /jobs/:jobId`
  every 2–3 s until `completed`/`failed`. Don't make these uniform.
- **Never hide partial failure.** Responses carry per-segment `errors[]`,
  `audioStale[]`, `needsReparse[]`, and job `progress.failed`. Show them;
  never collapse a partial success into "Done".
- **Destructive actions confirm.** Re-parse (wipes a lesson's translations
  and audio) and `force` / "Regenerate everything" need a confirm that says
  what is lost.
- **Translation and audio are separate steps.** Translating (lesson or
  segment) never regenerates audio; regenerating audio is its own action.

## Backend endpoints the UI will use
Source of truth stays `docs/endpoints-guide.md` (repo root).

| UI action | Endpoint |
|---|---|
| Home: jobs across courses, attention items, per-course language state | `GET /dashboard` |
| ElevenLabs quota this period | `GET /tts/usage` |
| Course list (status, counts, coverage) | `GET /courses` |
| Course structure + per-lesson coverage | `GET /courses/:courseId` |
| Lesson segments in one language | `GET /lessons/:lessonId/localizations/:lang` |
| Play a clip | `GET /clips/:clipId/audio` (fetched with the session cookie, played from a blob URL) |
| Split / re-split a lesson (`resplit: true` when already split) | `POST /lessons/:lessonId/parse` |
| Split a course (job; `?dryRun=true` previews the loss) | `POST /courses/:courseId/parse` |
| Import course structure (+ preview) | `POST /courses/import` (`?dryRun=true`) |
| Upload scripts only (+ preview) | `PUT /courses/:courseId/scripts` (`?dryRun=true`) |
| Scaffolding: course name, section titles, lesson names/descriptions (DeepL + Claude flags) | `POST /courses/:courseId/scaffolding/translations/:lang` (`mode: missing\|all\|flagged`) |
| Translate lesson / selected segments | `POST /lessons/:lessonId/translations/:lang` (`segmentIds?`) |
| Audio for a lesson (fills missing; `force` = all) | `POST /lessons/:lessonId/localizations/:lang/generate` |
| Regenerate one segment's audio | same, with `segmentId` + `force` |
| Retranslate one segment | `POST /segments/:segmentId/translations/:lang/retranslate` |
| Voice test | `POST /tts/test` |

Lesson-level request actions are composed in
`src/lib/localization/lesson-request.ts` (translate all / generate missing
audio / re-translate + regenerate all).

**Not in the backend yet** — flag, don't fake with hardcoded data:
nothing course-level at the moment (split, translate and audio jobs exist;
all poll `GET /jobs/:jobId`). Course status is set via `POST /courses/import` until
the BI app feeds it.

## UI conventions
- Reference design: the "Localization Console" prototype (Claude
  artifact) — course list, course page, lesson page, request dialog, job
  banner. Match its layout and vocabulary, not its prototype code.
- Status labels (exact): course **Released / Draft**; segment **Audio ready
  / Translated / QC failed / Not translated**; lesson **Split · n segments
  / Script loaded · not split / No script**, plus the badge **Script changed
  after split** for stale lessons (labels in `status-labels.ts`). English lesson tab: "No audio"
  in place of "Translated". Never color alone — always a
  text label, and colors that must differ also differ in lightness.
- Selected target language lives in the URL (`?lang=fr`), not component
  state. Show codes uppercase (`FR`), send lowercase (`fr`); set `lang` on
  elements holding translated text.
- Real `<button>`, `<a href>`, `<input>` + `<label>`; `aria-label` on
  icon-only buttons; visible focus ring; text contrast ≥ 4.5:1.

## Conventions
- kebab-case file names, matching component/export names (same rule as the
  backend repo)
- One API client module per backend resource — thin wrapper functions,
  typed request/response, no logic beyond the HTTP call itself
- Avoid speculative architecture: no generic "ApiClient" abstraction layer,
  no state library until a second page/feature concretely needs it

## Not yet decided (don't build ahead of these)
- Real auth to replace the dummy dev key (likely Entra ID / MSAL, TBD)
- Deployment target (leaning Azure Static Web Apps)
- Hosting adapter (`adapter-auto` for now; static hosting fits `ssr = false`)