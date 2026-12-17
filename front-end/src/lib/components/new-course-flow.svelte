<script lang="ts">
	// New course in two steps. 1 Details: the course row, Box folder required.
	// 2 Structure, once the course exists: from its monday.com board or a JSON
	// file — both go to the import page's preview (dry run) and confirm, then the
	// course page — or "Later" straight to the course page.
	import { invalidateAll } from '$app/navigation';
	import CourseDetailsForm from '$lib/components/course-details-form.svelte';
	import type { CourseDetails } from '$lib/types/catalog';

	interface Props {
		/** Cancel on step 1 (nothing was created). */
		oncancel: () => void;
		/** Prefix for element ids, so the flow can sit in a dialog and a page without clashes. */
		idPrefix?: string;
	}
	let { oncancel, idPrefix = 'nc' }: Props = $props();

	let created = $state<CourseDetails | null>(null);
	let source = $state<'monday' | 'json'>('json');

	async function saved(course: CourseDetails) {
		created = course;
		source = course.mondayBoardId ? 'monday' : 'json';
		await invalidateAll();
	}

	const enc = encodeURIComponent;
	const courseHref = $derived(created ? `/courses/${enc(created.id)}` : '/courses');
	const previewHref = $derived(
		created ? `/courses/import?courseId=${enc(created.id)}${source === 'monday' ? '&mode=monday' : ''}` : '/courses'
	);
	/** A structure file for this course to start from: its id and name, one section, one lesson. */
	const sampleHref = $derived.by(() => {
		if (!created) return '';
		const sample = {
			id: created.id,
			courseName: created.courseName,
			sections: [
				{
					sectionIndex: 1,
					title: 'Introduction',
					lessons: [{ id: `${created.id}01_01`, lessonName: 'First lesson', description: 'What the learner gets from it.', tags: [] }]
				}
			]
		};
		return `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(sample, null, 2))}`;
	});
</script>

<ol class="steps" aria-label="New course steps">
	<li aria-current={created ? undefined : 'step'} class:done={!!created}>1 Details</li>
	<li aria-current={created ? 'step' : undefined}>2 Structure</li>
</ol>

{#if !created}
	<CourseDetailsForm requireBoxFolder onsaved={saved} {oncancel} />
{:else}
	<section class="structure" aria-labelledby="{idPrefix}-structure-title">
		<p class="created" role="status"><strong>{created.courseName}</strong> created (<span class="mono">{created.id}</span>).</p>
		<h3 id="{idPrefix}-structure-title">Add sections and lessons</h3>
		<fieldset>
			<legend class="visually-hidden">Where the structure comes from</legend>
			<label class="option" class:disabled={!created.mondayBoardId}>
				<input type="radio" name="{idPrefix}-source" value="monday" bind:group={source} disabled={!created.mondayBoardId} />
				<span>
					<strong>From monday.com</strong>
					<span class="hint">{created.mondayBoardId ? `Read the board ${created.mondayBoardId}.` : 'No board given — edit the course to add one.'}</span>
				</span>
			</label>
			<label class="option">
				<input type="radio" name="{idPrefix}-source" value="json" bind:group={source} />
				<span>
					<strong>Upload JSON</strong>
					<span class="hint">Course, sections and lessons — names and descriptions only.
						<a href={sampleHref} download="{created.id}-structure.json">Download a sample for this course</a>.</span
					>
				</span>
			</label>
		</fieldset>
		<p class="hint">The import shows a preview first; nothing changes until you confirm.</p>
		<div class="actions">
			<a class="btn btn-primary" href={previewHref}>Preview import</a>
			<a class="btn" href={courseHref}>Later</a>
		</div>
	</section>
{/if}

<style>
	.steps {
		list-style: none;
		display: flex;
		gap: 16px;
		margin: 0 0 16px;
		padding: 0;
		font-size: 13px;
		color: var(--color-text-muted);
	}
	.steps [aria-current='step'] {
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.steps .done {
		color: var(--color-released-text);
	}
	.structure {
		max-width: 640px;
	}
	.created {
		margin: 0 0 12px;
		padding: 10px 12px;
		border-radius: var(--radius);
		background: var(--color-released-bg);
		color: var(--color-released-text);
	}
	h3 {
		margin: 0 0 8px;
		font-size: 15px;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.option {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		padding: 12px;
		min-height: 44px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		cursor: pointer;
	}
	.option:has(input:checked) {
		border-color: var(--color-accent);
		background: var(--color-accent-soft);
	}
	.option.disabled {
		cursor: not-allowed;
		opacity: 0.7;
	}
	.option input {
		width: 20px;
		height: 20px;
		margin-top: 2px;
	}
	.option span {
		display: flex;
		flex-direction: column;
	}
	.hint {
		font-size: 12px;
		color: var(--color-text-muted);
		margin: 8px 0 0;
	}
	.option .hint {
		margin: 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 12px;
	}
	.actions .btn {
		min-height: 44px;
	}
</style>
