# How to Modify Guide

Purpose: "Where do I go to change X" — a map from common change requests to
the exact file/folder to start in. Not rationale (see decisions.md), not
what-it-does (see endpoints-guide.md) — purely where to make a change.

Format:
## To <change something>
Start in: <file/folder path>
Also touch: <other files affected, if any>

Example entries to seed:
## To add a new endpoint
Start in: routes/ — add route file, register in routes/index.ts, wire any
new service in container.ts

## To change how a course/section/lesson structure is loaded
Start in: src/services/catalog/importCourseStructure.ts
Also touch: src/routes/courses.route.ts (request schema), src/db/schema.ts
(courses, course_sections, course_lessons, lessons)

## To change what counts as "translated" / "audio ready" in the UI
Start in: src/services/catalog/getLessonLocalization.ts (per-segment status)
Also touch: src/services/catalog/getLocalizationCoverage.ts (counts)

## To change what the Home page shows (attention items, per-course state)
Start in: src/services/dashboard/DbDashboardService.ts (data, GET /dashboard)
Also touch: src/interfaces/IDashboardService.ts, front-end/src/routes/+page.svelte,
front-end/src/lib/localization/pipeline.ts (step states, next step, language chips —
shared with the course page)

## To change how scaffolding (titles/descriptions) is translated
Start in: src/services/translation/translateScaffolding.ts
Also touch: src/services/translation/translateTexts.ts (the single DeepL path)

## To change what Claude flags in scaffolding translations
Start in: src/services/review/ClaudeTranslationReviewer.ts (`SYSTEM_PROMPT`)
Model: `ANTHROPIC_REVIEW_MODEL` env var; key: `anthropic-api-key` secret

## To add or rename a Key Vault secret
`src/config/key-vault-names.ts`: logical name → vault name. Locally, also
add the logical name to `.secrets.local.json` (and an empty entry in
`.secrets.local.example.json`).

## After uploading a DeepL glossary (or for a new language)
`npm run glossaries:sync -- --dry-run`, then without `--dry-run` (or
`POST /glossaries/sync`). Picks the newest English→X glossary per language
from DeepL — nothing to configure. Rule lives in
`src/services/glossaries/syncGlossariesFromProvider.ts`.

## To use a real key locally (dummy mode)
Copy `.secrets.local.example.json` to `.secrets.local.json` (git-ignored) and
add `"<logical name>": "<value>"` — e.g. `anthropic-api-key`. Restart the
server; the file is read once at startup.

## To change how hand overrides of segment translations work
- Write: `src/services/translation/overrideSegmentTranslation.ts` (route in `segments.route.ts`).
- What keeps them: `keepEdited` in `translateLessonSegments.ts`, and `segmentState` in `translateCourseLessons.ts`.
- What replaces them: `translateAndStoreSegment.ts` sets `editedAt: null`.

## To change what happens when a segment's English is edited
- Write: `src/services/segments/editSegmentText.ts` (route in `segments.route.ts`); `madeBeforeTextEdit` there is the one staleness rule.
- Translation side: `segmentState` in `translateCourseLessons.ts`, `editedSegmentIds` in `translateLessonSegments.ts`, `resolveTranslatedText` in `generateLocalizationForLesson.ts`.
- Audio side: `textChangedClips` in `findMissingSegments.ts` (superseded in `generateLocalizationForLesson.ts`).
- UI flags: `translationStale` / `audioStale` / `sourceEditedAt` in `getLessonLocalization.ts`.

## To change how hand corrections to scaffolding work
`src/services/translation/correctScaffolding.ts` (validation + write) and
the `redo` rule in `translateScaffolding.ts` (which rows `mode: "all"`
re-translates). Column: `edited_at` on the three `*_translations` tables.

## To change the output folder layout / file names
`src/services/output/outputLayout.ts` (folder + file names, Segments.txt
and Script.txt formats). Root: `LOCAL_OUTPUT_ROOT`. Language folder names:
`src/config/languages.ts`. Box later = a new `ILessonOutputStore`
implementation wired in `container.ts`.

## To change how a course translation job runs
Fan-out + resume rule: `src/services/translation/translateCourseLessons.ts`.
Job row, conflict check: `src/services/jobs/courseTranslationJob.ts`; the
per-course queue it shares with split jobs: `courseJobQueue.ts`. Restart
recovery: see below.

## To change what counts as "split" / "stale" (and what blocks translation)
The rule: `classifyLesson` in `src/services/readiness/lessonReadiness.ts`
(also the reason wording and `LessonsNotSplitError`). The queries (and the
re-split loss counts): `DbLessonReadinessService.ts`. Translation's gates:
`assertCourseSplit` / `assertLessonSplit`, called from
`courseTranslationJob.ts`, `translateCourseLessons.ts`,
`translateLessonSegments.ts`. Console wording: `front-end/src/lib/localization/split-readiness.ts`.

## To change how a course split job runs
What happens to each lesson (split / re-split / skip): `planCourseSplit`
(`src/services/parsing/planCourseSplit.ts`) — the dryRun preview uses the
same function. Job row, conflicts, run loop: `src/services/jobs/courseSplitJob.ts`.
Proofreading step and the lesson-level rules (`resplit` flag, job conflicts):
`src/services/parsing/splitLesson.ts`.

## To change what happens to jobs after a server restart
Startup loop, resume cap, failure reasons:
`src/services/jobs/resumeInterruptedJobs.ts` (run on `onReady` by
`src/plugins/job-resume.ts`). Per job kind: its `IJobResumer`
(`CourseTranslationJobResumer`, `CourseSplitJobResumer`, `CourseAudioJobResumer` — voice check —,
`modules/quiz/QuizJobResumer`). A new job kind: split its start function
into insert + `enqueue…Job(deps, job)` and push a resumer into
`app.jobResumers` (core: `container.ts`; module: its `index.ts`).

## To change what the script proofreader fixes
Prompt: `src/services/proofreading/ClaudeScriptProofreader.ts`. What gets
applied automatically vs listed for review: `whyNotMechanical` in
`src/services/proofreading/applyScriptCorrections.ts`.

## To change the Box folder layout or file names
`services/output/outputLayout.ts` — `lessonDirInCourse`, `clipsDirInCourse`,
`clipFileName`, `segmentsFileName`, `scriptFileName` are shared by the local folder and Box.
Box find-or-create and new-version uploads: `services/storage/BoxFileStorageService.ts`.

## To change where generated clips are saved
`IClipStore` — `BoxClipStore` (the generate endpoint, wired in `plugins/container.ts`)
or `LocalFolderClipStore` (`npm run audio:generate`, the local POC). File names
come from `services/output/outputLayout.ts` (`clipFilePath`).

## To change formal/informal "you" for a language
`PUT /languages/:lang/translation-settings` (`language_translation_settings.formality`),
applied in `services/translation/translateTexts.ts`. Then re-run
`course:translate` for that language — rows with the old formality are stale.

## To add or change an ambiguous term (word kept out of the glossary)
`POST/PUT /terms` (console: Terms page). Remove the word from the DeepL
glossary too. Then re-run the course translation: the check decides senses for
new segments, and translations whose instructions changed are redone.
Wording of the instruction: `services/terms/termGuidance.ts`. Claude's prompt:
`services/terms/ClaudeTermSenseResolver.ts`. Matching (plurals, word
boundaries): `services/terms/termMatcher.ts`.

## To change voice settings per language
In the console: Settings. API: `PUT /languages/:lang/voice-settings`.
Settings page UI: `front-end/src/routes/settings/+page.svelte` (form state,
one Save bar for all languages), one card per language in
`voice-settings-card.svelte`, form defaults in
`front-end/src/lib/localization/voice-settings-form.ts`.
Starting values for new languages: `src/config/voice-defaults.ts`. Allowed
ranges: `language-voice-settings.route.ts`.
What counts as "made with an old voice" (redone by Generate missing audio):
`findMissingSegments` in `src/services/generation/findMissingSegments.ts`
(compares `tts_clips.voice_id` to the current voice).

## To change where parse reads the script from
Start in: src/services/parsing/parseLessonSegments.ts (`loadScriptText`)

## To change what DeepL receives as context
Start in: src/services/translation/buildLessonContext.ts (size cap, window)
Also touch: translateAndStoreSegment.ts (what's stored in context_used)

## To change how sentences are split
Start in: spacy-nlp-service/nlp/rules.py

### API Routes
the routes are added to /Routes/ folder. For example tts-route.ts.  They are all registered in /Routes/index.ts. THis means that in app.ts I am only importing from Index.ts and don't have to grow it each time a route is added. 

### Key Vault Changes
When going live: set SECRETS_PROVIDER=azure-key-vault and KEY_VAULT_URL=https://<vault>.vault.azure.net/ â no code changes needed, DefaultAzureCredential picks up managed identity in Azure.
- App Service: enable system-assigned managed identity; grant it *Key Vault Secrets User* on AIFastAPI.
- Vault must hold every logical name in `.secrets.local.example.json`, either as-is or via `src/config/key-vault-names.ts`.
- Check: `az keyvault secret list --vault-name AIFastAPI --query [].name -o tsv`
- Full steps: `docs/azure-keyvault-setup.md`

### Authorizations
auth.ts blocks all except the ones that are explicitly exempt such as health.

Current auth: interim local logins (session cookie, `src/modules/local-auth`) plus the shared `x-api-key` for scripts — see "To switch to Entra ID" below.

**Decision (not yet implemented):** move to Entra ID (Azure AD) App Registrations using the client-credentials flow, for both expected consumer types:
- Service-to-service (main usage) — another backend calling this API directly.
- Team-built consumers (custom internal apps, Monday.com apps) — not a fixed/known set upfront, grows over time.

Why this over alternatives:
- A static shared key has no per-consumer identity, no audit trail, and rotating it breaks every consumer at once.
- A hand-rolled signed JWT fixes expiry/claims but still requires building and securing our own signing secret + token-issuing endpoint, and doesn't solve identity for browser-exposed tokens.
- Entra ID App Registrations give each consumer its own client_id/secret, independently revocable, with Microsoft handling token issuance/signing/JWKS. New consumers (a new custom app, a new Monday integration) just get a new App Registration — no changes to existing consumers.
- Team-specific defaults (glossary, voice ID, etc.) can be keyed off the caller's `appid`/`azp` claim in the validated token, so consumers just call the endpoint and get results without passing config each time.

Implementation deferred until this is actually needed.

## To add, reset or remove a login / change who is admin
UI: `/settings/users` (admin). CLI (admins too): `npm run users:create --
<username> [--admin] [--reset] [--delete]` (`src/scripts/create-user.ts`).
Logic: `src/modules/local-auth/localUsers.ts`; session length, lockout:
`SESSION_DAYS`, `loginThrottle.ts`.

## To make a route need no login, or admin only
`config: { public: true }` / `preHandler: requireAdmin` (from
`src/plugins/auth.ts`) in the route options.

## To switch to Entra ID (Azure AD)
`src/modules/local-auth/README.md` — new `IRequestAuthenticator`, swap the
module line in `src/app.ts`. Frontend: `front-end/src/routes/login/` and `front-end/src/lib/api/auth.ts`.

## To change how the frontend is served, or the `/api` prefix
Prefix: `src/config/http.ts` (also `API_BASE_URL` in `front-end/src/lib/api/api-client.ts`).
Static files, cache headers, SPA fallback: `src/plugins/frontend.ts`; build
folder: `FRONTEND_DIR` (`src/config/env.ts`). Frontend build output:
`adapter-static` in `front-end/vite.config.ts`.

## To change the Azure deploy
Start in: `.github/workflows/main_splocalization.yml` (runs on every push to
`main`). Builds both apps with pnpm, ships `dist/`, `front-end/build/` and
production `node_modules`. App settings and Key Vault access:
`docs/azure-keyvault-setup.md`.
