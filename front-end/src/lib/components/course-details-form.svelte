<script lang="ts">
	// Course-level details (create or edit): id, name, description, status,
	// Box folder. Sections and lessons come in through the JSON import.
	import { untrack } from 'svelte';
	import { createCourse, updateCourseDetails } from '$lib/api/courses';
	import type { CourseDetails, CourseDetailsInput, CourseStatus, CourseStructure } from '$lib/types/catalog';

	interface Props {
		/** The course being edited; omit to create a new one. */
		course?: Pick<CourseStructure, 'id' | 'courseName' | 'description' | 'status' | 'boxFolderId' | 'mondayBoardId'>;
		onsaved: (saved: CourseDetails) => void;
		oncancel: () => void;
		/** The Box folder must be filled in (new courses: everything is written there). */
		requireBoxFolder?: boolean;
	}
	let { course, onsaved, oncancel, requireBoxFolder = false }: Props = $props();

	const editing = untrack(() => course !== undefined);
	const initial = untrack(() => ({
		id: course?.id ?? '',
		courseName: course?.courseName ?? '',
		description: course?.description ?? '',
		status: (course?.status ?? '') as CourseStatus | '',
		boxFolderId: course?.boxFolderId ?? '',
		mondayBoardId: course?.mondayBoardId ?? ''
	}));
	let form = $state({ ...initial });
	let saving = $state(false);
	let error = $state<string | null>(null);

	const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
	/** Accepts a bare id or a pasted Box URL (…/folder/123456789). */
	const folderIdOf = (value: string) => value.trim().match(/\/folder\/(\d+)/)?.[1] ?? value.trim();
	/** Accepts a bare id or a pasted monday.com board URL (…/boards/8929465402). */
	const boardIdOf = (value: string) => value.trim().match(/\/boards\/(\d+)/)?.[1] ?? value.trim();

	const idError = $derived(!editing && form.id.trim() && !ID_PATTERN.test(form.id.trim()) ? 'Letters, digits, "-" and "_" only — no spaces.' : null);
	const folderError = $derived(folderIdOf(form.boxFolderId) && !/^\d+$/.test(folderIdOf(form.boxFolderId)) ? 'A Box folder id is a number — or paste the folder’s Box link.' : null);
	const boardError = $derived(boardIdOf(form.mondayBoardId) && !/^\d+$/.test(boardIdOf(form.mondayBoardId)) ? 'A Monday board id is a number — or paste the board’s link.' : null);
	const valid = $derived(
		!idError &&
			!folderError &&
			!boardError &&
			form.courseName.trim() !== '' &&
			(editing || form.id.trim() !== '') &&
			(!requireBoxFolder || folderIdOf(form.boxFolderId) !== '')
	);
	const dirty = $derived(JSON.stringify(form) !== JSON.stringify(initial));

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!valid) return;
		saving = true;
		error = null;
		const details: CourseDetailsInput = {
			courseName: form.courseName.trim(),
			description: form.description.trim(),
			boxFolderId: folderIdOf(form.boxFolderId),
			mondayBoardId: boardIdOf(form.mondayBoardId),
			...(form.status ? { status: form.status } : {})
		};
		try {
			if (editing) {
				// Send only what changed, so an untouched field is never rewritten.
				const changed = Object.fromEntries(
					Object.entries(details).filter(([k, v]) => v !== (k === 'boxFolderId' ? folderIdOf(initial.boxFolderId) : k === 'mondayBoardId' ? boardIdOf(initial.mondayBoardId) : String(initial[k as keyof typeof initial] ?? '').trim()))
				) as CourseDetailsInput;
				onsaved(await updateCourseDetails(initial.id, changed));
			} else {
				onsaved(await createCourse({ ...details, id: form.id.trim(), courseName: form.courseName.trim() }));
			}
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			saving = false;
		}
	}
</script>

<form class="card" onsubmit={save} novalidate>
	<div class="field">
		<label for="cd-id">Course ID</label>
		{#if editing}
			<p id="cd-id" class="mono fixed">{form.id}</p>
			<p class="hint">Fixed: lesson ids, files and folders are named from it.</p>
		{:else}
			<input id="cd-id" class="mono" bind:value={form.id} placeholder="e.g. SWSimPro" autocomplete="off" spellcheck="false" aria-invalid={idError ? 'true' : undefined} aria-describedby="cd-id-hint" />
			<p id="cd-id-hint" class="hint {idError ? 'error' : ''}">
				{idError ?? 'Also the lesson-id prefix: SWSimPro → lessons SWSimPro01_01, SWSimPro01_02… Can’t be changed later.'}
			</p>
		{/if}
	</div>

	<div class="field">
		<label for="cd-status">Status</label>
		<select id="cd-status" bind:value={form.status}>
			<option value="" disabled={editing && initial.status !== ''}>Not set</option>
			<option value="Draft">Draft</option>
			<option value="Released">Released</option>
		</select>
	</div>

	<div class="field">
		<label for="cd-name">Course name</label>
		<input id="cd-name" bind:value={form.courseName} placeholder="e.g. SOLIDWORKS Simulation Professional" />
	</div>

	<div class="field">
		<label for="cd-desc">Description</label>
		<textarea id="cd-desc" rows="4" bind:value={form.description} placeholder="Learner-facing course description (translated with the scaffolding)"></textarea>
	</div>

	<div class="field">
		<label for="cd-box">Box folder{#if requireBoxFolder} <span class="req">(required)</span>{/if}</label>
		<input id="cd-box" class="mono" bind:value={form.boxFolderId} required={requireBoxFolder} placeholder="Folder id or Box link" autocomplete="off" spellcheck="false" aria-invalid={folderError ? 'true' : undefined} aria-describedby="cd-box-hint" />
		<p id="cd-box-hint" class="hint {folderError ? 'error' : ''}">
			{#if folderError}{folderError}{:else}
				The course’s top-level folder. Audio and segments go under it as <span class="mono">FR / 25Sim01_01 / French Clips</span>.
				Paste the folder’s link (app.box.com/folder/<b>123456789</b>) or just the number.
			{/if}
		</p>
	</div>

	<div class="field">
		<label for="cd-monday">monday.com board <span class="req">(optional)</span></label>
		<input id="cd-monday" class="mono" bind:value={form.mondayBoardId} placeholder="Board id or Monday link" autocomplete="off" spellcheck="false" aria-invalid={boardError ? 'true' : undefined} aria-describedby="cd-monday-hint" />
		<p id="cd-monday-hint" class="hint {boardError ? 'error' : ''}">
			{#if boardError}{boardError}{:else}
				The course’s monday.com board — where its quiz questions are read from. Paste the board’s link (…/boards/<b>8929465402</b>) or just the number.
			{/if}
		</p>
	</div>

	{#if error}<p class="msg error" role="alert">{error}</p>{/if}

	<div class="actions">
		<button type="submit" class="btn btn-primary" disabled={saving || !valid || (editing && !dirty)}>
			{saving ? 'Saving…' : editing ? 'Save changes' : 'Create course'}
		</button>
		<button type="button" class="btn" onclick={oncancel} disabled={saving}>Cancel</button>
	</div>
</form>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: 14px;
		max-width: 640px;
		padding: 20px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md, 8px);
		background: var(--color-surface);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	label {
		font-size: 13px;
		font-weight: 600;
	}
	input,
	select,
	textarea {
		font: inherit;
		font-size: 14px;
		padding: 7px 9px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		width: 100%;
		box-sizing: border-box;
	}
	input[aria-invalid='true'] {
		border-color: var(--color-danger-text);
	}
	.req {
		font-weight: 400;
		color: var(--color-text-muted);
	}
	input,
	select {
		min-height: 44px;
	}
	.fixed {
		margin: 0;
		font-size: 15px;
	}
	.hint {
		margin: 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.hint.error,
	.msg.error {
		color: var(--color-danger-text);
	}
	.msg {
		margin: 0;
		font-size: 13px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.actions .btn {
		min-height: 44px;
	}
</style>
