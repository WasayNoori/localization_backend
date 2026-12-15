<script lang="ts">
	// Parses never-parsed lessons one at a time (interim exception — see
	// src/lib/localization/parse-lessons.ts), with progress and per-lesson
	// failures. Never re-parses: only ids passed in, which callers take from
	// unparsedLessonIds().
	import { parseLessons, type ParseLessonsOutcome } from '../localization/parse-lessons';
	import SplitTypeSelect from './split-type-select.svelte';
	import type { SplitType } from '../types/catalog';

	interface Props {
		lessonIds: string[];
		nameOf: (lessonId: string) => string;
		/** Called after the run so the caller can reload. */
		onfinished: () => void;
	}

	let { lessonIds, nameOf, onfinished }: Props = $props();

	let running = $state(false);
	let progress = $state<{ done: number; total: number; current: string } | null>(null);
	let outcome = $state<ParseLessonsOutcome | null>(null);
	let splitType = $state<SplitType | ''>('segment');

	async function run() {
		running = true;
		outcome = null;
		outcome = await parseLessons([...lessonIds], (done, total, current) => (progress = { done, total, current }), splitType || 'segment');
		running = false;
		progress = null;
		onfinished();
	}
</script>

{#if running && progress}
	<div class="panel" role="status">
		<strong>Parsing {Math.min(progress.done + 1, progress.total)} of {progress.total}</strong>
		{#if progress.current}<span class="muted"> — {nameOf(progress.current)}</span>{/if}
		<div class="bar"><div style:width="{(progress.done / progress.total) * 100}%"></div></div>
	</div>
{:else if outcome}
	<div class="panel" class:partial={outcome.errors.length > 0} role="status">
		<strong>
			{outcome.parsed.length} lesson(s) parsed{outcome.errors.length ? `, ${outcome.errors.length} failed` : ''}
		</strong>
		{#if outcome.errors.length}
			<ul>
				{#each outcome.errors as e (e.lessonId)}<li>{nameOf(e.lessonId)}: {e.error}</li>{/each}
			</ul>
		{/if}
		{#if lessonIds.length > 0}
			<button type="button" class="btn btn-sm" onclick={run}>Retry {lessonIds.length} remaining</button>
		{/if}
	</div>
{:else if lessonIds.length > 0}
	<div class="panel">
		<span>{lessonIds.length} lesson(s) have a script but no segments yet.</span>
		<SplitTypeSelect bind:value={splitType} />
		<button type="button" class="btn btn-sm btn-primary" onclick={run}>Parse {lessonIds.length} lesson(s)</button>
	</div>
{/if}

<style>
	.panel {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding: 12px 16px;
		margin-bottom: 16px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}
	.partial {
		background: var(--color-draft-bg);
		border-color: #f0c98a;
	}
	.muted {
		color: var(--color-text-muted);
	}
	.bar {
		flex-basis: 100%;
		height: 6px;
		background: var(--color-border-subtle);
		border-radius: 3px;
		overflow: hidden;
	}
	.bar > div {
		height: 6px;
		background: var(--color-accent);
		transition: width 0.2s;
	}
	ul {
		flex-basis: 100%;
		margin: 0;
		padding-left: 18px;
		font-size: 13px;
	}
</style>
