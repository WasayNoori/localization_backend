# Endpoints Guide

Purpose: Practical reference for every endpoint — what it does, whether it's
sync or async, and what it calls underneath. This is what to check before
wiring up frontend or extending an endpoint.

Per endpoint, cover:
- Method + path
- Sync (returns result directly) or async (returns job ID, must poll)
- Request body shape (link to /requests-response-shapes if a detailed
  example exists there — don't duplicate full payloads here)
- Which service function/interface it calls underneath
- Notable edge cases (e.g. partial failure behavior for fan-out endpoints)

**Paths:** every endpoint below lives under `/api` (e.g. `GET /api/courses`);
paths here omit the prefix. Swagger UI: `/api/docs`. `/` and every other
non-`/api` path is the frontend.

**Auth (every endpoint):** a session cookie from `POST /auth/login` (browser)
or the `x-api-key` header (scripts, Postman, Swagger; acts as admin) — else
`401`. Exceptions (`config: { public: true }`): `GET /health`,
`POST /auth/login`, `POST /auth/logout` (and Swagger, `/api/docs`).

**Released courses are read-only.** Every `POST`/`PUT`/`PATCH`/`DELETE`
naming a course (`:courseId`, or `id` in the `POST /courses/import` body), a
lesson (`:lessonId`) or a segment (`:segmentId`) of a course whose status is
`Released` gets `409 { error: "CourseReleased", message }` — including
`?dryRun=true` previews. A lesson is locked when any of its courses is
Released. Open: reads (incl. the audit), `PATCH /courses/:courseId` (set it
back to Draft) and any request whose body sets `status: "Draft"`. Status
is always Draft or Released (new courses: Draft). Hook: `src/plugins/course-lock.ts`
(`config: { courseLockExempt: true }` exempts a route).

---

## Logins — `/auth/*`, `/users` (local-auth module, interim until Entra ID)

Sync, DB only (`src/modules/local-auth/localUsers.ts`).
- `POST /auth/login` `{ username, password }` → `200 { user }` + HttpOnly
  `loc_session` cookie (7 days). `401` wrong username or password (one
  message for both); `429` after 5 wrong passwords for a username (15 min,
  in-memory).
- `POST /auth/logout` → `204`, ends the session, clears the cookie.
- `GET /auth/me` → `{ id, username, role }` (`admin` | `user`).
- Admin only (`403` otherwise): `GET /users`; `POST /users { username,
  password? }` → `201 { user, password }` (role `user`; no password =
  generated; shown this once); `POST /users/:id/reset-password { password? }`
  → `{ username, password }`, ends their sessions; `DELETE /users/:id` →
  `204` (`403` for admins — the CLI handles those). CLI: `npm run
  users:create -- <username> [--admin] [--reset] [--delete]`.

---

## `GET /jobs/:jobId`

Sync — straight read, no polling logic of its own (this endpoint IS what
you poll). Returns the `processing_jobs` row as-is: `status`, `progress`
(`{ total, succeeded, failed, skipped?, options?, error? }`), timestamps.
404 if `jobId` doesn't exist. No service/interface underneath — queries
`processing_jobs` directly. `status`: `running` → `completed` (nothing
failed) or `failed` (some lessons failed — `succeeded` still lists the rest;
or the whole job died: `progress.error`). Jobs left `pending`/`running` by a
server restart are resumed at startup — same `jobId`, `progress.resumes`
counted, a "Resumed after a server restart" note — or marked `failed` with the
reason in `error` (more than 3 resumes, a generate job whose language's voice
changed, or an unknown job type).

Jobs are created by `POST /courses/:courseId/parse` (split, type `parse`),
`POST /courses/:courseId/translations/:lang` (below) and the course audio
job (`generate`).

---

## `POST /courses/:courseId/parse`

Async — course split job: `startCourseSplitJob`
(`src/services/jobs/courseSplitJob.ts`). Splitting is its own step, before
translation. Body (optional): `{ granularity?: "segment" | "sentence",
proofread?: boolean, resplitStale?: boolean }`. Per lesson in course order
(`planCourseSplit`, from `ILessonReadinessService`):
- `not-split` → split (proofread first when `proofread`, only scripts never
  proofread; mechanical fixes applied, the rest in `progress.review`);
- `stale` (script changed since the split) → re-split only with
  `resplitStale: true` (default false) — deletes its translations and audio;
- `split` → skipped ("already split"); switching granularity is per lesson;
- `no-script` → skipped and listed.
`granularity` omitted: new splits are `segment`, re-splits keep the lesson's
own. `?dryRun=true` → `200 { dryRun, lessons: [{ lessonId, status, action:
"split" | "resplit" | "skip", reason, granularity, proofread, loss }],
totals: { split, resplit, skipped, proofread, loss } }` where `loss` =
`{ segments, translations: { lang: n }, activeClips }` a re-split deletes;
nothing changes. Otherwise `202 { jobId, job }` (type `parse`, no
`targetLanguage`); progress `succeeded` (split), `skipped`, `failed`,
`stats { proofread, fixesApplied, split, resplit }`, `review`, `notes`.
Runs on the same per-course queue as translate jobs; resumed after a
restart (lessons already split are skipped). `409 { jobId, job }` while a
split, translate or generate job is pending/running for the course; `404`
unknown course.

---

## `POST /courses/:courseId/translations/:targetLanguage`

Async — course translation job: `startCourseTranslationJob`
(`src/services/jobs/courseTranslationJob.ts`) over `translateCourseLessons`
(`src/services/translation/translateCourseLessons.ts`), which calls the
lesson translation (`translateLessonSegments`) for each lesson, one at a
time, in course order. **Every lesson must be split from its current script
first** (`POST /courses/:courseId/parse`) — otherwise `400 { error, message,
lessons: [{ lessonId, status, reason }] }` (e.g. `"02_01" not-split "not
split"`, `"01_04" stale "script changed since split"`, no-script lessons too)
before any work; translation never splits or proofreads. A queued job
re-checks when it starts and fails with the same list if the course changed.
Body (optional): `{ mode: "missing" | "all" }`. `missing` (default) sends
only segments with no translation in that language — so a re-run continues
an interrupted or partly failed job; whole untranslated lessons also get
their missing name/description. `all` re-translates every segment.
`proofread` / `parseType` → `400` (moved to the split job). Returns
`202 { jobId, job }`; poll `GET /jobs/:jobId`. `409 { jobId, job }` if that
course + language already has an active job. `400` for `en`, `404` unknown
course. Text only — never audio. CLI equivalent (no server):
`npm run course:translate -- <courseId> fr es it [--all] [--max-seconds N]`
(stops with the same list when a lesson isn't split).

---

## `POST /courses/:courseId/outputs/segments`

Sync — `writeCourseSegmentsFiles`
(`src/services/output/writeCourseSegmentsFiles.ts`) through
`ILessonOutputStore` (`LocalFolderLessonOutputStore`, root
`LOCAL_OUTPUT_ROOT`). Body `{ languages: ["en","fr",…], courseFolder? }`
(`courseFolder` relative to the root, default the course name; `..` and
absolute paths → 400). Writes, per parsed lesson and language,
`<courseFolder>/<LANG>/<lessonId>/<Language> Segments.txt`: blocks of
`001` + text, blank line between, CRLF, UTF-8 — numbers match the future
clip names `<Language> Clips/<lessonId>_<lang>_001.mp3`. A translated file
is written only when every segment is translated; otherwise listed in
`skipped`. Overwrites. `400` if `LOCAL_OUTPUT_ROOT` isn't set. CLI:
`npm run outputs:segments -- <courseId> "<courseFolder>" en fr es it`.

---

## `POST /lessons`

Sync — plain CRUD insert into `lessons`, no service/interface underneath
(same pattern as `GET /jobs/:jobId`). Body: `{ id, lessonName, boxFileId? }`.
`id` is caller-assigned and never rekeyed (see `docs/decisions.md`), so this
is how a lesson gets registered — typically once its English script is
already uploaded to Box and you have the Box file ID in hand — before
calling `POST /lessons/:lessonId/parse`. Returns the created row with `201`;
`409 Conflict` if `id` already exists.

---

## `POST /courses/import`

Sync — loads or refreshes a whole course structure in one transaction.
Logic in `importCourseStructure` (`src/services/catalog/
importCourseStructure.ts`), DB only. Body:
`{ id, courseName, description?, status?, sections: [{ sectionIndex, title,
lessons: [{ id, lessonName, description?, tags? }] }] }` —
sections and lessons in display order (array position becomes
`course_lessons.position`). Course `description`: omit to keep the stored
one, `""` to clear it. The result also has `courseUpdated` (existing course
whose name, description or status changed).

- Idempotent upsert: course by `id`, sections by `(course_id,
  section_index)`, lessons by `id`. The payload is the complete structure —
  sections and memberships missing from it are removed from this course.
  Lessons are never deleted (they may belong to other courses and own
  segments/audio).
- **Structure and metadata only — no script text.** Scripts come through
  `PUT /courses/:courseId/scripts` (the console uploads one `.txt` per
  lesson, named by lesson id). Existing scripts are never touched.
- Returns `{ courseId, sectionCount, lessonCount, lessonsCreated,
  lessonsUpdated }`.
- `400` on duplicate `sectionIndex` or a lesson id repeated within the
  course.
- `?dryRun=true` runs the same transaction and rolls it back — a preview
  that can't disagree with the real import. The result (both modes) also
  carries `dryRun`, `courseCreated`, `sectionsAdded`, `sectionsRemoved`,
  `lessonsUnchanged` and `lessonsRemovedFromCourse`; `lessonsUpdated` now
  lists only lessons whose name or description actually changed.

---

## `PUT /courses/:courseId/scripts`

Sync — scripts-only upload, `updateCourseScripts`
(`src/services/catalog/updateCourseScripts.ts`). Body:
`{ scripts: [{ lessonId, scriptText }] }`. Sets `lessons.script_text` for
lessons already in the course, bumping `script_updated_at` only when the
text actually changes. Structure and membership are untouched, so a partial
list is safe — unlike `POST /courses/import`, whose payload is the full
structure. All-or-nothing: `400` if a `lessonId` is duplicated or isn't in
this course, `404` if the course doesn't exist. Never parses. A new script
clears the typo-check marker (`script_source_text`), so the next Translate
checks it again; re-uploading the original file of a script the typo check
already fixed counts as unchanged (the fixes are kept). Returns
`{ courseId, dryRun, scriptsChanged, unchanged, needsReparse }`;
`?dryRun=true` previews without saving.

---

## `POST /courses/:courseId/scaffolding/translations/:targetLanguage`

Sync — the **scaffolding command**: `translateCourseScaffolding`
(`src/services/translation/translateScaffolding.ts`). Translates the course
name + description, every section title and every lesson's name +
description into one language, then has Claude sanity-check the results.
The course description is also part of the outline sent as context.

1. DeepL via `translateTexts` (the single DeepL path: language glossary,
   English source; ≤50 texts per request) with the course outline (all
   English titles) as `context`.
2. Claude (`ITranslationReviewer`) reviews the new translations with the
   same outline and flags only clearly wrong items — meaning lost or
   contradicted, nonsense in a CAD context, wrong language, garbled. For
   each flagged item it also returns a suggested fix and a short
   word-choice instruction for DeepL.
3. **Retry:** each flagged item with an instruction goes to DeepL once
   more, alone (same glossary and context + the instruction as
   `custom_instructions`); Claude re-checks the retries in one call. A
   retry Claude passes becomes the suggestion (`source: "deepl"`); else
   Claude's own wording stays (`source: "claude"`). Advice only — DeepL's
   first text is what's stored; a person applies a suggestion as a hand
   correction (`PUT` below). A retry failure just keeps Claude's wording.
4. Writes `course_translations`, `section_translations`,
   `lesson_translations` with `review_status` (`ok` / `flagged` / null),
   `review_note` and `review_suggestion` (`{ <field>: { text, source } }`,
   flagged fields only; shown as `review.suggestion` in
   `GET /courses/:courseId`).

Body (optional): `{ mode: "missing" | "all" | "flagged" }` — `missing`
(default) sends only never-translated or English-changed items; `all`
re-translates and re-reviews everything except hand corrections whose
English is unchanged (see `PUT` below); `flagged` re-translates nothing —
Claude re-checks the rows flagged now (stored text) with the same retry
(DeepL only for the retries), giving each a suggested fix (how flags from
before suggestions get one) and clearing a flag it no longer stands by.
Returns `{ courseId, targetLanguage, mode, translated: {course, sections,
lessons}, skipped: {…}, keptCorrections, review: { ran, flagged, retried,
retryFixed, error }, rechecked? }` (`rechecked`: `flagged`
mode only, items sent). A reviewer failure (no `anthropic-api-key`, Claude
down) is reported in `review.error` — translations are still saved,
unreviewed. `400` for `en` or an unknown `mode`, `404` unknown course,
`502` if DeepL fails (nothing written). Sync on purpose — a few batched
requests, not a per-lesson fan-out. (Replaces `POST
/courses/:courseId/titles/translations/:lang`.)

---

## `PUT /courses/:courseId/scaffolding/translations/:targetLanguage`

Sync — hand corrections: `correctScaffolding`
(`src/services/translation/correctScaffolding.ts`). Stores the text as typed
— no DeepL or Claude call. Body, every part optional:

```json
{
  "courseName": "…",
  "courseDescription": "…",
  "sections": [{ "sectionId": "<uuid>", "title": "…" }],
  "lessons": [{ "lessonId": "25Sim04_05", "lessonName": "…", "description": "…" }]
}
```

Each row gets today's English as its source snapshot (so it's current),
`edited_at = now()`, and Claude's review cleared (a person decided). A lesson
field left out keeps its current translation; a lesson with no translation
yet needs `lessonName` (and `description` if the English has one). All-or-
nothing: any bad item → `400`, nothing written. `400` also for `en`, empty
text, or ids not in this course; `404` unknown course. Returns `{ courseId,
targetLanguage, corrected: {course, sections, lessons} }`. Corrections
survive `mode: "all"`; once the English changes they're stale and the next
run replaces them like any other stale row.

---

## `GET /dashboard`

Sync, read-only — `IDashboardService` (`src/services/dashboard/
DbDashboardService.ts`). The console's Home page in one call, a fixed number
of queries whatever the course count:
- `inProgress[]` — pending/running jobs across every course, oldest first
  (`id, courseId, courseName, type, targetLanguage, status, progress,
  createdAt, updatedAt`). Poll each with `GET /jobs/:jobId`.
- `recentlyCompleted[]` — last 10 completed jobs, newest first.
- `attention[]` — `{ kind, courseId, courseName, language, count, detail,
  jobId }`. `failed-job`: the newest job of a kind (course + type + language,
  text-only audio jobs counted apart) failed — a later success clears it.
  `audit-failed`: the newest audio job's audit found problems (missing work
  alone isn't one; a job failed only by its audit is listed once, as this;
  an out-of-date audit isn't one).
  `stale-lessons`:
  scripts changed after the split. `flagged-names`: Claude-flagged
  names/descriptions per language.
- `courses[]` — `GET /courses` fields plus `boxFolderId`, `mondayBoardId`,
  `scaffoldingTotal` (course name + sections + lessons), `readiness` counts
  and `languages[]`: `{ language, translated, audioReady, lessonsComplete,
  scaffolding: { translated, flagged } | null (English), audit: { ok,
  problems, missing, checkedAt, outdated } | null (`missing` = lessons not
  done yet, course-level items one each; `outdated` = another completed job
  in that language — quiz, translate, audio; not Segments.txt/Script.txt —
  finished after `checkedAt`), latestJobs: { <type>: status } }` (an audio
  job failed only by its audit reads `completed`). Languages
  with no work are absent.
- `usage.deeplBilledCharactersThisMonth` — `billed_characters` summed over
  segment translations stored since the 1st (UTC). Rows replaced later
  don't count; Claude has no usage data. ElevenLabs: `GET /tts/usage`.

---

## `GET /courses`

Sync, read-only — `listCourses` (`src/services/catalog/listCourses.ts`).
Every course with `status` (`Draft` | `Released`), `sectionCount`,
`lessonCount`, `segmentCount`, and `coverage[]` per language
(`translated`, `audioReady` segment counts, `lessonsComplete`). Counts come
from `getLocalizationCoverage` — three grouped queries, independent of
course size. Languages with no work yet are absent; treat as zero. Also
`boxFolderId` and `mondayBoardId`.

---

## `GET /courses/:courseId`

Sync, read-only — `getCourseStructure` (`src/services/catalog/
getCourseStructure.ts`). Returns ordered sections → ordered lessons, each
with `hasScript`, `boxFileId`, `parsedAt`, `segmentCount`, `parseStale`
(script changed since last parse), `splitStatus` (`no-script` | `not-split`
| `split` | `stale`) and `resplitLoss` (`{ segments, translations: { lang: n },
activeClips }` a re-split would delete; null unless split or stale),
`localization[]` per language, `tags`,
and `translations[]` (`language`, `lessonName`, `description`, `stale`,
`review`). Sections carry `translations[]` (`language`, `title`, `stale`,
`review`) and the course carries `translations[]` (`language`,
`courseName`, `stale`, `review`) — `stale` means the English changed after
it was translated; `review` is `{ status: "ok" | "flagged" | null, note }`
from Claude's sanity check. The
course itself also carries `readiness: { total, split, notSplit, stale,
noScript }` (translation needs every lesson split), `status`, `segmentCount` and `coverage[]` (same
shape as `GET /courses`). Lessons in the course with no section
appear in `unsectionedLessons`. 404 if `courseId` doesn't exist.

---

## `POST /lessons/:lessonId/parse`

Sync — lesson-level split. `splitLesson` (`src/services/parsing/splitLesson.ts`)
applies the same rules as the course split job, then `parseLessonSegments`
(`src/services/parsing/parseLessonSegments.ts`) reads the lesson's English
script from `lessons.script_text` (falling back to Box via `boxFileId` only
when `script_text` is null), splits it via spaCy, and rewrites
`lesson_segments` in one transaction (cascading to delete existing
`segment_translations`/`tts_clips` — see `docs/decisions.md` on re-parse
being destructive). Body (optional) `{ type?: "segment" | "sentence",
resplit?: boolean }`:
- a lesson not split yet is split;
- one already split — current or `stale` (script changed since) — is
  re-split only with `resplit: true`; otherwise `409 { error, message,
  readiness }` (readiness carries `loss`, what the re-split deletes);
- no script → `400`; unknown lesson → `404`;
- `409 { jobId, job }` while a translate, generate or split job is active
  for any course the lesson is in.
`segment` packs sentences into ~85–250 character segments; `sentence` makes
one segment per sentence (tighter video sync). Omitted = what the lesson was
split with last (`segment` if never). Stored per row in
`lesson_segments.granularity` and shown as `granularity` on the lesson.
Everything downstream (translation, audio, Segments.txt, audit) treats both
the same. Needs a spaCy service with the granularity option — an older one
fails the split rather than silently returning segments. Returns
`{ lessonId, segmentCount, granularity, parsedAt }`.

---

## `PUT /languages/:targetLanguage/voice-settings`

Sync — plain CRUD upsert into `language_voice_settings`, no service/
interface underneath (same pattern as `POST /lessons`). No `lessonId` —
voice configuration is per-language, shared by every lesson generating in
that language, not scoped to one lesson (see `docs/decisions.md`).

Body: `{ voiceId?, modelId?, voiceSettings? }` — every field optional,
including individual keys inside `voiceSettings` (e.g. `{ voiceSettings:
{ stability: 0.6 } }` only changes `stability`, leaves `style`/`speed`/etc.
untouched). Anything omitted keeps its current value. Creating a language
requires `voiceId` (400 otherwise — there is no default voice); `modelId`
and `voiceSettings` then start from `config/voice-defaults.ts`
(eleven_multilingual_v2, stability 0.5, similarity 0.75, style 0, speed 1).
Ranges enforced: stability / similarityBoost / style 0–1, speed 0.7–1.2.
Language code stored lowercase. Returns the resulting row. Edited in the
console under **Settings**.

`GET /languages/voice-settings` lists every configured language.
`GET /tts/options` returns the ElevenLabs account's voices (`voiceId`,
`name`, `category`, `labels`, `previewUrl`) and text-to-speech models
(`modelId`, `name`, `languages`) for the Settings page (502 if ElevenLabs
can't be reached). Generation (and `POST /tts/synthesize`, which now takes
`language`, default `en`) answers 400 for a language with no voice.

To actually regenerate a lesson with the new voice, call this first, then
`POST /lessons/:lessonId/localizations/:targetLanguage/generate` with
`force: true`.

`GET /tts/usage` returns the ElevenLabs character quota for the current
billing period: `{ used, limit, remaining, resetsAt, tier, fetchedAt }`
(`resetsAt` ISO or null). Cached in `ElevenLabsTtsService` for 60s, so UI
polling doesn't hit ElevenLabs more than once a minute; `fetchedAt` says how
old the snapshot is. 502 if ElevenLabs can't be reached.

---

## `PUT /languages/:targetLanguage/glossary`

Sync — plain CRUD upsert into `glossaries`, no service/interface underneath
(same pattern as `PUT /languages/:targetLanguage/voice-settings`). Body:
`{ deeplGlossaryId }` (required — unlike voice settings, there's only the
one field, no partial merge). One glossary per target language, looked up
by `target_language` inside `translateAndStoreSegment` whenever that
language is translated — not scoped to a lesson or segment. DeepL manages
the glossary's actual contents; this only stores the id mapping. Returns
the resulting row.

Deliberately a separate endpoint from `PUT /languages/:targetLanguage/
voice-settings` rather than folded into it — glossary (translation QC) and
voice settings (ElevenLabs tuning) are independent concerns even though
both are one-row-per-language, per the endpoint-separation rule (see
`docs/decisions.md`).

Usually you don't set ids by hand — `POST /glossaries/sync` (below) reads
them from DeepL.

---

## `POST /glossaries/sync`

Sync — `syncGlossariesFromProvider`
(`src/services/glossaries/syncGlossariesFromProvider.ts`). Lists the DeepL
account's glossaries and, for each target language, points `glossaries` at
the newest **ready** English→X glossary. Run after every glossary upload:
DeepL can't replace a glossary's entries, so an update is delete + re-create
= new id. `?dryRun=true` reports without writing. Returns `{ dryRun,
changed: [{language, from, to, name, entryCount}], unchanged: [...],
ignored: [older glossaries for the same language], notInProvider: [table
rows with no DeepL glossary — left as they are] }`. Never deletes rows.
`502` if DeepL fails. CLI: `npm run glossaries:sync` (`-- --dry-run`).

---

## `POST /translate`

Sync — stateless DeepL passthrough, no service layer beyond
`ITranslationService`. Body: `{ text, targetLanguage, context? }` — no
`glossaryId` field; the glossary for `targetLanguage` is looked up
automatically via `getGlossaryId` (`src/services/translation/
getGlossaryId.ts`, the same helper `translateAndStoreSegment` uses) and
applied if one's configured (`PUT /languages/:targetLanguage/glossary`).
Writes nothing to the database — no `segment_translations` row — and is
unrelated to the lesson-level generate flow, which persists translations as
part of resolving a lesson's segments. `502 UpstreamError` on DeepL failure.

---

## `GET /lessons/:lessonId/localizations/:language`

Sync, read-only — `getLessonLocalization` (`src/services/catalog/
getLessonLocalization.ts`). The lesson (`lessonName`, `description`,
`hasScript`, `parsedAt`, `parseStale`, `tags`, and `translation` — its
name/description in this language with `stale` and `review`, or null) and its segments in order, each with
`sourceText`, `translation` (`text`, `translatedAt`, `contextUsed`, or null),
the current non-superseded `clip` (`id`, `qcStatus`, `qcIssues`, …, or
null), a derived `status` (`not_translated` | `translated` | `audio_ready` |
`qc_failed`), `sourceEditedAt` (when the English was edited via
`PUT /segments/:segmentId`; null = as parsed), `translationStale`
(translation older than that edit), `audioStale` (clip spoken from different
text than the current translation, or older than the English edit) and `voiceChanged` (clip made with a voice other than
the language's current one — the next generate redoes it; false when the
language has no voice set). For `en` the source text is the translation.
`lesson.splitStatus` / `lesson.resplitLoss` as on `GET /courses/:courseId`.
404 if the lesson doesn't exist. This is what the frontend's lesson page renders.

---

## `POST /lessons/:lessonId/translations/:targetLanguage`

Sync — lesson-level "translate this lesson". The lesson must be split from
its current script — otherwise `400 { error, message, lessons: [{ lessonId,
status, reason }] }`; translation never splits. `translateLessonSegments`
(`src/services/translation/translateLessonSegments.ts`) pushes every segment
(or only `segmentIds`, body optional) through DeepL again, overwriting
existing `segment_translations` rows. Each call sends the whole English
script as DeepL `context` (`buildLessonContext`), so terminology stays
consistent while each translation still maps 1:1 to its segment.

- A whole-lesson call (no `segmentIds`) also fills the lesson's name and
  description **only if they're missing or stale** — through the same
  translate + Claude review pipeline as the scaffolding command, with the
  lesson script as DeepL context. Current titles are never re-translated
  here (that's the scaffolding command's `mode: "all"`). Response:
  `titles: { translated, flagged, error }`. A `segmentIds` call never
  touches titles.
- Text only — never touches `tts_clips`. `audioStale` lists segments whose
  active clip was spoken from different text than the new translation;
  regenerate those via the generate endpoint (`segmentId` + `force`).
- Per-segment, non-transactional: failures land in `errors[]`, the rest
  continue. Returns `{ lessonId, targetLanguage, totalSegments, translated,
  errors, audioStale }`.
- `400` if the lesson doesn't exist, has no segments, `segmentIds` aren't
  in it, or `targetLanguage` is `en`.

---

## `POST /lessons/:lessonId/localizations/:targetLanguage/generate`

Clips go to the course's Box folder (`courses.box_folder_id`) in the course
layout: `<LANG>/<lessonId>/<Language> Clips/<lessonId>_<lang>_NNN.mp3`.
Body `courseId` picks the course when the lesson is in more than one; 400 if
the lesson's course has no Box folder. (Replaces the old `boxFolderId` /
`BOX_AUDIO_FOLDER_ID` flat-folder upload.)

Sync — lesson-level scope, per the settled sync/async split (only
course-level scope is job-tracked). Thin route; all logic lives in
`generateLocalizationForLesson` (`src/services/generation/
generateLocalizationForLesson.ts`), which this just calls with the relevant
services from the container. Requires the lesson to already be parsed
(`POST /lessons/:lessonId/parse` first) — nothing to generate from
otherwise.

Body: `{ boxFolderId, segmentId?, verifyBoxFiles?, force? }`.

"Missing" includes segments whose active clip was made with a voice other
than the language's current `voice_id` (voice changed in Settings): those
clips are superseded and redone in the same pass, any language including
`en`. Response `voiceChanged` = how many of `missingSegments` that was.
Likewise segments whose English was edited (`PUT /segments/:segmentId`)
after their clip was made: superseded and redone, `textChanged` counts them;
a translation older than the edit is re-translated (DeepL) before voicing,
hand override or not.
`force` without `segmentId` regenerates every clip of the lesson in that
language — the lesson page's "Regenerate all audio" (EN tab included).

- `boxFolderId` — the Box folder generated clips upload into; snapshotted
  onto the `lesson_localizations` row the first time it's created for that
  lesson+language (English included), then reused from there on subsequent
  calls regardless of what's passed.
- `segmentId` — optional; restricts the call to one segment, for manual
  single-segment regeneration/debugging rather than the normal
  find-what's-missing sweep over the whole lesson.
- `verifyBoxFiles` — optional (default `false`); checks Box for each
  already-"active" clip and regenerates any whose file no longer exists.
  Off by default since it adds a Box API call per already-done segment.
  Ignored if `force` is set. See `docs/decisions.md`.
- `force` — optional (default `false`); regenerates every segment for this
  lesson+language regardless of current state (DB-only, no Box calls to
  decide — unlike `verifyBoxFiles`). For intentional full regeneration, not
  drift recovery. To regenerate with a changed voice: call
  `PUT /languages/:targetLanguage/voice-settings` first, then this with
  `force: true`.

Resumable "find what's missing" resume function, not a one-shot job — see
`docs/pipeline-flow.md` for the full query-loop. Returns a summary:
`{ lessonId, targetLanguage, totalSegments, missingSegments, succeeded, errors }`.
`errors` holds per-segment failures (DeepL/ElevenLabs/DB) that were caught
and skipped, not thrown — a non-empty `errors` array doesn't mean the whole
call failed, just that some segments didn't complete this pass. Re-calling
the same endpoint retries exactly those.

500 `InternalError` only for failures outside the per-segment loop (e.g. the
initial segment query itself failing) — this is broader than the
`502 UpstreamError` convention used by `/translate` and `/tts/synthesize`,
since failures here aren't necessarily upstream-API-shaped.

**Not yet implemented:** the course-level generate endpoint that fans out to
this per-lesson, and this doesn't yet get called by anything else in the
codebase — see `docs/decisions.md`.

---

## `GET /courses/:courseId/localizations/:targetLanguage/status`

Sync — read-only reporting, course-level scope. No DeepL/ElevenLabs calls
and no writes; it's purely a query over existing `lesson_segments`/
`tts_clips` state. 404 if `courseId` doesn't exist.

Underneath: for each lesson in the course (via `course_lessons`), calls
`findMissingSegments` (`src/services/generation/findMissingSegments.ts`) —
the same "segments missing an active `tts_clips` row for this language"
query `generateLocalizationForLesson` uses to find what's left to generate
(see `docs/pipeline-flow.md`, generate-stage section). Extracted into its
own function so this endpoint and the generate function stay in sync
without duplicating the query.

Returns:
```
{
  courseId,
  targetLanguage,
  lessons: [ { lessonId, complete, missingSegments } ],
  courseComplete   // true iff every lesson is complete
}
```
A lesson is `complete` when it has zero missing segments for that language
(a lesson with no `lesson_segments` at all — not yet parsed — is vacuously
complete, same as `generateLocalizationForLesson`'s own empty-segments
short-circuit). `courseComplete` is `true` for a course with no lessons, for
the same vacuous-truth reason.

---

## `POST /segments/:segmentId/translations/:targetLanguage/retranslate`

Sync — segment-level scope. Thin route; all logic lives in
`retranslateSegment` (`src/services/translation/retranslateSegment.ts`).
Re-translates via DeepL with the full lesson script as context and
overwrites the existing `segment_translations` row in place (no
status/audit history on that table, see `docs/decisions.md`), using
`translateAndStoreSegment` — the same DeepL-call-plus-upsert helper
`generateLocalizationForLesson` uses, extracted so the two don't duplicate
that logic. 500 `InternalError` if the segment doesn't exist, if
`targetLanguage` is `"en"` (nothing to retranslate — `lesson_segments.text`
*is* the English source), or if DeepL itself fails.

**Deliberately decoupled from audio generation** — translation QC is an
iterative, segment-at-a-time process, and re-running ElevenLabs on every
retry would be needlessly expensive. This endpoint never touches
`tts_clips`. Returns `{ segmentId, targetLanguage, translatedText,
hasActiveAudio }` — `hasActiveAudio` is informational only, `true` if an
active `tts_clips` row still exists for this segment+language (meaning it
now holds audio synthesized from the discarded translation). To regenerate
audio once satisfied with the new translation, call
`POST /lessons/:lessonId/localizations/:targetLanguage/generate` with
`segmentId` + `force: true`.

---

## `PUT /segments/:segmentId`

Sync — edits one segment's English in place. Logic in `editSegmentText`
(`src/services/segments/editSegmentText.ts`). Body `{ text }` (trimmed). For
small script fixes without a re-parse, which would drop every translation and
clip in the lesson.

Sets `lesson_segments.text_edited_at` — the per-segment change flag. That
segment's translations (hand overrides included) and clips in every
language created before it are stale; the rest of the lesson isn't touched.
Then, no `force` needed:
- course translation (`missing`) or the lesson generate re-translates just
  the flagged segments;
- generate (lesson or course audio job) redoes just their clips.

Also applies the same edit to `lessons.script_text` when the old text occurs
there exactly once, moving `parsed_at` along so the lesson isn't
`parseStale`; `scriptSynced: false` otherwise (segment still edited). Claude's
ambiguous-term decisions for the segment are dropped (re-checked on the next
translate); a person's stay. Nothing is deleted.

Returns `{ segmentId, lessonId, text, changed, textEditedAt, scriptSynced,
staleTranslations, staleAudio }` (the last two = languages). Same text →
`changed: false`, nothing flagged. 400 empty, 404 unknown segment.

---

## `PUT /segments/:segmentId/translations/:targetLanguage`

Sync — segment-level hand override. Thin route; logic in
`overrideSegmentTranslation` (`src/services/translation/overrideSegmentTranslation.ts`).
Body `{ translatedText }`. Stores the text as the `segment_translations` row
(no DeepL call), clears `length_warning` and sets `edited_at`. The way out
when DeepL's text is right but the length check flags it (retranslate just
returns the same text), or when DeepL is wrong and a person has the fix. Send
DeepL's existing text back to accept it as is. Returns `{ segmentId,
targetLanguage, translatedText, editedAt, hasActiveAudio }`. 400 for `"en"`
or empty text, 404 for an unknown segment.

The course translation (`missing` and `all`) leaves edited rows alone;
`retranslate` and the lesson translate replace them with DeepL's text
(clearing `edited_at`). Never touches `tts_clips` — regenerate audio with
`POST /lessons/:lessonId/localizations/:targetLanguage/generate` +
`segmentId` + `force: true`. `GET` lesson localization shows `editedAt` on
each segment's translation.

---

## `GET /clips/:clipId/audio`

Sync — streams one clip's audio bytes from Box through the API
(`clips.route.ts`, `IFileStorageService.getFileContent`), so browsers never
need Box credentials or shared links. `Content-Type` from the clip's
`audio_format` (`mp3_*` → `audio/mpeg`). 404 if the clip doesn't exist or
has no Box file; 502 if Box fails.

---

## `POST /tts/test`

Sync — thin route, calls `ttsService.synthesize` directly (same
`ITextToSpeechService` the pipeline uses). Built for manual testing against
a standalone frontend: exercising voice/model/settings combinations and
ElevenLabs' request-continuity feature without going through the
lesson/segment pipeline.

Body: `{ text, voiceId, modelId, voiceSettings, previousText?, nextText?,
seed?, previousRequestIds?, outputFormat? }` — `voiceSettings` is the full
`VoiceSettings` shape (`stability`, `similarityBoost`, `style?`,
`useSpeakerBoost?`, `speed?`). `outputFormat` defaults to `mp3_44100_192`
(see `docs/decisions.md`). `previousRequestIds` (max 3) is empty on a
caller's first request; populate it with the `requestId` returned by a
prior call to chain voice continuity across a multi-turn test session.

Response is the **raw audio bytes** (`Content-Type` from ElevenLabs,
normally `audio/mpeg`), not JSON — play or download directly from the
response body. The ElevenLabs `requestId` comes back in the `x-request-id`
response header (not the body) so it doesn't need parsing out of an audio
stream. `502 UpstreamError` (JSON) on ElevenLabs failure.

**Deliberately writes nothing** — no Box upload, no `tts_clips` row, no
lesson/segment association. Not for pipeline use; see `POST
/tts/synthesize` for the Box-backed one-off equivalent and
`POST /lessons/:lessonId/localizations/:targetLanguage/generate` for the
persisted pipeline path.
### Translation settings per language
- `GET /languages/translation-settings` — formality per configured language.
- `PUT /languages/:targetLanguage/translation-settings` `{ "formality": "more" }` — `more` formal (usted/vous/Sie), `less` informal, `prefer_*` ignored by languages without formality, `default` = DeepL decides. Sent with every DeepL request for the language. Existing translations under a different formality become stale: `npm run course:translate -- <courseId> <lang>` (missing mode) re-translates them; their audio then needs regenerating.

### Course details (create / edit)
- `POST /courses` `{ id, courseName, description?, status?, boxFolderId? }` — creates a course with details only; sections and lessons come through `POST /courses/import`. The id is the lesson-id prefix (`25Sim` → `25Sim01_01`), fixed once created (letters, digits, `-`, `_`). 201 / 400 / 409 id taken.
- `PATCH /courses/:courseId` — any of `courseName`, `description` (`""` clears), `status`, `boxFolderId` (`""` clears). 400 / 404.
- `boxFolderId` (numeric) is the course's top-level Box folder; also accepted by `POST /courses/import` (omit = unchanged) and returned by `GET /courses/:courseId`.

### Course outline → Box
- `PUT /courses/:courseId/outputs/outline/:language` — body: the raw `.xlsx` (Content-Type `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`), as built by the console's Excel export. Saved as `<course Box folder>/<LANG>/<courseId> Outline <LANG>.xlsx`; an existing file of that name gets a new version (same file id, history kept). → `{ fileId, path, unchanged }`. 400 no Box folder / not an .xlsx, 404 unknown course. Raw bodies are accepted only on this route (content-type parser scoped to its plugin).

### Course audio job
- `POST /courses/:courseId/localizations/:targetLanguage/generate` → `202 { jobId, job }`. For one language (`en` too), into the course's Box folder, per lesson: writes `<Language> Segments.txt` (unchanged files skipped), then every missing clip (`<LANG>/<lessonId>/<Language> Clips/…`). Body `{ segmentsOnly: true }` writes the Segments.txt files only — no voice needed, no clips, no audit; lessons not written are in `skipped` with why. Body `{ scriptOnly: true }` does the same with `<Language> Script.txt` (next to Segments.txt): the full lesson script, unnumbered, the segments joined into one paragraph; `stats { scriptFiles }`. Both flags → 400. Lessons not fully translated are skipped (no DeepL). Re-running continues. Progress: `succeeded`, `failed`, `skipped`, `stats { segmentFiles, clips, characters }`. 400 no Box folder / no voice, 404, 409 active job for that language or an active split job for the course. Audio jobs of one course run one after another in the order started (`pending` with phase `queued` while waiting); the console starts the ticked languages English first, then each target. Ends with the completeness audit below (phase `auditing`); the result is `progress.audit`. Audit problems (or a lesson that failed, or an audit that couldn't run) make the job `failed`; missing work alone (no script, not translated…) doesn't — the job is `completed`.
- `GET /courses/:courseId/localizations/:targetLanguage/audit` → `{ courseId, language, ok, checkedAt, lessons, lessonsOk, totals { segments, clipsInDb, clipsInBox }, problems[], missing[], warnings[] }`. Sync, read-only (Box read fresh, ~1 s per lesson). `ok` = complete (nothing missing, nothing wrong). **Missing** = not done yet, not an error, grouped `{ what, detail?, lessonIds[] }` (one entry per kind; `lessonIds` empty = course-level, `detail` = where/how): `Missing script`, `Not split`, `Missing translation` (targets), `Missing audio`, `Missing clip(s) … of N`, `Missing <Language> Segments.txt`, `Missing outline translation`, `Missing outline workbook`, `Missing quiz`. **Problems** = something there but wrong, per lesson (`{ lessonId?, problem }`): a segment with more than one active clip; a clip with no Box file id or failed QC; clips the database says are in Box but the lesson folder, Clips folder or clip file isn't there, or the Box file isn't the one the database points to. Course-level, translated languages only (no `lessonId`, prefixed with the check's name): `Outline:` items outdated (English changed since), or `<LANG>/<courseId> Outline <LANG>.xlsx` in Box still showing English (saved before the translation). Warnings: gaps in lesson numbering (`…03_01`, `…03_03`), extra files in a Clips folder, lesson folders in Box not in the course. 400 no Box folder, 404.
- `GET /courses/:courseId/characters?languages=fr,es` → `{ courseId, countedAt, english { characters, segments, segmentCharacters, unparsedLessons, unparsedCharacters, lessonsWithoutScript }, languages[] { language, translation { done, remaining } | null, audio { done, remaining, remainingEstimated }, expansionRatio } }`. Computed on demand (nothing stored), read-only. English = parsed segments + scripts of unparsed lessons. `translation` is in English characters (DeepL bills the source; null for `en`). `audio` is spoken characters (ElevenLabs): done = active clips; remaining = segments with no active clip (same rule as the audio job), using the translation when there is one, otherwise English × `expansionRatio` (this course's translated/English ratio, else all courses', else 1) — that estimated part is `remainingEstimated`. Default languages: `en` + every language with a voice or translation setting. 400 bad language code, 404.
- `GET /courses/:courseId/jobs` — the course's latest 20 jobs (split + translate + generate), newest first, so a page can resume polling.

### Box status
- `GET /storage/box/status` → `{ connected, account: { id, name, login } }` — signs in and reports the account. With the Box app's client-credentials login this is the app's service account: its `login` must be an Editor on each course folder. 502 with Box's message when sign-in fails.

---

## Quiz module (detachable) — `src/modules/quiz`

Interim; see `src/modules/quiz/README.md`. Stores nothing about quizzes.

- `GET /courses/:courseId/quiz` → `{ courseId, source, questions, byStatus, withoutQuestionText, lessonsNotInCourse }`. Reads the course's Monday board ("Quiz Questions" group) live; nothing is translated. 400 no Monday board / board unreadable, 404.
- `POST /courses/:courseId/quiz/translations/:targetLanguage` `{ review?: boolean (default true) }` → `202 { jobId, job }` (type `quiz`, queued per course). Every question is translated (question + options in one DeepL request, glossary + formality; TRUE/FALSE fixed words), optionally checked by Claude, and written to `<LANG>/Quiz Questions/<courseId> Quiz Questions <LANG>.xlsx` in the course's Box folder, replacing the previous file. Progress: `stats { questions, translated, characters, flagged }`, `notes` (flagged questions), `options { file, fileId }`. 400 `en` / no Monday board / no Box folder, 404, 409 already running.
- Course details (`POST /courses`, `PATCH /courses/:courseId`, `POST /courses/import`) accept `mondayBoardId` (numeric; `""` clears); `GET /courses/:courseId` returns it.

---

## Monday outline module (detachable) — `src/modules/monday-outline`

- `POST /courses/:courseId/import/monday` (`?dryRun=true` previews) → the `POST /courses/import` result plus `monday { board, sections, lessons, idChanges[], idsNotMatchingCourse[], skippedGroups[], skippedItems[] }`. Reads the course's Monday board: groups `Section N - Title` → sections, their items → lessons (item name = lesson id; Lesson Name, Lesson Description, Lesson Level Tags). Lesson-id casing: existing lesson (case-insensitive) keeps its id → else course-id prefix recased → else as is. Course name/description/status unchanged. 400 no Monday board / unreadable / no section groups / invalid structure, 404.

---

## Ambiguous terms — `src/routes/terms.route.ts`

Common English words kept out of the DeepL glossaries because their translation depends on the sentence (Tab: dialog tab or sheet-metal tab). Claude decides the sense per segment before translation; DeepL gets a custom instruction for it. See `docs/decisions.md` ("Ambiguous terms").

- `GET /terms` → `[{ id, term, note, active, senses: [{ id, meaning, translations: { fr, es… } }], segmentCount, updatedAt }]`.
- `POST /terms` `{ term, note?, active?, senses: [{ meaning, translations? }] }` (at least two senses) → `201` the term. 409 exists (case-insensitive).
- `PUT /terms/:termId` same body; senses with `id` are updated, without one added, missing ones deleted with their decisions. Rewording the term or a sense, or adding a sense, clears Claude's decisions for it (a person's stay). Translation-only edits keep decisions; translations made with the old instruction become stale (translations made without instructions are never redone automatically).
- `DELETE /terms/:termId` → 204, with senses and decisions.
- `GET /lessons/:lessonId/terms` → `[{ segmentId, segmentNumber, termId, term, outcome: sense|other|unclear|unchecked, senseId, meaning, decidedBy: claude|person|null, note, decidedAt }]` — every active term found in the lesson's segments.
- `POST /lessons/:lessonId/terms/check` `{ recheck? }` → `{ lessonId, segmentsWithTerms, asked, outcomes { sense, other, unclear }, error }`. Sync. Translation runs the same check; `recheck` asks again for Claude's decisions too.
- `PUT /segments/:segmentId/terms/:termId` `{ outcome, senseId?, note? }` → 204. A person's decision; never overwritten by a re-check.
- `POST /lessons/:lessonId/translations/:lang` and the course translation job run the check first; the lesson result adds `terms` (the check result). Segment retranslate runs it too.
