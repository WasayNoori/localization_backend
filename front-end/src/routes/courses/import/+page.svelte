<script lang="ts">
	// Two separate inputs: the course structure + metadata as JSON (names,
	// descriptions — never script text), and the English scripts as .txt
	// files named by lesson id. Both preview first; nothing is saved until
	// Confirm. Typo check and parsing happen later, in the course's Translate.
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import { getCourse, importCourse, updateCourseScripts } from '$lib/api/courses';
	import MondayOutlineImport from '$lib/modules/monday-outline/monday-outline-import.svelte';
	import type { CourseStructure, ImportCourseInput, ImportCourseResult, UpdateCourseScriptsResult } from '$lib/types/catalog';

	let { data } = $props();

	type Mode = 'structure' | 'files' | 'monday';
	// Opened from a course page (?courseId=…): the import is pinned to that course.
	const forCourseId = untrack(() => page.url.searchParams.get('courseId') ?? '');
	const forCourse = $derived(forCourseId ? (data.courses.find((c) => c.id === forCourseId) ?? null) : null);
	let mode = $state<Mode>(
		untrack(() => {
			const requested = page.url.searchParams.get('mode') ?? '';
			if (['files', 'scripts'].includes(requested)) return 'files';
			// Monday outline module: needs a pinned course.
			if (requested === 'monday' && forCourseId) return 'monday';
			return 'structure';
		})
	);

	let busy = $state(false);
	let apiError = $state<string | null>(null);

	// ── Course structure (JSON) ─────────────────────────────────────────────
	let text = $state('');
	let fileName = $state<string | null>(null);
	let inputError = $state<string | null>(null);
	let structurePreview = $state<{ text: string; result: ImportCourseResult } | null>(null);
	let structureDone = $state<{ result: ImportCourseResult; course: CourseStructure } | null>(null);
	const structurePreviewIsCurrent = $derived(structurePreview !== null && structurePreview.text === text);

	const namesFromJson = $derived.by(() => {
		const names = new Map<string, string>();
		try {
			for (const s of JSON.parse(text)?.sections ?? []) for (const l of s?.lessons ?? []) names.set(l.id, l.lessonName);
		} catch {
			/* shown on preview */
		}
		return names;
	});

	async function onJsonFile(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (!file) return;
		fileName = file.name;
		text = await file.text();
		resetStructure();
	}

	function resetStructure() {
		structurePreview = null;
		structureDone = null;
		apiError = null;
		inputError = null;
	}

	function readStructure(): ImportCourseInput | null {
		inputError = null;
		let course: ImportCourseInput;
		try {
			course = JSON.parse(text);
		} catch (err) {
			inputError = `Not valid JSON: ${err instanceof Error ? err.message : String(err)}`;
			return null;
		}
		if (forCourseId && course?.id !== forCourseId) {
			inputError = `This JSON is for course "${course?.id ?? '?'}", not "${forCourseId}". Open Import from that course instead.`;
			return null;
		}
		const withScripts = (course?.sections ?? []).some((s) => (s?.lessons ?? []).some((l) => 'scriptText' in (l as object)));
		if (withScripts) {
			inputError = 'The structure JSON is names and descriptions only — remove "scriptText" and upload the scripts as .txt files instead.';
			return null;
		}
		return course;
	}

	async function submitStructure(dryRun: boolean) {
		const course = readStructure();
		if (!course) return;
		busy = true;
		apiError = null;
		try {
			const result = await importCourse(course, { dryRun });
			if (dryRun) structurePreview = { text, result };
			else {
				structureDone = { result, course: await getCourse(result.courseId) };
				structurePreview = null;
				await invalidateAll();
			}
		} catch (err) {
			apiError = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	// ── Script files (.txt) ─────────────────────────────────────────────────
	type ScriptFile = { name: string; lessonId: string; text: string };
	let scriptsCourseId = $state(forCourseId);
	let scriptFiles = $state<ScriptFile[]>([]);
	let courseForScripts = $state<CourseStructure | null>(null);
	let filesPreview = $state<{ key: string; result: UpdateCourseScriptsResult } | null>(null);
	let filesDone = $state<UpdateCourseScriptsResult | null>(null);

	const lessonNames = $derived(
		new Map(
			[...(courseForScripts?.sections.flatMap((s) => s.lessons) ?? []), ...(courseForScripts?.unsectionedLessons ?? [])].map((l) => [
				l.id,
				l.lessonName
			])
		)
	);
	// File names match lesson ids ignoring case (25swsimpro01_01.txt → 25SWSimPro01_01); the course's id is what's sent.
	const idByLowerCase = $derived(new Map([...lessonNames.keys()].map((id) => [id.toLowerCase(), id])));
	const matched = $derived(
		scriptFiles.flatMap((f) => {
			const lessonId = idByLowerCase.get(f.lessonId.toLowerCase());
			return lessonId ? [{ ...f, lessonId }] : [];
		})
	);
	const unmatched = $derived(scriptFiles.filter((f) => !idByLowerCase.has(f.lessonId.toLowerCase())));
	const withoutFile = $derived([...lessonNames.keys()].filter((id) => !matched.some((f) => f.lessonId === id)));
	const filesKey = $derived(`${scriptsCourseId}|${matched.map((f) => `${f.lessonId}:${f.text.length}`).join(',')}`);
	const filesPreviewIsCurrent = $derived(filesPreview !== null && filesPreview.key === filesKey);

	$effect(() => {
		const id = scriptsCourseId;
		courseForScripts = null;
		filesPreview = null;
		if (id) getCourse(id).then((c) => { if (scriptsCourseId === id) courseForScripts = c; }).catch((err) => (apiError = String(err?.message ?? err)));
	});

	async function onScriptFiles(event: Event) {
		const files = [...((event.currentTarget as HTMLInputElement).files ?? [])].filter(
			(f) => /\.txt$/i.test(f.name) && !f.name.startsWith('_')
		);
		scriptFiles = (
			await Promise.all(files.map(async (f) => ({ name: f.name, lessonId: f.name.replace(/\.txt$/i, '').trim(), text: (await f.text()).trim() })))
		)
			.filter((f) => f.text)
			.sort((a, b) => a.lessonId.localeCompare(b.lessonId));
		filesPreview = null;
		filesDone = null;
		apiError = null;
	}

	async function submitFiles(dryRun: boolean) {
		if (!scriptsCourseId || !matched.length) return;
		busy = true;
		apiError = null;
		try {
			const result = await updateCourseScripts(scriptsCourseId, matched.map((f) => ({ lessonId: f.lessonId, scriptText: f.text })), { dryRun });
			if (dryRun) filesPreview = { key: filesKey, result };
			else {
				filesDone = result;
				filesPreview = null;
				await invalidateAll();
			}
		} catch (err) {
			apiError = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	const lessonLabel = (id: string) => {
		const name = namesFromJson.get(id) ?? lessonNames.get(id) ?? structureDone?.course.sections.flatMap((s) => s.lessons).find((l) => l.id === id)?.lessonName;
		return name ? `${id} · ${name}` : id;
	};
	const courseNameFor = (courseId: string) => {
		try {
			const parsed = JSON.parse(text);
			if (parsed?.id === courseId && typeof parsed.courseName === 'string') return parsed.courseName as string;
		} catch {
			/* fall through */
		}
		return data.courses.find((c) => c.id === courseId)?.courseName ?? null;
	};

	const STRUCTURE_EXAMPLE = `{
  "id": "SWSimPro",
  "courseName": "SOLIDWORKS Simulation Professional",
  "description": "…",
  "status": "Draft",
  "boxFolderId": "123456789",
  "sections": [
    { "sectionIndex": 1, "title": "Introduction",
      "lessons": [
        { "id": "SWSimPro01_01", "lessonName": "Welcome", "description": "…" }
      ] }
  ]
}`;
</script>

<svelte:head><title>Import · Localization</title></svelte:head>

<nav class="breadcrumb" aria-label="Breadcrumb">
	<a href="/courses">Courses</a><span aria-hidden="true">/</span>
	{#if forCourseId}<a href="/courses/{encodeURIComponent(forCourseId)}">{forCourse?.courseName ?? forCourseId}</a><span aria-hidden="true">/</span>{/if}
	<span aria-current="page">Import</span>
</nav>
<h1 class="page-title">Import{#if forCourseId}<span class="for-course"> · {forCourse?.courseName ?? forCourseId}</span>{/if}</h1>
<p class="sub">Preview what will change, then confirm. Nothing is saved until you confirm.</p>

<fieldset class="modes">
	<legend class="visually-hidden">What are you importing?</legend>
	<label class="mode">
		<input type="radio" name="mode" value="structure" bind:group={mode} onchange={() => (apiError = null)} />
		<span><strong>Course structure (JSON)</strong><span class="hint">Course details, sections, lessons — names and descriptions. The file is the full course.</span></span>
	</label>
	<label class="mode">
		<input type="radio" name="mode" value="files" bind:group={mode} onchange={() => (apiError = null)} />
		<span><strong>Script files (.txt)</strong><span class="hint">English scripts, one file per lesson, named by lesson id (SWSimPro01_01.txt; case doesn't matter).</span></span>
	</label>
	{#if forCourseId}
		<!-- Monday outline module (detachable): remove this block, the mode branch below and src/lib/modules/monday-outline. -->
		<label class="mode">
			<input type="radio" name="mode" value="monday" bind:group={mode} onchange={() => (apiError = null)} />
			<span><strong>Monday board</strong><span class="hint">Sections and lessons straight from the course's Monday board — no file needed.</span></span>
		</label>
	{/if}
</fieldset>

{#if mode === 'monday'}
	<MondayOutlineImport courseId={forCourseId} />
{:else if mode === 'structure'}
	{#if structureDone}
		{@const r = structureDone.result}
		<section class="card block" aria-labelledby="done-title">
			<h2 id="done-title">Imported {structureDone.course.courseName}</h2>
			<ul class="summary">
				<li>{r.sectionCount} sections · {r.lessonCount} lessons</li>
				<li>{r.lessonsCreated.length} lessons created · {r.lessonsUpdated.length} updated · {r.lessonsUnchanged.length} unchanged</li>
			</ul>
			<p class="muted">Next: upload the script files, then Translate on the course page.</p>
			<div class="actions">
				<a class="btn btn-primary" href="/courses/{encodeURIComponent(r.courseId)}">Open course</a>
				<a class="btn" href="/courses/import?courseId={encodeURIComponent(r.courseId)}&mode=files" data-sveltekit-reload>Upload script files</a>
			</div>
		</section>
	{:else}
		<div class="layout">
			<section class="card block">
				<div class="field">
					<span>JSON</span>
					<div class="file-row">
						<label class="btn btn-sm file">
							Choose file
							<input type="file" accept=".json,application/json" class="visually-hidden" onchange={onJsonFile} />
						</label>
						<span class="muted">{fileName ?? 'or paste below'}</span>
					</div>
					<label class="visually-hidden" for="json">JSON to import</label>
					<textarea id="json" bind:value={text} oninput={() => (apiError = null)} spellcheck="false" placeholder={STRUCTURE_EXAMPLE}></textarea>
				</div>
				{#if inputError}<p class="error" role="alert">{inputError}</p>{/if}
				{#if apiError}<p class="error" role="alert">Rejected — nothing was saved. {apiError}</p>{/if}
				<div class="actions">
					<button type="button" class="btn" disabled={busy || !text.trim()} onclick={() => submitStructure(true)}>
						{busy && !structurePreviewIsCurrent ? 'Checking…' : 'Preview'}
					</button>
					<button type="button" class="btn btn-primary" disabled={busy || !structurePreviewIsCurrent} onclick={() => submitStructure(false)}>
						{busy && structurePreviewIsCurrent ? 'Importing…' : 'Confirm import'}
					</button>
					{#if !structurePreviewIsCurrent && text.trim()}<span class="muted small">Preview first — confirm unlocks after a preview of this exact text.</span>{/if}
				</div>
			</section>

			<section class="card block preview" aria-labelledby="preview-title" aria-live="polite">
				<h2 id="preview-title">Preview</h2>
				{#if !structurePreviewIsCurrent || !structurePreview}
					<p class="muted">Run a preview to see what this file will change.</p>
				{:else}
					{@const r = structurePreview.result}
					<p>
						<strong>{r.courseCreated ? 'New course' : r.courseUpdated ? 'Updates existing course (details changed)' : 'Updates existing course'}</strong>
						<strong>{courseNameFor(r.courseId) ?? r.courseId}</strong>
						<span class="mono muted">{r.courseId}</span> · {r.sectionCount} sections · {r.lessonCount} lessons
					</p>
					<dl>
						<dt>Sections added</dt><dd>{r.sectionsAdded.map((s) => `${s.sectionIndex}. ${s.title}`).join(', ') || '—'}</dd>
						<dt>Sections removed</dt><dd class:danger={r.sectionsRemoved.length > 0}>{r.sectionsRemoved.map((s) => `${s.sectionIndex}. ${s.title}`).join(', ') || '—'}</dd>
						<dt>Lessons created</dt><dd>{r.lessonsCreated.length}</dd>
						<dt>Lessons updated</dt><dd>{r.lessonsUpdated.length}</dd>
						<dt>Unchanged</dt><dd>{r.lessonsUnchanged.length}</dd>
						<dt>Removed from course</dt>
						<dd class:danger={r.lessonsRemovedFromCourse.length > 0}>
							{r.lessonsRemovedFromCourse.length || '—'}
							{#if r.lessonsRemovedFromCourse.length}<span class="hint">Not in the file. The lessons and their translations are kept; they just leave this course.</span>{/if}
						</dd>
					</dl>
					{#if r.lessonsRemovedFromCourse.length}
						<ul class="ids">{#each r.lessonsRemovedFromCourse as id (id)}<li>{lessonLabel(id)}</li>{/each}</ul>
					{/if}
				{/if}
			</section>
		</div>
	{/if}
{:else if filesDone}
	{@const r = filesDone}
	<section class="card block" aria-labelledby="files-done-title">
		<h2 id="files-done-title">Scripts saved for {courseNameFor(r.courseId) ?? r.courseId}</h2>
		<ul class="summary">
			<li>{r.scriptsChanged.length} new or changed · {r.unchanged.length} unchanged</li>
		</ul>
		{#if r.needsReparse.length}
			<div class="warn">
				<strong>{r.needsReparse.length} lesson(s) already split got a new script.</strong> Translation is blocked until they're re-split —
				on the course page (Split scripts, "re-split" ticked) or on each lesson page. Re-splitting deletes their translations and audio:
				<ul>{#each r.needsReparse as id (id)}<li><a href="/courses/{encodeURIComponent(r.courseId)}/lessons/{encodeURIComponent(id)}">{lessonLabel(id)}</a></li>{/each}</ul>
			</div>
		{/if}
		<p class="muted">Next: Translate on the course page — it checks the scripts for typos (if ticked) and parses them first.</p>
		<div class="actions">
			<a class="btn btn-primary" href="/courses/{encodeURIComponent(r.courseId)}">Open course</a>
			<button type="button" class="btn" onclick={() => { filesDone = null; scriptFiles = []; }}>Upload more</button>
		</div>
	</section>
{:else}
	<div class="layout">
		<section class="card block">
			<div class="field">
				<label for="scripts-course">Course</label>
				<select id="scripts-course" bind:value={scriptsCourseId} disabled={!!forCourseId}>
					<option value="">Choose a course…</option>
					{#each data.courses as c (c.id)}<option value={c.id}>{c.courseName} ({c.id})</option>{/each}
				</select>
			</div>
			<div class="field">
				<span>Script files</span>
				<div class="file-row">
					<label class="btn btn-sm file">
						Choose files
						<input type="file" accept=".txt,text/plain" multiple class="visually-hidden" onchange={onScriptFiles} />
					</label>
					<label class="btn btn-sm file">
						Choose folder
						<input type="file" webkitdirectory class="visually-hidden" onchange={onScriptFiles} />
					</label>
					<span class="muted">{scriptFiles.length ? `${scriptFiles.length} file(s)` : 'File name = lesson id, e.g. SWSimPro01_01.txt'}</span>
				</div>
			</div>
			{#if scriptsCourseId && courseForScripts && scriptFiles.length}
				<dl>
					<dt>Match a lesson</dt><dd>{matched.length} of {lessonNames.size} lessons</dd>
					<dt>Not in this course</dt>
					<dd class:danger={unmatched.length > 0}>{unmatched.length ? unmatched.map((f) => f.name).join(', ') : '—'}{#if unmatched.length}<span class="hint">Ignored.</span>{/if}</dd>
					<dt>Lessons without a file</dt><dd>{withoutFile.length ? withoutFile.join(', ') : '—'}</dd>
				</dl>
			{/if}
			{#if apiError}<p class="error" role="alert">Rejected — nothing was saved. {apiError}</p>{/if}
			<div class="actions">
				<button type="button" class="btn" disabled={busy || !matched.length} onclick={() => submitFiles(true)}>
					{busy && !filesPreviewIsCurrent ? 'Checking…' : 'Preview'}
				</button>
				<button type="button" class="btn btn-primary" disabled={busy || !filesPreviewIsCurrent} onclick={() => submitFiles(false)}>
					{busy && filesPreviewIsCurrent ? 'Saving…' : 'Confirm upload'}
				</button>
			</div>
		</section>

		<section class="card block preview" aria-labelledby="files-preview-title" aria-live="polite">
			<h2 id="files-preview-title">Preview</h2>
			{#if !filesPreviewIsCurrent || !filesPreview}
				<p class="muted">Choose the course and its script files, then preview.</p>
			{:else}
				{@const r = filesPreview.result}
				<dl>
					<dt>New or changed</dt><dd>{r.scriptsChanged.length}</dd>
					<dt>Unchanged</dt><dd>{r.unchanged.length}</dd>
				</dl>
				{#if r.needsReparse.length}
					<div class="warn">
						<strong>{r.needsReparse.length} lesson(s) already parsed get a new script:</strong>
						{r.needsReparse.join(', ')}. If they're translated, re-parsing them deletes their translations and audio.
					</div>
				{/if}
			{/if}
		</section>
	</div>
{/if}

<style>
	.sub {
		margin: 4px 0 20px;
		color: var(--color-text-muted);
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
		gap: 24px;
		align-items: start;
	}
	.block {
		padding: 20px;
	}
	h2 {
		margin: 0 0 12px;
		font-size: 16px;
	}
	.modes {
		border: 0;
		padding: 0;
		margin: 0 0 16px;
		max-width: 900px;
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
		gap: 8px;
	}
	.mode {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		padding: 10px 12px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		cursor: pointer;
	}
	.mode:has(input:checked) {
		border-color: var(--color-accent);
		background: var(--color-accent-soft);
	}
	.hint {
		display: block;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-bottom: 16px;
		font-weight: 500;
	}
	select {
		font: inherit;
		min-height: 40px;
		padding: 0 10px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius);
		background: var(--color-surface);
	}
	.file-row {
		display: flex;
		align-items: center;
		gap: 10px;
		font-weight: 400;
	}
	.file {
		position: relative;
	}
	textarea {
		font-family: var(--font-mono);
		font-size: 13px;
		min-height: 320px;
		padding: 12px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius);
		resize: vertical;
		font-weight: 400;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-top: 8px;
	}
	.error {
		margin: 0 0 8px;
		padding: 10px 12px;
		border-radius: var(--radius);
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
	}
	.warn {
		margin: 12px 0;
		padding: 10px 12px;
		border-radius: var(--radius);
		background: var(--color-draft-bg);
		color: var(--color-draft-text);
	}
	.warn ul {
		margin: 6px 0 0;
		padding-left: 18px;
	}
	dl {
		display: grid;
		grid-template-columns: 150px minmax(0, 1fr);
		row-gap: 8px;
		margin: 12px 0 0;
		font-size: 13px;
	}
	dt {
		color: var(--color-text-muted);
	}
	dd {
		margin: 0;
	}
	.danger {
		color: var(--color-danger-text);
		font-weight: 600;
	}
	.ids {
		margin: 8px 0 0;
		padding-left: 18px;
		font-size: 13px;
	}
	.summary {
		margin: 0 0 16px;
		padding-left: 18px;
	}
	.muted {
		color: var(--color-text-muted);
	}
	.small {
		font-size: 12px;
	}
	@media (max-width: 900px) {
		.layout,
		.modes {
			grid-template-columns: 1fr;
		}
	}
	.for-course {
		font-weight: 400;
		color: var(--color-text-muted);
	}
</style>
