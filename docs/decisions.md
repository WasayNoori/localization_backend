# Decisions

Purpose: Append-only log of settled architectural decisions and why we made
them. Answers "why is it built this way" so we don't re-litigate settled
questions later.

Format per entry:
## <short decision title>
<1-3 sentences: what was decided and why>

Do not delete old entries even if later superseded — instead add a new entry
noting the change and link back to the old one.

## `lessons.box_file_id` is nullable
A lesson can exist before its English source script is uploaded to Box, so
`box_file_id` must allow null rather than requiring it at row creation.

## Lesson-to-course is many-to-many
A lesson is an independent block and can belong to more than one course.
Modeled via a `course_lessons` join table (composite PK on
`course_id`/`lesson_id`) instead of a `course_id` column on `lessons`. See
`docs/rationale/schema-guide.md`.

## `courses`/`lessons` FK delete behavior left at status quo
No `onDelete` behavior is set on `course_lessons` → `courses`/`lessons`
FKs, so Postgres defaults to `RESTRICT` (blocking deletion of a course/lesson
still referenced). Not actively decided — kept as-is for now rather than
choosing `cascade`, since cascading could silently delete lessons (and, once
`lesson_segments`/`lesson_localizations` gain real FKs, potentially a lot of
paid DeepL/ElevenLabs work). Revisit before this matters in practice.

## Re-parse always rewrites; manual segment edits are also allowed
Re-parsing a lesson's script always rewrites `lesson_segments`, cascading to
delete existing `segment_translations`/`tts_clips` for that lesson across
every language — a deliberate, destructive, expensive-to-redo operation.
Separately, editing a `lesson_segments.text` row directly (without a full
re-parse) is also allowed.

## `courses`/`lessons` id is never rekeyed; LCMS id is a separate mapped column
Superseded the earlier assumption that `courses.id`/`lessons.id` would be
directly replaced by LCMS-issued ids once LCMS ships. Instead, `id` is our
own stable internal id, assigned manually today and never rekeyed. Added
nullable, unique `lcms_course_id`/`lcms_lesson_id` columns that get
populated with the actual LCMS id once it exists, mapped internally. This
removes any dependency on today's manual id scheme matching LCMS's future
id format — no downstream reference (`course_lessons`, `lesson_segments`,
`lesson_localizations`) ever needs to change.

## Lesson-level stays synchronous; only course-level is job-tracked
Course-level parse/generate fan out across every lesson in a course, which
has real duration and real DeepL/ElevenLabs rate-limit exposure that a
single lesson-level call doesn't — so course-level endpoints return `202`
with a `processing_jobs` row and run async, in-process (no external
queue/broker), with concurrency-limited fan-out over the existing
lesson-level logic. Lesson-level `POST /lessons/:lessonId/parse` and
lesson-level generate remain fully synchronous and never create a
`processing_jobs` row — there's no batch, so there's nothing to track.

**Blocked as of this entry:** the lesson-level parse/generate service
functions this fan-out is supposed to call do not exist yet in code (see
`docs/pipeline-flow.md` — only `lesson_segments`, `segment_translations`,
`lesson_localizations`, `tts_clips`, and their service layer are still
undocumented-as-built prose, not implemented). The `processing_jobs` table
and `GET /jobs/:jobId` can and did ship ahead of this; the actual async
job-runner that fans out to per-lesson processing is deferred until that
per-lesson processing exists to fan out to.

## Frontend selection scope: course/lesson/segment(s); only course is multi-lesson
The frontend lets a user select a course, a lesson, or specific segment(s)
and request translate or generate. Segment(s) selection is always a subset
of exactly one lesson, so it follows the same synchronous path as
single-lesson selection — **only course-level selection can ever span
multiple lessons**, so it's the only scope that needs async job tracking.
Confirms `processing_jobs.scope = 'course'` doesn't need a third value for
segment-level: segment-level is sync, same as lesson-level, not a distinct
batch scope.

## `lesson_segments`/`lesson_localizations` drop `course_id` entirely
Resolves the open question below about denormalized `course_id` on these
tables. Once a lesson can belong to multiple courses (see "Lesson-to-course
is many-to-many" above), a lesson-scoped row has no single correct course to
denormalize — there's no value that isn't potentially wrong the moment a
lesson has a second course. `course_id` is dropped from both tables;
course-scoped filtering joins through `course_lessons` on `lesson_id`
instead. Schema shipped in the migration that added `lesson_segments`,
`segment_translations`, `lesson_localizations`, `tts_clips`,
`voice_setting_templates`, and `glossaries` — see
`docs/rationale/schema-guide.md`.

## Generate-stage per-lesson function ships, resolving half of the earlier block
`generateLocalizationForLesson`
(`src/services/generation/generateLocalizationForLesson.ts`) implements the
generate-stage "find what's missing" resume logic described in
`docs/pipeline-flow.md`. This is the piece the "Lesson-level stays
synchronous" decision above was blocked on for the generate side. Still not
built: the parse-stage per-lesson function (Box → spaCy → `lesson_segments`),
the lesson-level HTTP route that calls this generate function, and the
course-level fan-out that calls it per-lesson — all deliberately deferred to
follow-up tasks, not blocked on anything new.

## Minimal `IAudioQcService` implementation: floor check only, not tiered
`BasicAudioQcService` checks only that the returned audio buffer is
non-empty and above a minimal byte-size threshold — a real, if narrow,
check, not a mock. `IAudioQcService.check()` returns `{passed, issues}`,
mapped directly to `tts_clips.qc_status` as `pass`/`fail` only —
`warn`/`manual_review` aren't produced by this implementation. Full tiered
QC (duration validation, silence detection, a richer report shape) is
separate, later work; chose not to speculatively design that shape now.

## Box auth: Developer Token for now, not client-credentials
`BoxFileStorageService` uses `BoxDeveloperTokenAuth` (a short-lived, ~1hr
token from the Box dev console), not the previously-wired `BoxCcgAuth`
(client-credentials). The dev token is what's actually available and
validated for testing right now; client-credentials was never exercised
against a real Box app. The token lives in `DummySecretsProvider` under
`box-dev-token`, not `process.env`, per this project's secrets rule. Revisit
before deploying anywhere that needs auth to outlive an hour — swap back to
`BoxCcgAuth` (or Key Vault-backed client-credentials) once that's set up and
validated.

## Fixed TTS seed (42) + previous/next-segment stitching context
`generateLocalizationForLesson` uses a constant seed (`42`) for every clip
instead of a random one per call — reproducibility is still best-effort
only (ElevenLabs doesn't guarantee seed reuse), but a shared constant is
more useful for that than a different random value each run. Also passes
`previousText`/`nextText` (the adjacent segment's text in the same
language) to ElevenLabs for prosody continuity across segment boundaries.
Neighbor text for a translated language is only included if that neighbor
already has a `segment_translations` row — resolving it never triggers an
extra DeepL call solely for stitching context; it's just omitted if not
yet translated.

## Box-existence reconciliation is opt-in, not automatic
`generateLocalizationForLesson` can verify that an already-"active" clip's
Box file still exists (`IFileStorageService.fileExists`) and, if it's gone,
supersede that row so it flows back into the normal missing-segment
regeneration path — no separate repair code path. This is gated behind an
explicit `verifyBoxFiles` option (default off), not run on every call:
checking Box for every already-done segment adds a Box API round-trip per
segment even when nothing's wrong, which defeats the point of the
missing-query being a cheap, DB-only check. Turn it on when Box/DB drift is
actually suspected (e.g. a file was deleted out of band). A genuine 404
(`BoxApiError`, has `responseInfo.statusCode`) is what counts as "gone" —
any other error (expired token, network blip, permissions — plain
`BoxSdkError`, no `responseInfo`) rethrows rather than being mistaken for a
missing file, since that would wrongly trigger regeneration.

## Box 404 detection: message-parsing, not `responseInfo.statusCode`
Refines the entry above. `box-typescript-sdk-gen`'s `BoxApiError.responseInfo`
is `undefined` at runtime in the installed version, despite the type
declarations promising `responseInfo.statusCode` — verified against both a
real 404 (never-existed file id) and a trashed-file 404 ("Item is trashed"),
both showing the same undefined `responseInfo`. The only reliable signal is
the leading HTTP status in `err.message` (e.g. `404 "Not Found"; Request
ID: "..."`), gated on `err.constructor.name === "BoxApiError"` so a
`BoxSdkError` (auth/network failures — no numeric prefix, e.g. an expired
dev token) never gets mistaken for a 404. A trashed (soft-deleted, not yet
purged) Box file also returns 404 here, which is exactly the behavior
wanted — trashed counts as gone.

## Voice settings are per-language, not per-lesson or per-lesson-shared
Superseded the earlier "voice settings live on `lesson_localizations`"
design (which itself had briefly considered a per-lesson-shared-across-
languages table). Neither matched how voices are actually managed: a voice
is picked for a *language* and reused across every lesson in that language
until it's retired/expired, then swapped for another — a language-wide
event, not a per-lesson one. New `language_voice_settings` table (PK
`target_language`, same shape as `glossaries`) holds `voice_id`/`model_id`/
`voice_settings`, shared by every lesson. `lesson_localizations` drops
`voice_id`/`model_id`/`default_voice_settings` and keeps only what's
genuinely per-lesson: `tts_seed`, `box_folder_id`, `status`. Also created
for English now (a real generation effort to track — seed/folder/status —
even without a translation effort). A future DeepL pronunciation dictionary
ID per language belongs on `language_voice_settings` too, once built.

## `force` and `voiceOverride` options on the generate function
`generateLocalizationForLesson` gained two composable options: `force`
supersedes every active clip for a lesson+language up front (DB-only, no
Box calls) so the whole lesson regenerates through the normal
missing-segment loop — for intentional full regeneration, distinct from
`verifyBoxFiles`'s drift-detection use case. `voiceOverride` updates the
`language_voice_settings` row for that language (affecting every lesson in
it going forward, not just this call) and optionally this lesson's
`tts_seed`. Pair both together to change a language's voice and immediately
regenerate one lesson with it.

## Voice settings get their own endpoint, not a generate-call option
Supersedes `voiceOverride` on `generateLocalizationForLesson`/the generate
endpoint (previous entry). Setting a language's voice has nothing to do
with any specific lesson, so routing it through
`POST /lessons/:lessonId/localizations/:targetLanguage/generate` was the
wrong shape — it required a `lessonId` for a language-wide change. Moved to
`PUT /languages/:targetLanguage/voice-settings`, plain CRUD upsert (same
pattern as `POST /lessons`), no lesson involved. Every field is optional and
merges rather than replaces — including individual keys inside
`voiceSettings` — so setting just `{ stability }` doesn't clobber
`style`/`speed`/etc.; omitted fields keep their current value, or fall back
to `IVoiceSettingsProvider` defaults if the language has no row yet. The
generate function/route dropped `voiceOverride` and the seed-override path
that came with it entirely — `force` is still how you make an existing
lesson pick up whatever's currently configured.

## Missing-segments query extracted into `findMissingSegments`
`generateLocalizationForLesson`'s "segments missing an active `tts_clips`
row for this lesson+language" query moved into its own function
(`src/services/generation/findMissingSegments.ts`), so `GET
/courses/:courseId/localizations/:targetLanguage/status` (a new, read-only,
no-DeepL/no-ElevenLabs reporting endpoint) can reuse the exact same
"what's missing" logic instead of reimplementing it. `force`/`verifyBoxFiles`
(which mutate `tts_clips` rows) stay inside `generateLocalizationForLesson`
only — the shared function itself is a plain, side-effect-free query.

## Retranslation is a standalone segment-level action, decoupled from audio
`POST /segments/:segmentId/translations/:targetLanguage/retranslate`
(`retranslateSegment`, `src/services/translation/retranslateSegment.ts`)
hard-deletes the segment's `segment_translations` row and calls DeepL again,
but never touches `tts_clips`. Translation QC is expected to be iterative
and segment-at-a-time (infrequent, but real) — coupling it to audio
regeneration (as the generate endpoint's `force` does for `tts_clips`) would
mean paying for an ElevenLabs call on every QC retry, which is needlessly
expensive. Regenerating audio from the corrected translation is a separate,
explicit follow-up call to the existing generate endpoint (`segmentId` +
`force: true`). The DeepL-call-plus-insert logic itself was extracted into
`translateAndStoreSegment` (`src/services/translation/
translateAndStoreSegment.ts`) so `generateLocalizationForLesson` and
`retranslateSegment` share it rather than duplicating it — mirrors the
earlier `findMissingSegments` extraction.

## Glossary upsert gets its own endpoint, not folded into voice settings
`PUT /languages/:targetLanguage/glossary` (`language-glossary.route.ts`) is
a separate endpoint from `PUT /languages/:targetLanguage/voice-settings`,
even though both are one-row-per-language upserts and could have been
merged into a single "language settings" call. Glossary (DeepL/translation
QC) and voice settings (ElevenLabs tuning) are independent concerns/actors —
same reasoning that already justified splitting voice settings out of the
lesson-level generate endpoint (see "Voice settings get their own endpoint"
above) applies here too. Previously, `glossaries` rows had no upsert path in
code at all — populated out-of-band directly in the DB.

## `POST /translate` resolves its own glossary; `glossaryId` dropped from the body
Previously `/translate` accepted an optional caller-supplied `glossaryId`,
passed straight through to DeepL. Dropped in favor of always looking up
`glossaries` by `targetLanguage` internally (via the new `getGlossaryId`
helper, `src/services/translation/getGlossaryId.ts`) — a target language has
exactly one glossary (see `PUT /languages/:targetLanguage/glossary`), so
requiring the caller to already know and pass its id was redundant and
error-prone. `getGlossaryId` was extracted out of
`translateAndStoreSegment`'s inline query so both it and `/translate` share
the same lookup rather than duplicating it.

## Lesson audio bitrate raised to 192kbps; `outputFormat` request field fixed
`AUDIO_FORMAT` in `generateLocalizationForLesson.ts` moved from
`mp3_44100_128` to `mp3_44100_192` (account confirmed on ElevenLabs `pro`
tier, which supports 192kbps). While making the change, found
`ElevenLabsTtsService.synthesize` accepted `request.outputFormat` on the
interface but never appended it to the request URL — ElevenLabs was always
returning its default bitrate regardless of what callers passed. Fixed by
appending `?output_format=...` to the URL when the field is set.

## `POST /tts/test` — raw-audio test endpoint, no persistence
Added a second TTS ad-hoc route alongside `/tts/synthesize` specifically for
exercising a standalone test frontend (voice/model/settings/continuity
experiments). Kept as its own endpoint rather than a mode flag on
`/tts/synthesize` since the actor and intent differ (manual testing vs.
Box-backed one-off generation) and the response shape differs (raw audio
bytes vs. a Box file record). Deliberately writes nothing — no Box upload,
no `tts_clips` row — since it's throwaway by design. `voiceId`/`modelId` are
explicit body fields (not pulled from `IVoiceSettingsProvider`) so the
frontend can freely test combinations without touching stored defaults.
`previousRequestIds` reuses the existing `SynthesizeSpeechRequest` field:
empty on a caller's first request, then populated with the `requestId`
returned by the prior call (returned via `x-request-id` response header,
since the body is raw audio) to chain ElevenLabs voice continuity across a
test session.

## Script text lives in the DB; Box file ID kept as a future pointer
The Box folder structure isn't settled yet, so the full English script is
stored on `lessons.script_text` and is what `parseLessonSegments` reads.
`box_file_id` stays as a nullable column to point at the script's Box file
once the structure is decided; parse only falls back to Box when
`script_text` is null. `script_updated_at` is bumped only when the text
actually changes, so `script_updated_at > parsed_at` flags segments cut from
an older script — this covers whole-script edits; per-segment manual edits
(open question below) are still unflagged.

## Sections modeled as `course_sections`; placement on `course_lessons`
Courses have ordered sections, each with ordered lessons. Sections belong to
one course (`course_sections`, unique on `course_id, section_index`).
Because a lesson can belong to several courses, *where* it sits (section +
position) is a fact about the membership, so `section_id`/`position` live on
`course_lessons`, not `lessons`. This also resolves the earlier "no ordering
column on `course_lessons`" gap.

## Course structure is imported in one call
`POST /courses/import` takes the full course → sections → lessons (+
scripts) tree and upserts it in one transaction, rather than separate CRUD
calls per entity — same actor, one action (endpoint separation rule). The
payload is authoritative for membership and sections; lessons are never
deleted by an import. Import never parses: re-parse is destructive, so it
stays an explicit call, guided by the `needsReparse` list in the response.
When the BI app / LCMS becomes the source, a catalog client can build this
same payload.

## Lesson translation re-translates every segment, with full-lesson DeepL context
"Request translation" on a lesson means push all of its segments (or a
selected subset) through DeepL again and overwrite the stored translations —
`POST /lessons/:lessonId/translations/:targetLanguage`. Unlike generate, it
never reuses existing rows, and it never touches audio (same decoupling as
retranslation). Every DeepL call, from this endpoint, retranslate and the
generate loop, now sends the whole lesson script as `context` (unbilled,
untranslated), so terms and tone stay consistent across segments while each
translation stays aligned to its segment for TTS. Scripts over 50,000
characters fall back to a ±4-segment window to stay under DeepL's 128 KiB
request cap. `context_used` stores a short descriptor plus hash, not the
full text. `source_lang` is now always sent (default `EN`) instead of
letting DeepL guess from short segments.

## `segment_translations` is overwritten in place, not deleted and re-inserted
`translateAndStoreSegment` upserts on `(segment_id, target_language)`, so
retranslation no longer hard-deletes first. Stale audio is detected by
comparing the active clip's `sentence_text` to the current
`translated_text` — no new column needed.

## Read endpoints for the frontend console; course status stored locally
The frontend's course list, course page and lesson page need data no
endpoint served: a course list with Released/Draft status, per-language
coverage, a lesson's segments with translation + clip state, and clip
audio. Added `GET /courses`, coverage on `GET /courses/:courseId`,
`GET /lessons/:lessonId/localizations/:language` and
`GET /clips/:clipId/audio`. Status is derived in the backend (one
definition of "audio ready" / "QC failed"), not in the UI. `courses.status`
is a nullable local column set by import — the BI app owns the real value;
a catalog sync replaces the manual path later without a schema change.
Clip audio is proxied through the API rather than via Box shared links so
the browser never touches Box.

## Generate's `boxFolderId` falls back to `BOX_AUDIO_FOLDER_ID`
Callers (the frontend) shouldn't know Box folder ids, and the Box structure
isn't decided yet (audio goes to one interim folder, moved later by file
id). The generate route now uses `BOX_AUDIO_FOLDER_ID` from env when the
body omits `boxFolderId`. It's a folder id, not a secret, so env config is
fine under the secrets rule.

## `force` with `segmentId` regenerates only that segment
Bug fix: `generateLocalizationForLesson` used to supersede every active clip
in the lesson when `force` was set, then regenerate only `segmentId` —
silently discarding the rest of the lesson's audio. `force` and
`verifyBoxFiles` now act only on the clips in scope (the one segment when
`segmentId` is given, else the whole lesson). Found while wiring the
frontend's per-segment "Regenerate audio".

## Optional POST bodies default to `{}` before validation
Bug fix: lesson translations and generate both document their body as
optional, but Fastify validated a missing body against `type: "object"`
and returned 400 before the handler's `request.body ?? {}` ran — so a
frontend POST with no body failed. Fixed with a `preValidation` hook
(`defaultEmptyBody`, `src/routes/default-empty-body.ts`; also on the course
title-translation POST) rather than dropping
`type: "object"` from the schemas, which keeps Swagger accurate and Ajv
strict mode quiet.

## `course_sections` unique index renamed to match the schema
The Azure DB was first migrated from a parallel implementation of the
course-structure change whose index was named
`course_sections_course_section_idx`; `src/db/schema.ts` names it
`course_sections_course_index_idx`. Migration
`0004_rename_course_sections_index` renames it (`IF EXISTS`, so a no-op on
databases built from this branch's 0002) so the DB matches the schema and
future drizzle-kit diffs don't trip over it. Same constraint either way —
naming only.

## Import preview via dry-run; scripts get their own endpoint
Import is a two-step user flow (preview, then confirm), so
`POST /courses/import` and `PUT /courses/:courseId/scripts` take
`?dryRun=true`: the real transaction runs and is rolled back, so the
preview is exactly what a real import would do — no second "diff" code
path to drift. Scripts are often supplied after the structure, and the
import payload is authoritative for membership (a partial course JSON
would remove lessons from the course), so scripts-only uploads are a
separate endpoint that never touches structure.

## Interim exception: the UI parses a course's lessons one at a time
Settled rule: course-scope work runs as a `processing_jobs` job. Exception
until the course-level job runner exists: after an import, the frontend
parses the lessons that have a script but no segments by calling
`POST /lessons/:lessonId/parse` sequentially, showing progress and
per-lesson failures. Acceptable because parse is fast (spaCy + one
transaction) and only ever applied to never-parsed lessons (no data loss).
Re-parsing already-parsed lessons stays an explicit, per-lesson,
confirmed action. Replace with `POST /courses/:courseId/parse` (job) once
the runner is built.

## Catalog text (course/section/lesson titles, descriptions) is translated too
Course name, section titles, lesson names and descriptions are shown to
learners, so they're translated per language into typed tables
(`course_translations`, `section_translations`, `lesson_translations`),
each with an English snapshot for staleness. Course-wide titles are
translated by one sync endpoint (`POST /courses/:courseId/titles/
translations/:lang`) — a few batched DeepL requests rather than a
per-lesson fan-out, so it doesn't need a job. A whole-lesson translate also
refreshes that lesson's name/description. `ITranslationService` gained
`translateMany` (DeepL's multi-text request) for this. Lesson tags are
stored (`lessons.tags`) but not translated.

## One DeepL path for all translation
Every translation — segments, scaffolding, ad-hoc `/translate` — goes
through `translateTexts` (`src/services/translation/translateTexts.ts`),
which resolves the language's glossary and sets an English source.
Callers choose only texts and context; nothing calls
`ITranslationService` or looks up a glossary directly, so no path can
skip the glossary.

## Scaffolding has its own command, and Claude only flags clear errors
Course name, section titles and lesson names/descriptions ("scaffolding")
are translated by one command, `POST /courses/:courseId/scaffolding/
translations/:lang` (`mode: missing | all`), replacing the earlier titles
endpoint. After DeepL, Claude reviews the translations with the course
outline as context. DeepL is the core translator, so the review is biased
toward it: Claude flags only clearly wrong translations (meaning lost,
nonsense in a CAD context, wrong language, garbled), never style, and
never proposes alternatives — DeepL's text is always stored; a flag is
advice for a human. Claude gets no glossary: DeepL already applied it, and
the reviewer's job is catching rare mistranslations from its own
knowledge of the language. A reviewer failure never loses translations
(rows are saved with `review_status` null). Workflow: glossary → translate
scaffolding → review flags → scripts.

## Lesson translation no longer re-translates current titles
Supersedes part of "Catalog text … is translated too": a whole-lesson
translate now fills the lesson's name/description only when missing or
stale (same translate + review pipeline), so titles reviewed after the
scaffolding step aren't silently redone by later script work.
Re-translating current titles is the scaffolding command's `mode: all`.

## Key Vault names mapped in one file; glossary ids synced into the DB
The vault ("AIFastAPI") is shared with other apps and uses its own secret
names (`SP-DEEPL-API-KEY`, `Claude-API-Key`, `ElevenLabsAPIKey`). Code keeps
asking `ISecretsProvider` for logical names; `config/key-vault-names.ts` is
the only place that maps them, and `AzureKeyVaultSecretsProvider` applies
it (unmapped names are looked up as-is). Chosen over renaming vault secrets,
which other apps may read.
Glossary ids also live in the vault (`DeeplGlossary-<Language>`), but the
`glossaries` table stays the runtime source: ids aren't secrets, every
translation snapshots the id it used, and `PUT /languages/:lang/glossary`
keeps working. `npm run glossaries:sync` copies vault → table (es, fr, it;
`DeeplGlossary2` is unused and ignored). Chosen over reading the vault on
every translation (two sources of truth, vault access on the hot path).

## Local real secrets in a git-ignored file
`DummySecretsProvider` also reads `.secrets.local.json` (git-ignored; template
`.secrets.local.example.json`), keyed by logical name; its values win over
the built-in dummy map. Lets local runs use real keys (e.g. the Claude key)
without Key Vault access (a service principal needs tenant-admin rights) and
without committing them. Next step: move the real values still hard-coded
in `dummySecretsProvider.ts` into this file and rotate them.

## Claude reviewer: tool_choice "auto", not forced
First live run: `claude-sonnet-5-5` rejects a forced `tool_choice`
("tool"/"any"). The reviewer now sends `auto`, tells the model to call
`record_verdicts`, and treats a reply without that call as a review failure
(rows saved unreviewed, same as the reviewer being down) — never as
"nothing flagged".

## Hand corrections to scaffolding are kept by "Re-translate all"
Flagged items are fixed by a person in the UI (`PUT
/courses/:courseId/scaffolding/translations/:lang`), not by re-running
DeepL with different settings. A correction is stored as typed, marked
`edited_at`, and its Claude flag cleared. `mode: "all"` skips current
corrections, otherwise every re-run would silently undo human fixes (DeepL's
wording also varies between runs). A correction goes stale — and is
replaced — only when the English changes. One `PUT` for the course's whole
scaffolding (course name, sections, lessons) rather than three per-entity
endpoints: same actor, same screen, and it allows an all-or-nothing batch.
Glossary fixes still belong in the Glossary project; a correction fixes the
course now.

## Glossary ids come from DeepL itself
Supersedes the glossary half of "Key Vault names mapped in one file; glossary
ids synced into the DB". DeepL can't replace a glossary's entries (CSV upload
creates a new glossary), so every glossary update is delete + re-create = a
new id; keeping a copy of that id in Key Vault just adds a second place to
update by hand. `glossaries:sync` / `POST /glossaries/sync` now list the
account's glossaries via the DeepL key and pick the newest ready English→X
glossary per language. The `glossaries` table stays the runtime source (and
each translation still snapshots the id it used). The vault's
`DeeplGlossary-*` secrets are no longer read.

## Course description is scaffolding
`courses.description` is learner-facing, so it's translated with the rest of
the scaffolding (same DeepL path + Claude review, same staleness and
hand-correction rules) and stored on the course's existing
`course_translations` row — one row per course + language, like lessons'
name + description — rather than a separate table. Set through the import
(`description`, optional; omitted = unchanged). A course translated before
the description existed shows as stale until "Translate missing" runs.

## Course translation job; local output folder in place of Box (interim)
Course translation is the first real processing job: one job per course +
language, run in-process, lessons sequentially (each lesson already sends
one DeepL request per segment, so concurrency would only add rate-limit
risk), progress written after every lesson. Mode `missing` makes it
resumable — no separate resume logic. Restart = job marked failed with a
reason; re-run continues. Outputs go through `ILessonOutputStore`; the
interim implementation writes the agreed Box layout to a local folder
(`LOCAL_OUTPUT_ROOT`), so swapping in Box later changes only the store,
not the layout or callers. Scripts are loaded from a folder of
`<lessonId>.txt` files by a CLI (`scripts:load`), not an endpoint — files on
the user's PC aren't reachable from a deployed server anyway.

## Scripts are proofread before they're saved; only mechanical fixes are automatic
Source typos (run-together sentences, missing words) carry into segments,
every translation and the audio, and fixing them after parsing means
re-parsing and re-translating. So `scripts:load --proofread` has Claude
(`IScriptProofreader`) propose minimal fixes first. Whether a fix is applied
is decided in code (`applyScriptCorrections`), not by the model's
confidence: punctuation/spacing, ≤2-letter misspellings, inflections,
merged words, up to two short inserted words, removing doubled words/phrases
— and never a changed number. Everything else is listed for a person in
`_proofread-report.md`. The source files are never edited. The DB keeps the
loaded text in `lessons.script_source_text` so reloading an unchanged file
reuses the stored fixes instead of proofreading again (a model re-run could
produce slightly different fixes and force a re-parse).

## No default voice; per-language voice settings edited in the UI
Supersedes the "fall back to IVoiceSettingsProvider defaults" part of the
voice-settings entries above. A hard-coded fallback voice meant a language
nobody configured was silently voiced by an arbitrary voice — and that row
was then persisted as if chosen. Now `IVoiceSettingsProvider` reads
`language_voice_settings` (`DbVoiceSettingsProvider`) and throws
`VoiceNotConfiguredError` for a missing language; generation answers 400.
Only the non-voice parts (model, stability, similarity…) have starting
defaults (`config/voice-defaults.ts`). The console's Settings page edits one
row per language and previews it via `POST /tts/test`; voice and model
choices come from the account (`GET /tts/options`). `voice_setting_templates`
stays unused (candidate for removal).

## Audio POC: clips saved locally until the Box app is registered (interim)
Box app registration takes time, so audio generation doesn't wait for it.
The generator saves clips through `IClipStore`: `BoxClipStore` (the lesson
generate endpoint, unchanged) or `LocalFolderClipStore`, which writes into
the course folder layout (`<Language> Clips/<lessonId>_<lang>_NNN.mp3`,
numbered like `<Language> Segments.txt`). `tts_clips.local_path` records the
file and `box_file_id` stays null; once Box is set up, the files are
uploaded and `box_file_id` is backfilled from `local_path`. Course-level
audio is a CLI for now (`npm run audio:generate`), not a job endpoint. It
skips lessons that aren't fully translated, so generating audio never calls
DeepL. Each clip also records the `previous_text`/`next_text` it was sent.
Caveat: regenerating a segment overwrites its file, so a superseded row's
`local_path` points at the new audio.

## Formality per language, not a glossary entry
DeepL picks formal/informal "you" per sentence unless told, so Spanish mixed
tú and usted within lessons. A glossary can't fix it (the register lives in
verb endings and possessives, and imperatives have no "you" to map), so the
language's `formality` (language_translation_settings) goes with every DeepL
request through `translateTexts`. Spanish = `more` (usted — matches the Spain
Spanish SOLIDWORKS help; DeepL's `ES` target is already European Spanish).
Each segment_translations row snapshots the formality it was made with; a
row made under a different setting counts as untranslated in the course
translation's "missing" mode, so changing a language's formality is a
resumable re-translation. Scaffolding (titles/descriptions) isn't re-run
automatically.

## Audio to Box: the course folder, same layout as the local folder
Supersedes "Generate's boxFolderId falls back to BOX_AUDIO_FOLDER_ID" and
the flat `<requestId>.mp3` upload. Each course has a top-level Box folder
(`courses.box_folder_id`, set on the course page or in the import JSON).
Clips and Segments.txt go under it exactly as in the local folder:
`<LANG>/<lessonId>/<Language> Segments.txt` and
`<LANG>/<lessonId>/<Language> Clips/<lessonId>_<lang>_NNN.mp3` — one
layout definition (`outputLayout.ts`) serves both. Folders are found or
created (children listed once and cached). A file whose name already exists
is uploaded as a new version (same Box file id, history kept); identical
content (SHA-1) isn't re-uploaded. Box sign-in is the Box app's
client-credentials login (box-client-id/-secret/-enterprise-id), acting as
the app's service account, which must be an Editor on each course folder;
a developer token remains as a testing fallback. Course-level audio is a
processing job (`POST /courses/:id/localizations/:lang/generate`), started
and watched from the course page.

## Language folders are the two-letter code
Output layout (local and Box): `<course>/<LANG>/<lessonId>/<Language> Segments.txt`
and `<LANG>/<lessonId>/<Language> Clips/…` — e.g. `FR/25Sim01_01/French Clips/`.
The language folder is the upper-case code to match the team's Box
convention; file and Clips-folder names keep the full language name.
Defined once in `outputLayout.languageFolder`. Clips generated locally before
this (POC) keep their recorded `local_path` with the old "French/" folder.

## One "Translate" per language: typo check → parse → names → scripts
The course page's Translate (POST /courses/:id/translations/:lang) is the whole
text side for a language. It first gets the scripts ready — optional Claude
typo check of scripts not checked yet (mechanical fixes applied, the rest
listed in progress.review), then parsing of lessons not parsed — then the
scaffolding (missing/stale), then the scripts. Getting scripts ready is shared
by every language and idempotent; a script is never changed for a lesson that
already has translations or audio in any language (its fixes are noted
instead), because a changed script means re-cutting segments, which deletes
them. Translation jobs of one course run one after another (in-process queue,
"pending" while waiting) so two languages never re-cut the same lesson. Audio
stays its own job, run per language in parallel.

## Open questions (not yet settled)
- Do failed/superseded `tts_clips` attempts get deleted after a retention
  window, or kept indefinitely for audit?
- Manual `lesson_segments.text` edits have no mechanism to flag dependent
  `segment_translations`/`tts_clips` as stale — a direct edit silently
  leaves old translations/audio pointing at now-incorrect English text.
  Needs a design (e.g. an `edited_at` timestamp, or invalidating dependent
  rows on edit) before this capability ships.
- The generate-stage resume function's missing-segments query only treats
  `superseded` as "not active" (matching the `tts_clips` partial unique
  index) — a segment whose only clip is `qc_status = 'fail'` is *not*
  re-picked-up automatically. Retrying an explicit failure is presumed to be
  a separate, manual action (mark the failed row `superseded`, then
  re-invoke) rather than something this function does on its own. Not yet
  validated against how the frontend actually wants failure retries to work.
## Structure JSON carries no scripts; scripts are uploaded as files
`POST /courses/import` is structure and metadata only (course details,
sections, lesson names and descriptions); `scriptText` is no longer accepted.
Scripts arrive through `PUT /courses/:courseId/scripts`, which the console
fills from `.txt` files named by lesson id. Keeps the JSON small and
hand-editable, and matches how scripts are written (one document per lesson).
Supersedes the "(+ scripts)" part of "Course structure is imported in one call".
A plain upload that changes a script clears `script_source_text`, so the next
Translate typo-checks it again; re-uploading the pre-fix original of a script
the typo check corrected is treated as unchanged, so the fixes aren't lost.

## Course audio: one language at a time, English first
Audio jobs of one course queue behind each other (in-process, like translation
jobs) instead of running side by side. Each language does the whole course
before the next starts; the console's "All languages" (English + every target
with a voice configured) starts English first. Keeps ElevenLabs within its
concurrency limit and gives a usable language early instead of four partial
ones. A queue-fed worker (see the scaling notes) would replace the in-process
queue without changing this rule.

## Course audio ends with a completeness audit
Every course audio job finishes by auditing what it produced (auditCourseAudio),
also callable any time (GET /courses/:courseId/localizations/:lang/audit):
database and Box must agree — one Box-linked clip per segment, every lesson
folder with its Segments.txt and exactly clips 001…N. A failed audit makes the
job "failed" (never hide partial failure). Box is read fresh, not through the
upload cache, so the audit sees what's really there. Numbering gaps and extra
files are warnings only — gaps can be deliberate (a lesson dropped as a
duplicate).

## Quiz translation is a detachable, stateless module
Quizzes will get their own database, so quiz translation (src/modules/quiz) stores
nothing here: each run reads the course's Monday board, translates and writes an
.xlsx per language to Box. It plugs in with one line in app.ts and wires its own
pieces behind its own interfaces (source, output, course context); removing it is
deleting the folder and that line. Built in code rather than as a Claude skill
because it must run unattended, repeatably, with the glossary/formality/Box/job
machinery the backend already has. The only schema change is
courses.monday_board_id — general course data, kept if the module goes.

## Course outline can be imported from Monday (one-way, on demand)
src/modules/monday-outline reads the course board's "Section N - Title" groups and
feeds the existing structure import (same preview/confirm, same rules) — no
second import path. One-way and user-triggered, not a sync, because the BI app
may own course metadata later. Monday item names and course ids can differ in
casing, so lesson ids resolve as: existing lesson (case-insensitive) → course-id
prefix recased → as is (reported). Monday access is the shared
IMondayBoardReader, also used by the quiz module.

## Course character counts are computed on demand, not stored
`GET /courses/:courseId/characters` sums `char_length` over the current
segments, translations and clips each time it's asked (a few grouped
queries), instead of keeping a running total. A stored count would go stale
on every re-parse, re-translation or regenerated clip, and keeping it right
would touch every write path; the on-demand query is cheap and always matches
the data. Translation is counted in English characters (what DeepL bills),
audio in spoken characters (what ElevenLabs bills); audio not yet translated
is estimated with the language's translated/English ratio and reported
separately as `remainingEstimated`. Time estimates (chars per minute) are a
console concern, not the API's.

## Ambiguous terms: senses decided per segment before translation, sent as DeepL custom instructions
Common words whose meaning depends on the sentence (Tab, Plot, Feature) are
removed from the DeepL glossaries, which apply blindly, and listed in
`ambiguous_terms` with their senses and a translation per language. Before
translation, Claude picks the sense used in each segment containing the term
(`checkLessonTerms`), choosing only among listed senses; the decision is
stored per segment and term, once for every language. Translation then sends
DeepL one `custom_instructions` entry per decided sense ("'Tab' here means …;
translate it as 'onglet'"). Chosen over deciding at DeepL time (same question
asked once per language, possibly answered differently) and over glossary
splits (a glossary can't depend on the sentence). Tested 2026-10-13: DeepL
followed the instructions and they won over a conflicting glossary entry,
with no change to the rest of the sentence; Claude picked the right sense in
24/24 real segments. `other`/`unclear` send no instruction (DeepL decides;
unclear is flagged). A person's decision is never overwritten. Staleness
works like formality: a translation whose `term_guidance` differs from what
it should get now is redone by the next course translation ("missing").

## Ambiguous terms apply to new translations only (2026-10-13)
Translations made without term instructions (`term_guidance` null — every
translation from before ambiguous terms existed) are never treated as stale
because of a term; only translations made WITH instructions are redone when
those instructions change (a sense's translation, a decision). Already
translated and voiced courses therefore don't get re-translated — and their
audio invalidated — just because a term was added. Re-translating a lesson or
segment by hand applies the current instructions. Supersedes the staleness
rule in "Ambiguous terms: senses decided per segment…" above for null rows.

## TTS sends the target language (language_code) for models that support it
Audio generation passes the lesson's target language to ElevenLabs as
`language_code`, so short segments dense with English UI names ("click
PropertyManager") stay in the target language. Sent only for models that
accept it (v3, v4, Flash/Turbo v2.5); Multilingual v2 doesn't, and may reject
the request. The model check lives in ElevenLabsTtsService.

## Length check on every DeepL result (2026-10-19)
DeepL occasionally drops part of a text — sentences, list items, or everything
but one glossary term (ES course description of 24SWAdvAssy came back as one
sentence + "Matriz de componentes"; IT 25UsingPDM03_12#8 as just "Opzioni
Distinta materiali"). It's intermittent: the same request usually succeeds.
Every language we translate into (fr, es, it, de, pt) runs longer than
English, so in translateTexts a translation shorter than 75% of its English
(English ≥ 40 characters) is retried on its own — once as sent, once without
context — keeping the longest result. Still short → `lengthWarnings`:
segment translations store it in `segment_translations.length_warning`
(audio isn't generated from them; the course translation's "missing" mode
tries them again), scaffolding items are flagged, quiz rows get a Review Flag.
Languages that run shorter than English (CJK) aren't checked.

## Script typo check: spacing and punctuation fixes are always applied (2026-10-20)
A correction that only changes spacing or punctuation — letters and digits,
case included, unchanged ("don 't" → "don't", "first.Then" → "first. Then",
"; The" → ": The") — is applied automatically even when the proofreader asked
for review; only a changed number ("1.5" → "15") still goes to review. The
prompt now tells Claude not to ask for review on obvious slips (spacing,
punctuation, doubled words, clear misspellings, a missing article/pronoun).
Word changes Claude asks about still go to review.

## Course audio: Segments.txt per lesson, and a Segments.txt-only job (2026-10-20)
The audio job wrote every lesson's Segments.txt up front, then the clips. A
lesson whose translation finished after the job started got clips but no
Segments.txt (24SWAdvAssy ES), and the audit failed. Each lesson's file is now
written right before its clips. `segmentsOnly` on the same endpoint writes the
Segments.txt files and stops — for when the text files are wanted in Box
without audio. Same job type and same one-active-job rule, since both write
the same files; not a separate endpoint (same actor, a subset of the steps).

## Course outline Excel goes straight to Box (2026-10-21)
The outline workbook was downloaded and then copied into Box by hand. The
console still builds it (the workbook code lives there), then uploads the
bytes to `PUT /courses/:id/outputs/outline/:lang`, which saves it in the
course's language folder under the name already used there. Same name → a
new Box version rather than a second file. Building it on the server instead
would mean moving the exporter; not worth it for one file.

## The course audit also checks the outline and the quiz (2026-10-21)
A course is done in a language only when, besides the audio, its outline is
translated (and current) with the workbook in Box, and the quiz workbook is
in Box. Both are problems, so they fail the audit — and the audio job that
runs it. English is skipped (the source). Course-level checks are an
interface (`ICourseAuditCheck`) collected in `app.courseAuditChecks`: the
outline check lives in core; the quiz module adds its own, so the module
stays detachable and the audit never imports it. The quiz module stores
nothing about quizzes, so "done" = its workbook is in Box.

## Sentence-level parsing as an option, not a second pipeline (2026-10-22)
Syncing translated audio to the German videos needs finer pieces than
segments. Instead of a sentences table with its own translations and clips,
a lesson can be parsed with `type: "sentence"`: each row of lesson_segments
is then one sentence, tagged `granularity = 'sentence'`. Translation, audio,
Segments.txt, the audit and Box layout run unchanged — a "segment" may simply
be one sentence. One set of rows per lesson, so switching re-parses (and,
like any re-parse, deletes that lesson's translations and clips). A re-parse
without a type keeps the lesson's current granularity, so automatic re-parses
don't silently undo it. The split itself is the spaCy service's existing
sentence split with the 85–250 character packing skipped; it echoes the
granularity so an older service fails loudly instead of returning segments.

## The course translation job can choose the split, but never switches translated lessons (2026-10-22)
`parseType` on the course translation job sets how the lessons it parses
are split. It re-splits a lesson parsed the other way only when nothing is
lost (no translations or audio in any language); otherwise the lesson is
kept and named in the job's notes. Switching a translated lesson is a
per-lesson, confirmed action on the lesson page, like any destructive
re-parse.

## Length check skips English under 60 characters (2026-10-23)
Was 40. With sentence-level segments, short lines trip the 75% rule on
correct, concise translations ("Let's take a look at an example of a basic
sweep." → "Veamos un ejemplo de barrido básico.", 36 for 49). Truncation —
the failure this guards against — shows up on longer text, so short lines
are left to the translation review.

## Outline workbook: only sent to Box once translated; the audit reads it (2026-10-23)
25PDMStd's FR/ES/IT outline workbooks were saved to Box minutes before the
outline translation ran, so every cell was the English fallback — and the
audit passed, since it only checked the file existed. Now the console's
"Excel to Box" is disabled (with the reason shown) until every outline item
is translated and current in that language; the download stays for review.
The audit opens the workbook and fails if its "not translated yet" note is
there.

## Full lesson script as a text-only job option (2026-10-27)
Each lesson also needs its full script (no segment numbers) as
`<Language> Script.txt`, next to Segments.txt. Added as `scriptOnly` on the
course generate endpoint, like `segmentsOnly` — same actor, a subset of the
same job, same one-active-job rule; the console calls it in bulk per
language. Body = the same texts as Segments.txt (same skip rules: not parsed /
not fully translated → skipped, never a mixed-language file) joined by a
space into one paragraph — segments carry no paragraph breaks to restore.
Not written by normal audio runs and not required by the audit: it's an
extra deliverable, not part of "done".

## A changed voice makes old clips count as missing (2026-11-06)
After fixing a language's voice id in Settings, the clips made with the old
voice need redoing, but "generate missing" saw them as done and the only
alternative was `force` (every clip). Now `findMissingSegments` takes the
language's current `voice_id` and treats an active clip with a different
one as missing — so the lesson generate, the course audio job and the
course status endpoint all redo exactly those, any language including
English. Compared on `voice_id` only: model/stability tweaks don't
invalidate existing audio (use Regenerate all for that). Old-voice clips
are superseded up front (one active clip per segment+language), so a failed
regeneration leaves the segment missing until the next run, same as
`force`. Course character estimates (`remaining` audio) don't count them yet.

## Hand override for segment translations (2026-11-16)
The length check ("Length check on every DeepL result") is a heuristic with
no way to overrule it. 26SWSurf05_05 #9 (IT): "Cliccherò sul pulsante OK e le
facce saranno state unite." is correct but 57 characters for 80 of English
(needs 60), so it carried `length_warning`, audio refused it, and retranslate
returned the same text — stuck. Added `PUT /segments/:id/translations/:lang`:
a person's text (or DeepL's, sent back to accept it) is stored with
`length_warning` cleared and `edited_at` set. Same pattern as scaffolding hand
corrections: the course translation (both modes) keeps edited rows; an
explicit retranslate/lesson translate replaces them, since that's someone
asking for DeepL's text. Chose an override over lowering the `it` ratio — a
lower ratio only moves the dead end. Custom DeepL instructions on retranslate
were considered and left for later.

## Secrets: one local file in dev, Key Vault in prod — no hard-coded fallback
Supersedes "Local real secrets in a git-ignored file". `DummySecretsProvider`
(a hard-coded map in source, overlaid by `.secrets.local.json`) is replaced
by `LocalFileSecretsProvider`, which reads only `.secrets.local.json` and
fails fast if the file or a requested name is missing. `SECRETS_PROVIDER` is
now `local | azure-key-vault` (was `dummy`). Two sources, picked by one env
var: the layered fallback hid which value was actually in use and kept real
keys committed. The previously hard-coded values (ElevenLabs, DeepL, DB
connection string, Box token) were moved into the local file; they remain in
git history and must be rotated.

## Edit a segment's English in place; the change flag is per segment (2026-12-02)
Small script fixes used to mean editing the script, which flagged the whole
lesson `parseStale`; the re-parse then dropped every translation and clip in
it. Added `PUT /segments/:segmentId` `{ text }`: edits `lesson_segments.text`
and sets `text_edited_at`. A translation or clip whose `created_at` is
earlier is stale, and the existing "missing" runs (course translation,
lesson/course generate) redo only those — no `force`, no new run modes.
Chose a timestamp compared against `created_at` (same idea as
`script_updated_at > parsed_at`) over deleting dependents on edit: nothing is
lost until replaced, old audio stays playable for comparison, and no new
column is needed on `segment_translations`/`tts_clips`. A hand override older
than the edit is stale too — it translated English that no longer exists.
The same edit is applied to `lessons.script_text` (exact, single occurrence)
with `parsed_at` moved along, so the lesson isn't flagged for a re-parse; if
the text can't be matched the segment is still edited and `scriptSynced`
says so. Reloading the old script file afterwards still marks the lesson
changed — fix the source file too. Claude's term-sense decisions for the
segment are dropped (re-checked); a person's are kept. Course character
estimates don't count edited segments as remaining audio yet.

## Interrupted jobs are resumed at startup, not failed (2026-12-14)
Supersedes "Restart = job marked failed" in "Course translation job; local
output folder in place of Box (interim)". Every job kind (course translate,
course generate incl. text-only, quiz) already continues by re-running, so
startup now re-enqueues each pending/running job — same row and id, oldest
first so each course's queue order holds — instead of failing it. Each kind
registers an `IJobResumer` in `app.jobResumers` (core in `container.ts`,
modules in their own plugin, like `courseAuditChecks`), so core never imports
a module. Runs on `onReady`, after every module registered. Guards: more than
3 resumes → failed (crash loop); a clips job resumes only if its language
still has the voice it started with (`progress.options.voiceId`, snapshotted
when it starts running) — a switched voice would mix two voices in one
course, so the person restarts it deliberately. Unknown types keep the old
"Interrupted" failure. Per-run lists (`succeeded`/`failed`/`skipped`, `error`,
`audit`) are cleared on resume because the run re-checks every lesson.

## Interim local logins until Entra ID (2026-12-14)
Deploying to Azure before IT has set up Entra ID; ~5 users. Built
username/password logins as a detachable module (`modules/local-auth`) behind
a core `IRequestAuthenticator` list, so Entra ID later is a new
authenticator + removing the module — routes only see `request.user`
(`{ id, username, role }`) and `requireAdmin`. Choices: server-side sessions
in Postgres over JWT (remove/reset must take effect at once; one indexed
lookup per request is nothing at this scale); HttpOnly + Secure +
SameSite=Lax cookie over a bearer token in browser storage (frontend and API
share one origin, so the cookie works and scripts can't read it; Lax covers
CSRF); scrypt from `node:crypto` (no new dependency); passwords set or
generated by the admin and shown once — no self-service change or email
reset. Two roles: `admin` manages logins, `user` does everything else.
Admins exist only via the CLI and can't be removed through the API, so the
app can't lock itself out. The `x-api-key` header stays for scripts, Postman
and Swagger (acts as admin) but was removed from the frontend bundle, where
anyone could read it. Lockout (5 wrong passwords → 15 min) is in-memory, per
username — fine for one App Service instance.

## Frontend moved into this repo as `front-end/` (2026-12-14)
The SvelteKit console (was the separate LocalizationFrontEnd repo) now lives
in `front-end/`: frontend and API ship together to one origin (the login
cookie depends on it), and an endpoint change plus its UI change become one
commit. Kept as two independent apps — each with its own `package.json`,
lockfile and package manager (root npm, `front-end/` pnpm) — rather than a
workspace, so neither app's install or build changed. Doc and comment
references to "localization_backend" now point at repo-root paths.

## One origin: the backend serves the frontend at `/`, the API under `/api` (2026-12-15)
The SvelteKit console is built with `adapter-static` (SPA, `fallback:
'index.html'`) and served by the Fastify app itself (`@fastify/static`,
`src/plugins/frontend.ts`); every API route moved under `/api`. Chosen over
two App Services behind Front Door/Application Gateway: one deploy, one
origin for the login cookie, no CORS, no extra Azure resource — fine for ~5
users. Moving the routes rather than keeping the Vite-style "strip `/api`"
proxy means dev and production see identical paths. Swagger moved to
`/api/docs`; the health probe is `/api/health`. Correction to "Frontend
moved into this repo": the backend's active lockfile is `pnpm-lock.yaml`
(`package-lock.json` is stale since 2026-10), so both apps use pnpm; root
`pnpm-workspace.yaml` now answers pnpm's esbuild build-script prompt.

## Monday key mapped; missing vault secrets get the logical name (2026-12-15)
Extends "Key Vault names mapped in one file": `monday-api-key` →
`Monday-API-Token` (already in AIFastAPI). Secrets the vault doesn't hold
yet (`api-key`, `database-url`, `box-client-id`, `box-client-secret`,
`box-enterprise-id`) are added under their logical names, so they need no
mapping entry.

## This app's own vault secrets are prefixed `Localization-` (2026-12-15)
Supersedes the "added under their logical names" part of the previous
entry: in the shared AIFastAPI vault, a bare `api-key` or `database-url`
says nothing about which app owns it. `api-key`, `database-url` and the
three `box-*` app credentials map to `Localization-API-Key`,
`Localization-Database-Url`, `Localization-Box-Client-Id`,
`Localization-Box-Client-Secret`, `Localization-Box-Enterprise-Id`. Chosen
over a dedicated vault: the third-party keys (DeepL, Claude, ElevenLabs,
Monday) stay shared with one copy to rotate, and no multi-vault provider is
needed. Revisit if access isolation (other apps can read the DB URL) matters.

## Deploy workflow builds both apps with pnpm; frontend API prefix is a constant (2026-12-15)
The generated Azure workflow (`.github/workflows/main_splocalization.yml`)
ran `npm install` + `npm run build`: the stale `package-lock.json` and no
`front-end/build`, so `/` had no UI. It now installs with pnpm, runs
`build:all`, fails if `dist/server.js` or `front-end/build/index.html` is
missing, then replaces `node_modules` with production deps in pnpm's
`hoisted` layout (plain folders; the default symlinked layout doesn't
survive the artifact zip). The flat install comes after the build because a
hoisted root `node_modules` leaks into the frontend's module resolution and
breaks `vite build`.
The frontend's `PUBLIC_API_BASE_URL` (from the git-ignored `front-end/.env`)
became `API_BASE_URL = '/api'` in `api-client.ts`: a clean checkout has no
`.env`, so the build failed, and since "One origin" the value is `/api`
everywhere.

## Console: courses are created by hand, imports start from a course (2026-12-16)
The Courses list no longer has an "Import JSON" button (nor the empty-state
link); its one action is **New course**. Sections, lessons and scripts are
then imported from the course's page (JSON, Monday board, script files),
pinned to that course. The unpinned import page (`/courses/import` with no
`courseId`) and `POST /courses/import` stay for scripts and Postman.

## Settings: one Save for all languages' voices (2026-12-17)
Each voice card had its own Save. Saving one reloaded the page data, and
every card reset its form from the reloaded rows, so unsaved edits in the
other cards were silently dropped (and looked saved). The page now holds
every language's form and has one Save bar at the bottom ("Save N
languages" / "Discard all"). Save sends one `PUT /languages/:lang/voice-settings`
per changed language in parallel and reloads once. Languages that saved
reset to the stored values; a failed language keeps its edits and shows the
error on its card. Preview and Revert stay on each card. No batch endpoint:
same actor and same action per row, and parallel PUTs keep per-language
errors simple.

## Splitting is its own step; translation requires it (2026-12-17)
Supersedes the "translation job gets the scripts ready" behaviour
(`prepareCourseScripts`, proofread/parseType on the translate request).
Translation used to proofread and parse inside the job, and re-parse stale
lessons that had "nothing to lose" — so starting a translation could
silently re-cut segments, and a typo fix could make a lesson stale mid-run.
Now:
- **One readiness rule**, `ILessonReadinessService`: `no-script` |
  `not-split` | `split` | `stale` (script_updated_at > parsed_at). A lesson
  with segments but no parsed_at (imported) counts as split.
- **Split job** (`POST /courses/:courseId/parse`, processing_jobs type
  `parse`, scope course, no language): splits not-split lessons, re-splits
  stale ones only with `resplitStale`, skips split and no-script lessons.
  Proofreading moved here, same proofreader and idempotence
  (`script_source_text`), but only for lessons the job is about to split —
  so the old "never change a script that has translations" guard is no
  longer needed (a re-split deletes that work anyway, by explicit choice).
  `dryRun` previews per-lesson actions and the loss. Resumable (re-plans
  from readiness).
- **Translation requires the split**: course and lesson translation refuse
  (400, with `{ lessonId, status, reason }` per lesson) unless every lesson
  in scope is `split` — checked before term checks or scaffolding, and
  again when a queued course job starts. `no-script` lessons block too:
  a course isn't translated with lessons missing. Segment-level retranslate
  and the lesson generate endpoint (which translates missing segments) are
  unchanged.
- **Concurrency**: split and translate jobs share one per-course queue
  (`courseJobQueue.ts`). A split is refused (409) while a translate or
  generate job is pending/running for the course, and the lesson split
  endpoint while any of those runs for a course containing the lesson. One
  deliberate addition on the generate side: starting a course audio job is
  refused while a split job is active (it would voice segments being
  deleted); the audio job itself is unchanged.
- Re-splitting an already-split lesson at lesson level needs `resplit: true`
  (previously any call re-parsed). Chose a flag over a separate endpoint:
  same actor, same action, the flag is the consent.
- The console's interim "parse lessons one at a time" panel is gone (the
  job replaces it, as planned).

## Console Home: one dashboard endpoint, pipeline state computed in the console (2026-12-17)
- `/` is now a Home page (it redirected to `/courses`): jobs in progress
  across courses, what needs attention, every course × language at a glance,
  recent jobs, usage and voices. `/courses` stays the full list.
- **One read endpoint, `GET /dashboard`** (`IDashboardService`), over
  per-course calls: the page covers every course, and N course reads would be
  N+1 by construction. Fixed query count: active jobs, recent jobs, newest
  job per kind (`DISTINCT ON`), course list + coverage, readiness counts for
  every course (`ILessonReadinessService.countsByCourse`, same rule as
  `classifyLesson`), scaffolding rows, DeepL sum.
- **Attention = newest job of its kind**, not every failure ever: a rerun
  that succeeds clears it. Text-only audio jobs (Segments.txt/Script.txt) are
  their own kind so they don't hide an audio job's failed audit.
- **Step states and "next step" live in the console**
  (`front-end/src/lib/localization/pipeline.ts`), from facts the backend
  returns. They're wording and ordering, not rules the backend enforces
  (those stay there: split before translate, job conflicts); one module
  keeps Home and the course page saying the same thing.
- A course's languages = English + targets with a voice in Settings (what the
  course requests panel already defaulted to); no per-course language list
  exists yet.
- Usage: ElevenLabs from its API (`GET /tts/usage`); DeepL from our own
  `billed_characters` (an approximation: replaced rows drop out); Claude has
  no usage data, so it's omitted.

## Course page leads with the pipeline (2026-12-17)
- The course page opens on a 7-step stepper, a single **Next step** card and
  a languages grid; the existing panels (lessons, jobs, names &
  descriptions, quiz, usage) moved below into collapsible sections,
  unchanged inside, so nothing that worked was rewritten.
- The card starts course translation/audio for several languages from one
  button (one job per language, as before; the per-course queue runs them in
  turn) instead of one button per language. Languages still missing work are
  pre-ticked; running ones are disabled; audio needs a voice in Settings.
- Data: `GET /courses/:id` + `GET /courses/:id/jobs` (newest job per type and
  language, the last audio audit) + voice settings — no new endpoint. Audit
  state comes from audio jobs' audits; on-demand audits aren't stored, so
  they don't move the stepper.
- Deliverables = outline (names/descriptions current) + quiz when the course
  has a monday.com board. Lesson folders stay a CLI script
  (`box:lesson-folders`), shown as such.

## New course: a two-step dialog, Box folder required (2026-12-17)
- "+ New course" (Home, course list) opens a dialog: Details, then Structure
  in the same dialog once the course exists. `/courses/new` renders the same
  flow as a page, so links keep working.
- The Box folder is required when creating from the console (everything the
  pipeline writes goes there; a course without one stalls at Audio). The API
  still accepts a course without one: the requirement is the console's.
- Structure reuses the import page (its dry-run preview, then confirm)
  rather than a second preview inside the dialog; the dialog only picks the
  source (monday.com preselected when a board was given). The sample JSON is
  generated for the new course's id, so the import's id check passes.

## Audit: "missing" is not a failure (2026-12-17)
- The audit used to list every gap as a problem, one per lesson: 27ut EN
  showed "10 problem(s)" — ten identical "Not parsed — no segments" lines
  for lessons with no script yet — marked the audio job **Failed** and put
  two items on Home ("Job failed", "Audit not passing") for one cause.
- Now two kinds of finding: **missing** (not done yet: no script, not split,
  not translated, no audio yet, quiz/outline not in Box) and **problems**
  (something exists but is wrong: Box file isn't the database's, failed QC,
  duplicate active clips, clips the database says are in Box but aren't).
  Missing is grouped by kind with its lessons, so one cause is one line.
- `ok` still means complete (neither), so the Audit step only turns done
  when everything is there. Only problems fail the audio job, mark the
  step "needs attention", or reach Home's attention list; missing work is
  already the earlier steps' (and the Next step card's) business.
- Chose a separate `missing[]` over a severity field on `problems[]`: the
  two read differently (grouped by kind vs. per lesson), and older stored
  audits stay valid (`missing` absent = none recorded).
- Course-level checks (`ICourseAuditCheck`) return `missing` too: outline
  items not translated and a workbook not in Box are missing; outdated items
  and a workbook still in English are problems. Supersedes the "both are
  problems" part of "The course audit also checks the outline and the quiz".
- Console: the languages grid's Audit chip opens the findings under its row
  (problems red, "not done yet" neutral). Stored audits from before this
  keep their old problems until the next audio run.

## Audit labels and Home's attention list: short and per course (2026-12-18)
- Missing findings are named for what's missing — `Missing script`,
  `Missing translation`, `Missing audio`, `Missing quiz`, `Missing outline
  workbook` — with an optional `detail` (Box path, what to do) instead of
  sentences like "not in Box yet". `ICourseAuditCheck.missing` returns
  `{ what, detail? }`, no longer prefixed with the check's name.
- Home's "Needs attention" is one row per course (labels such as "Job
  failed · FR", "Flagged translation · ES"), the individual items and their
  links under "Details" — the per-item rows grew with every language and
  buried which courses needed someone. Grouping is the console's; the
  dashboard endpoint still returns flat items.


## Audits go out of date when later work finishes (2026-12-18)
- An audit is a snapshot stored on its audio job. When another job in the
  same language completes after it (quiz, translate, audio — not
  Segments.txt/Script.txt runs), the audit is **outdated**: shown as "Out of
  date — re-run" (neutral), never an attention item, never "Audited".
  Example: 25PDMStd's Oct 23 audits said the quiz was missing; the quizzes
  were translated Nov 20, yet Home kept listing "Audit problem".
- Chose this over re-auditing on every page load (Box reads, ~1 s per
  lesson) or a stored "invalidated" flag (every job type would have to know
  to set it). Cost: an unrelated later job also marks the audit outdated —
  acceptable, it only asks for a re-run.
- An audio job failed only by its audit's problems counts as `completed` in
  `latestJobs` (dashboard and course page) — the Audit column carries the
  problem, so it isn't shown twice as "Failed" audio.

## Released courses are read-only (2026-12-18)
- A fail-safe against changing a live course's translations by accident:
  one `preHandler` hook (`src/plugins/course-lock.ts`, asking
  `ICourseLock` → `DbCourseLock`) answers 409 to every write naming a
  Released course, or a lesson/segment in one. One hook over the whole /api
  scope instead of a check in each route, so new routes are covered by
  default; a route opts out with `config: { courseLockExempt: true }`
  (only `PATCH /courses/:courseId`, which is how the course goes back to
  Draft).
- Status null = Draft (most courses have none set). A lesson shared by
  several courses is locked if any of them is Released (one join, so it
  came free). Anyone can switch a course back to Draft — no role check;
  it's a guard against accidents, not a permission.
- Jobs already queued or resumed aren't stopped by a later switch to
  Released; the lock is checked when a request starts work.
- Console: a Released course and its lesson pages show a "Released —
  read-only" banner with "Switch to Draft", and their actions sit in a
  disabled `<fieldset>` (also disables read-only buttons such as downloads
  inside it — accepted for now).

## Course status is required: Draft or Released (2026-12-18)
- `courses.status` is `NOT NULL DEFAULT 'Draft'` (migration 0020; existing
  nulls became Draft). A course is always one or the other — "not set" was
  meaningless once Released started locking courses. Supersedes "status
  null counts as Draft" in "Released courses are read-only".
- Create and import default to Draft; import without `status` still leaves
  an existing course's status unchanged.

## Claude's flags come with a suggested fix (2026-12-18)
- Supersedes "never proposes alternatives" in the scaffolding review
  entry. A flag alone told the reviewer *what* was wrong but left them to
  write the fix in a language they may not read. Claude now returns, for
  flagged items only, the full corrected translation with the smallest
  change that fixes the error.
- Still advice: DeepL's text stays stored; the console's "Use
  suggestion…" opens the correction form prefilled, and saving is a normal
  hand correction (which clears the flag and suggestion). Nothing is
  applied automatically.
- Stored per field in `review_suggestion` jsonb on the three
  `*_translations` tables (migration 0021) — one row holds name +
  description, each flagged separately.
- Flags from before this have no suggestion: `mode: "flagged"` on the
  scaffolding command re-checks only flagged rows with Claude (no DeepL,
  cheap) to add one; it may also clear a flag Claude no longer stands by.
  Same endpoint, same actor — a mode, not a new route.
- Quiz review verdicts carry the suggestion too but the quiz doesn't store
  or show it yet.

## Flags: retry DeepL with Claude's instruction before suggesting Claude's wording (2026-12-18)
- Refines "Claude's flags come with a suggested fix". DeepL stays the
  translator: for each flagged item Claude also returns a one-line
  word-choice instruction; the item is sent to DeepL once more (same
  glossary/context + `custom_instructions`), Claude re-checks the retries
  in one call, and a passing retry is the suggestion (`source: "deepl"`).
  Only if the retry fails (or DeepL returns the same text) is Claude's own
  wording suggested (`source: "claude"`). Still never applied
  automatically.
- Why: tested on 25PDMStd (2026-12-18) — the FR/IT glossaries map
  "Datum" → Référence/Riferimento and DeepL applies it to "data" (its
  plural). With the glossary on, the instruction 'Translate "data" as
  "données"…' fixed every case and left real "references" alone. The
  glossary itself still needs a "Data" entry (to be done by hand) —
  the retry only fixes flagged items, it doesn't prevent the next one.
- Cost: one small DeepL request per flagged item + one Claude call per
  run; flags are rare. Also applies to `mode: "flagged"` (re-check), so
  existing flags get a DeepL-retry suggestion too.
- `review_suggestion` became `{ field: { text, source } }`; rows stored as
  plain strings (only possible in local testing of 0021) read as Claude's.
