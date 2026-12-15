<script lang="ts">
	// Monday outline module (detachable): import the course's sections and lessons from its Monday board.
	// Preview first (dry run), then Confirm — the same structure import as the JSON one.
	import { invalidateAll } from '$app/navigation';
	import { untrack } from 'svelte';
	import { getCourse } from '$lib/api/courses';
	import { importOutlineFromMonday } from './api';
	import type { MondayOutlineImportResult } from './types';

	interface Props {
		courseId: string;
	}
	let { courseId }: Props = $props();

	let course = $state<{ courseName: string; mondayBoardId: string | null } | null>(null);
	untrack(() =>
		getCourse(courseId)
			.then((c) => (course = c))
			.catch((err) => (error = `Couldn't load the course: ${err instanceof Error ? err.message : err}`))
	);
	const courseName = $derived(course?.courseName ?? courseId);
	const mondayBoardId = $derived(course?.mondayBoardId ?? null);

	let busy = $state(false);
	let error = $state<string | null>(null);
	let preview = $state<MondayOutlineImportResult | null>(null);
	let done = $state<MondayOutlineImportResult | null>(null);
	const courseHref = $derived(`/courses/${encodeURIComponent(courseId)}`);

	async function run(dryRun: boolean) {
		busy = true;
		error = null;
		try {
			const result = await importOutlineFromMonday(courseId, { dryRun });
			if (dryRun) preview = result;
			else {
				done = result;
				preview = null;
				await invalidateAll();
			}
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}
</script>

{#if !course}
	<section class="card block">
		{#if error}<p class="error" role="alert">{error}</p>{:else}<p class="muted">Loading the course…</p>{/if}
	</section>
{:else if !mondayBoardId}
	<section class="card block">
		<p class="warn">This course has no Monday board yet — <a href="{courseHref}/edit">set it on Edit details</a>, then come back.</p>
	</section>
{:else if done}
	<section class="card block" aria-labelledby="mo-done">
		<h2 id="mo-done">Imported from Monday</h2>
		<p>
			{done.sectionCount} sections · {done.lessonCount} lessons — {done.lessonsCreated.length} created · {done.lessonsUpdated.length} updated ·
			{done.lessonsUnchanged.length} unchanged{#if done.lessonsRemovedFromCourse.length} · {done.lessonsRemovedFromCourse.length} removed from the course{/if}
		</p>
		<p class="muted">Next: upload the script files, then Translate on the course page.</p>
		<div class="actions">
			<a class="btn btn-primary" href={courseHref}>Open course</a>
			<a class="btn" href="/courses/import?courseId={encodeURIComponent(courseId)}&mode=files" data-sveltekit-reload>Upload script files</a>
		</div>
	</section>
{:else}
	<div class="layout">
		<section class="card block">
			<p>
				Reads <b>{courseName}</b>'s Monday board (<a href="https://hawkridgesys.monday.com/boards/{mondayBoardId}" target="_blank" rel="noreferrer"
					>{mondayBoardId}</a
				>): groups named <span class="mono">Section N - Title</span> become sections, their items lessons — Lesson Name, Lesson Description
				and Lesson Level Tags. Other groups (Quiz Questions…) are ignored. Course name, description and status stay as they are; scripts aren't
				touched.
			</p>
			<p class="hint">
				Lesson ids: an existing lesson that matches ignoring case keeps its id; otherwise an id starting with the course id gets the course id's
				casing; anything else is kept as Monday has it and listed in the preview.
			</p>
			{#if error}<p class="error" role="alert">Nothing was saved. {error}</p>{/if}
			<div class="actions">
				<button type="button" class="btn" disabled={busy} onclick={() => run(true)}>{busy && !preview ? 'Reading board…' : 'Preview'}</button>
				<button type="button" class="btn btn-primary" disabled={busy || !preview} onclick={() => run(false)}>
					{busy && preview ? 'Importing…' : 'Confirm import'}
				</button>
				{#if !preview}<span class="muted small">Preview first — Monday is read again on Confirm.</span>{/if}
			</div>
		</section>

		<section class="card block preview" aria-labelledby="mo-preview" aria-live="polite">
			<h2 id="mo-preview">Preview</h2>
			{#if !preview}
				<p class="muted">Run a preview to see what the board will change.</p>
			{:else}
				{@const r = preview}
				{@const m = r.monday}
				<p><strong>{m.board}</strong> · {r.sectionCount} sections · {r.lessonCount} lessons</p>
				<dl>
					<dt>Sections added</dt><dd>{r.sectionsAdded.map((s) => `${s.sectionIndex}. ${s.title}`).join(', ') || '—'}</dd>
					<dt>Sections removed</dt><dd class:danger={r.sectionsRemoved.length > 0}>{r.sectionsRemoved.map((s) => `${s.sectionIndex}. ${s.title}`).join(', ') || '—'}</dd>
					<dt>Lessons created</dt><dd>{r.lessonsCreated.length}</dd>
					<dt>Lessons updated</dt><dd>{r.lessonsUpdated.length}</dd>
					<dt>Unchanged</dt><dd>{r.lessonsUnchanged.length}</dd>
					<dt>Removed from course</dt>
					<dd class:danger={r.lessonsRemovedFromCourse.length > 0}>
						{r.lessonsRemovedFromCourse.length ? r.lessonsRemovedFromCourse.join(', ') : '—'}
						{#if r.lessonsRemovedFromCourse.length}<span class="hint">Not on the board. Kept with their translations and audio; they just leave this course.</span>{/if}
					</dd>
				</dl>
				{#if m.idsNotMatchingCourse.length || m.skippedItems.length}
					<div class="warn">
						{#if m.idsNotMatchingCourse.length}
							<p><strong>{m.idsNotMatchingCourse.length} lesson id(s) don't start with {courseId}</strong> — kept as on Monday: {m.idsNotMatchingCourse.join(', ')}</p>
						{/if}
						{#if m.skippedItems.length}
							<p><strong>Skipped:</strong> {m.skippedItems.map((i) => `${i.name} (${i.reason})`).join(', ')}</p>
						{/if}
					</div>
				{/if}
				{#if m.idChanges.length}
					<details>
						<summary>{m.idChanges.length} lesson id(s) take a different casing than on Monday</summary>
						<ul class="ids">{#each m.idChanges as c (c.monday)}<li><span class="mono">{c.monday}</span> → <span class="mono">{c.lessonId}</span> <span class="hint inline">({c.reason})</span></li>{/each}</ul>
					</details>
				{/if}
				{#if m.skippedGroups.length}<p class="hint">Ignored groups: {m.skippedGroups.join(', ')}</p>{/if}
			{/if}
		</section>
	</div>
{/if}

<style>
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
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
	p {
		margin: 0 0 10px;
	}
	.hint {
		display: block;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.hint.inline {
		display: inline;
	}
	.muted {
		color: var(--color-text-muted);
	}
	.small {
		font-size: 12px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-top: 8px;
	}
	.error {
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
	.warn p:last-child {
		margin: 0;
	}
	dl {
		display: grid;
		grid-template-columns: 150px minmax(0, 1fr);
		row-gap: 8px;
		margin: 12px 0;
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
	details {
		font-size: 13px;
	}
	.ids {
		margin: 6px 0 0;
		padding-left: 18px;
	}
</style>
