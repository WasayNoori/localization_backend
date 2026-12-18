# Pipeline Flow

Purpose: The actual step-by-step sequence of what happens during processing,
end to end. Answers "how does a request move through the system," distinct
from architecture.md (what the pieces are) and decisions.md (why).

Should cover:
- Parse stage: Box fetch → spaCy call → transactional segment insert → parsed_at set
- Generate stage: DeepL (if needed) → ElevenLabs → Box upload → tts_clips
  insert, non-transactional per segment
- Lesson-level vs course-level scope, and why course-level fans out to the
  same lesson-level logic rather than duplicating it
- Where async/job-tracking kicks in and why
- Regeneration/superseding flow (generation_attempt, qc_status transitions)

---

## Where the job boundary sits

Lesson-level parse/generate are synchronous — call in, work happens, result
comes back in the same request. Course-level parse/generate fan out across
every lesson under a course, which has real duration and real DeepL/
ElevenLabs rate-limit exposure a single lesson doesn't — so course-level
scope is where the job boundary sits:

1. Course-level request comes in → insert a `processing_jobs` row
   (`status = 'pending'`, `progress.total` = lesson count) → respond `202`
   with the job ID immediately, without awaiting the work.
2. Work starts un-awaited in the same Node process (no external queue) →
   `status = 'running'`.
3. Fan out across the course's lessons, concurrency-limited (e.g. `p-limit`,
   a small constant like 3–5), calling the *same* lesson-level
   parse/generate function used by the synchronous lesson-level endpoint —
   no duplicated logic between the two scopes.
4. Each lesson's outcome updates `progress` (`succeeded`/`failed`)
   incrementally as it finishes, not just once at the end — `GET
   /jobs/:jobId` polling reflects real-time progress.
5. One lesson failing doesn't abort the batch — caught per-lesson, recorded
   into `progress.failed`, the rest continue.
6. On completion: `status = 'completed'` if nothing failed, else `'failed'`
   — but `progress.succeeded` still shows what did complete; partial
   success is real, useful information, not hidden by an overall failed
   status.

**Built for translation:** `POST /courses/:courseId/translations/:lang`
(one job per language) — differs from the sketch above in two ways: lessons
run one at a time (each already makes one DeepL request per segment;
languages run as separate jobs in parallel), and progress also has
`skipped` (not parsed / already translated). Startup resumes jobs a restart
interrupted (same job, re-enqueued in creation order; see
`resumeInterruptedJobs`) — or fails them with a reason (3+ restarts, voice
changed, unknown type). **Also built:** the course split job
(`POST /courses/:courseId/parse`, type `parse`, no language — see "Split
stage" below) and the course audio job (`generate`).

## Outputs stage (local folder until Box is decided)

After translation, `POST /courses/:courseId/outputs/segments` (or `npm run
outputs:segments`) writes `<Language> Segments.txt` per lesson under
`LOCAL_OUTPUT_ROOT/<courseFolder>/<LANG>/<lessonId>/`. Audio lands
beside it in `<Language> Clips/` (POC, until Box is registered):

```
npm run audio:generate -- <courseId> "<courseFolder>" fr es it [--lessons a,b] [--estimate] [--max-seconds N]
```

**Box (the normal path):** the course page's "Generate audio" (or `POST
/courses/:courseId/localizations/:lang/generate`) runs the same thing as a
job into the course's Box folder: Segments.txt for every lesson first, then
the missing clips, with `BoxClipStore`. The CLI below remains for local runs.
`{ scriptOnly: true }` on the same endpoint writes only each lesson's
`<Language> Script.txt` (full script, one paragraph) — not part of a normal
audio run and not checked by the audit.
The job ends with the audit: work not done yet (no script, not translated,
no audio yet) is listed as **missing** and leaves the job `completed`; only
**problems** (something there but wrong) make it `failed`.

`generateCourseAudio` calls the lesson-level generate loop below for each
lesson (languages in parallel, lessons one at a time) with a
`LocalFolderClipStore`; `tts_clips.local_path` records each file and
`box_file_id` is backfilled once the clips are uploaded to Box.
`--estimate` counts missing clips and characters without calling
ElevenLabs. Lessons not fully translated are skipped (no DeepL calls).

---

## Load + parse stage

Scripts from files: `npm run scripts:load -- <courseId> <folder> --proofread
[--dry-run] --parse`. Proofreading runs before anything is saved (see
decisions.md, "Scripts are proofread…"); its report is
`<folder>/_proofread-report.md`.

1. `POST /courses/import` upserts course → sections → lessons (names and
   descriptions only); `PUT /courses/:courseId/scripts` then stores each
   lesson's full English script in `lessons.script_text` (no parsing).
2. `POST /lessons/:lessonId/parse` reads `script_text` (Box via
   `box_file_id` only as a fallback), calls spaCy, and rewrites
   `lesson_segments` in one transaction, setting `parsed_at`.
3. If a later import changes a parsed lesson's script, it's listed in
   `needsReparse` and shows `splitStatus: "stale"` on `GET /courses/:courseId` —
   re-splitting stays an explicit choice because it deletes translations/audio.

## Split stage (its own step, before translation)

Readiness per lesson comes from one place, `ILessonReadinessService`
(`DbLessonReadinessService`): `no-script` | `not-split` | `split` | `stale`
(script changed after the split), plus what a re-split would delete.
`GET /courses/:courseId` carries `readiness` counts and per-lesson
`splitStatus`; the lesson localization view carries the lesson's.

`POST /courses/:courseId/parse` `{ granularity?, proofread?, resplitStale? }`
→ job (type `parse`, on the same per-course queue as translate jobs):
1. Readiness is read at run time and planned (`planCourseSplit`): not split →
   split; stale → re-split only with `resplitStale`; split → skipped; no
   script → skipped and listed.
2. Per lesson to split: proofread first if asked (Claude; only scripts never
   proofread — `script_source_text` null; mechanical fixes applied, the rest
   in `progress.review`), then `parseLessonSegments`.
3. `?dryRun=true` returns the same plan with the loss per re-split lesson
   (segments, translations per language, active clips) and changes nothing.
Refused (409) while a split, translate or generate job is active for the
course; a generate job is refused while a split runs. Lesson level:
`POST /lessons/:lessonId/parse` follows the same rules — an already-split
lesson (stale or not) needs `resplit: true`.

---

## Scaffolding stage (per language, before scripts)

1. Glossary for the language is in place (`PUT /languages/:lang/glossary`).
2. `POST /courses/:courseId/scaffolding/translations/:lang` — DeepL
   translates course name, section titles, lesson names/descriptions
   (missing/stale by default; `mode: "all"` for everything), then Claude
   flags clearly wrong items. A human reviews the flags.
3. Scripts follow (import → parse → lesson translation → audio). Lesson
   translation only fills a lesson's titles if they're missing or stale.

---

## Generate stage: find-what's-missing resume loop

`generateLocalizationForLesson` (`src/services/generation/
generateLocalizationForLesson.ts`) resumes translation + audio generation for
one lesson + target language. It has no explicit "resume" code path — the
missing-segments query on every call **is** the resume logic, so re-invoking
it after a partial failure just picks up whatever's still missing. Backs
`POST /lessons/:lessonId/localizations/:targetLanguage/generate`; not yet
called by the course-level fan-out above.

1. Load all `lesson_segments` for the lesson, ordered by `sequence_index`.
2. Load every `tts_clips` row for those segments in this language where
   `qc_status <> 'superseded'` — this mirrors the
   `tts_clips_segment_language_active_idx` partial unique index, which
   enforces at most one active clip per segment+language at a time.
   Segments with such a row already have a clip; every other segment counts
   as missing. A segment whose only prior row is `superseded` counts as
   missing again — this is what makes regeneration resumable through the
   same query. `force` short-circuits this by superseding every active clip
   in scope up front (DB-only; just that segment's clip when `segmentId` is
   given), so everything in scope counts as missing this pass —
   for intentional full regeneration, not drift recovery. An active clip
   whose `voice_id` isn't the language's current voice (changed in Settings
   since) also counts as missing: it's superseded up front and redone by
   the same loop, with or without `force`, English included. Same for an
   active clip older than its segment's `text_edited_at` (English edited via
   `PUT /segments/:segmentId`), any language. The course audio job and the
   course status endpoint use the same rule.
   `verifyBoxFiles`
   (skipped if `force` is set) instead checks each active clip's Box file
   still exists, superseding only the ones that don't.
3. For each missing segment:
   - `target_language = 'en'` → use `lesson_segments.text` directly; no
     `segment_translations` row involved, DeepL never called.
   - Otherwise, check for an existing `segment_translations` row for
     `(segment_id, target_language)`. Found → reuse `translated_text`, skip
     DeepL. Not found, or older than the segment's `text_edited_at` → call
     DeepL, upsert the row, use the result.
   - Resolve voice/model/settings from `language_voice_settings` for this
     target language — shared by every lesson in that language, not
     per-lesson (see `docs/decisions.md`), via `IVoiceSettingsProvider`
     (`DbVoiceSettingsProvider`); a language with no row fails the call
     (no default voice). Set in Settings / `PUT
     /languages/:targetLanguage/voice-settings`, not
     anything passed to this function. Resolve the seed from the lesson's
     `lesson_localizations` row (also created for English now), created
     with a fixed default seed.
   - Call ElevenLabs with that voice/seed plus `previousText`/`nextText`
     from the adjacent segment in the same language, for prosody continuity
     across segment boundaries. A translated neighbor only contributes
     context if it's already been translated — never triggers an extra
     DeepL call just for stitching. Then run `IAudioQcService.check()` and
     insert a new `tts_clips` row with `generation_attempt` incremented from
     the prior row for this segment+language, if any. If QC passes and a
     prior row existed, mark that prior row `superseded`.
4. Each segment is processed independently and non-transactionally,
   consistent with existing generate-stage behavior — one segment throwing
   (DeepL/ElevenLabs/DB error) is caught and recorded, never rolling back or
   blocking the rest. Running the function again on a lesson already fully
   processed for a language re-queries zero missing segments and does
   nothing.

---

## Translation: lesson-level and segment-level, outside the generate loop

`POST /lessons/:lessonId/translations/:targetLanguage` re-translates every
segment (or a selected subset), overwriting existing rows, with the whole
lesson script sent to DeepL as context. Text only — `audioStale` in the
response says which clips now need regenerating. The single-segment
version is below.

`POST /segments/:segmentId/translations/:targetLanguage/retranslate`
(`retranslateSegment`, `src/services/translation/retranslateSegment.ts`) is
not part of the generate-stage loop above — it's a segment-level escape
hatch for when a translation is suspect and needs another DeepL pass.
Overwrites the segment's `segment_translations` row by calling DeepL again via
`translateAndStoreSegment` (the same DeepL-call-plus-insert helper the
generate loop uses for a never-yet-translated segment), but never touches
`tts_clips`. Audio regeneration from the corrected translation is a
separate, explicit call back into the generate loop above (`segmentId` +
`force: true`) — see `docs/decisions.md`.
## Course translation job (the console's "Translate")
`POST /courses/:courseId/translations/:lang` `{ mode? }` → job. Every lesson
must be split first: at the request (400 with `lessons: [{ lessonId, status,
reason }]`, no job) and again when the job starts running (a queued job whose
course changed fails with that list). Translation never splits or proofreads.
1. When active ambiguous terms exist, `checkLessonTerms` per lesson:
   Claude decides the sense of each ambiguous term in segments without a
   decision (phase `checking ambiguous terms`; stats `termsChecked`,
   `termsUnclear`). Shared by all languages.
2. `translateCourseScaffolding(missing)` — course name, section titles, lesson
   names/descriptions; Claude flags show on the course page.
3. `translateCourseLessons(mode)` — the scripts. Each segment's DeepL request
   carries one custom instruction per decided sense that has a translation in
   that language (`termGuidance.ts`), snapshotted in `term_guidance`. In
   `missing` mode a translation is stale when its formality differs, or when it
   was made WITH term instructions that differ from what it should get now —
   so editing a sense's translation or a decision redoes only the affected
   segments. Translations made without instructions (older ones) are never
   redone because of a term; re-translate by hand to apply terms to them.
   Every DeepL result also gets the length check (`lengthCheck.ts`): shorter
   than 75% of the English → retried twice; still short → `length_warning`,
   not voiced, retried by the next "missing" run.
Split and translate jobs of one course queue (status `pending`) behind each
other (`courseJobQueue.ts`); audio jobs have their own queue. Lesson-level
translation (`POST /lessons/:lessonId/translations/:lang`) applies the same
split check to its lesson.
