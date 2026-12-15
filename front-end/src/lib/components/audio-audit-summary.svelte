<script lang="ts">
	// One language's audio audit: a one-line verdict, then problems and warnings on demand.
	import type { AudioAudit } from '$lib/types/jobs';

	interface Props {
		audit: AudioAudit;
		/** e.g. "French" — prefixes the verdict when several audits are listed together. */
		label?: string;
	}
	let { audit, label }: Props = $props();

	const fmt = new Intl.NumberFormat();
	const lessonsWithProblems = $derived(new Set(audit.problems.map((p) => p.lessonId ?? '')).size);
</script>

<div class="audit" class:ok={audit.ok}>
	<p class="verdict">
		{#if label}<strong>{label}:</strong>{/if}
		{#if audit.ok}
			<span class="tag ok">Audit passed</span> all {audit.lessons} lessons complete in Box — {fmt.format(audit.totals.clipsInBox)} clips
			for {fmt.format(audit.totals.segments)} segments.
		{:else}
			<span class="tag bad">Audit: {audit.problems.length} problem(s)</span>
			{audit.lessonsOk} of {audit.lessons} lessons complete · {fmt.format(audit.totals.clipsInBox)} clips in Box for
			{fmt.format(audit.totals.segments)} segments{lessonsWithProblems ? ` · ${lessonsWithProblems} lesson(s) to fix` : ''}.
		{/if}
		<span class="when">Checked {new Date(audit.checkedAt).toLocaleString()}</span>
	</p>
	{#if audit.problems.length}
		<details>
			<summary>{audit.problems.length} problem(s)</summary>
			<ul>{#each audit.problems as p, i (i)}<li>{#if p.lessonId}<span class="mono">{p.lessonId}</span>{': '}{/if}{p.problem}</li>{/each}</ul>
		</details>
	{/if}
	{#if audit.warnings.length}
		<details>
			<summary>{audit.warnings.length} warning(s)</summary>
			<ul>{#each audit.warnings as w, i (i)}<li>{#if w.lessonId}<span class="mono">{w.lessonId}</span>{': '}{/if}{w.warning}</li>{/each}</ul>
		</details>
	{/if}
</div>

<style>
	.audit {
		font-size: 12px;
		margin-top: 4px;
	}
	.verdict {
		margin: 0;
	}
	.tag {
		font-weight: 600;
	}
	.tag.ok {
		color: var(--color-released-text);
	}
	.tag.bad {
		color: var(--color-danger-text);
	}
	.when {
		color: var(--color-text-muted);
		margin-left: 4px;
	}
	details {
		margin-top: 2px;
	}
</style>
