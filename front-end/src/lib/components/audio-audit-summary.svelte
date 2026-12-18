<script lang="ts">
	// One language's audit: a one-line verdict, then what's missing, problems and warnings on demand.
	// Missing ("Missing script", "Missing quiz"…) = not done yet — shown neutral, not as errors.
	// Identical findings across lessons are grouped into one line listing the lessons.
	import type { AudioAudit } from '$lib/types/jobs';
	import { missingCount } from '$lib/localization/pipeline';

	interface Props {
		audit: AudioAudit;
		/** e.g. "French" — prefixes the verdict when several audits are listed together. */
		label?: string;
		/** Open the lists instead of collapsing them (e.g. when the reader clicked to see them). */
		open?: boolean;
	}
	let { audit, label, open = false }: Props = $props();

	const fmt = new Intl.NumberFormat();
	const missing = $derived(audit.missing ?? []);
	const missingLessons = $derived(missingCount(audit));

	type Group = { text: string; detail?: string; lessonIds: string[] };
	/** Same text → one line with every lesson it applies to, in first-seen order. */
	function group(items: { lessonId?: string; text: string }[]): Group[] {
		const byText = new Map<string, string[]>();
		for (const i of items) {
			const ids = byText.get(i.text) ?? [];
			if (i.lessonId) ids.push(i.lessonId);
			byText.set(i.text, ids);
		}
		return [...byText].map(([text, lessonIds]) => ({ text, lessonIds }));
	}
	const problems = $derived(group(audit.problems.map((p) => ({ lessonId: p.lessonId, text: p.problem }))));
	const warnings = $derived(group(audit.warnings.map((w) => ({ lessonId: w.lessonId, text: w.warning }))));
	const lessonsWithProblems = $derived(new Set(audit.problems.map((p) => p.lessonId ?? '')).size);
</script>

{#snippet lines(groups: Group[])}
	<ul>
		{#each groups as g (g.text)}
			<li>
				<strong>{g.text}</strong>{#if g.detail}{` — ${g.detail}`}{/if}{#if g.lessonIds.length}{g.lessonIds.length > 1 ? ` — ${g.lessonIds.length} lessons: ` : ' — '}<span class="mono">{g.lessonIds.join(', ')}</span>{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<div class="audit">
	<p class="verdict">
		{#if label}<strong>{label}:</strong>{/if}
		{#if audit.ok}
			<span class="tag ok">Audit passed</span> all {audit.lessons} lessons complete in Box — {fmt.format(audit.totals.clipsInBox)} clips
			for {fmt.format(audit.totals.segments)} segments.
		{:else}
			{#if audit.problems.length}<span class="tag bad">{audit.problems.length} problem(s)</span>{/if}
			{#if missing.length}<span class="tag missing">{missingLessons} missing</span>{/if}
			{audit.lessonsOk} of {audit.lessons} lessons complete · {fmt.format(audit.totals.clipsInBox)} clips in Box for
			{fmt.format(audit.totals.segments)} segments{lessonsWithProblems ? ` · ${lessonsWithProblems} lesson(s) to fix` : ''}.
		{/if}
		<span class="when">Checked {new Date(audit.checkedAt).toLocaleString()}</span>
	</p>
	{#if audit.problems.length}
		<details {open}>
			<summary>{audit.problems.length} problem(s)</summary>
			{@render lines(problems)}
		</details>
	{/if}
	{#if missing.length}
		<details {open}>
			<summary>Missing</summary>
			{@render lines(missing.map((m) => ({ text: m.what, detail: m.detail, lessonIds: m.lessonIds })))}
		</details>
	{/if}
	{#if audit.warnings.length}
		<details>
			<summary>{audit.warnings.length} warning(s)</summary>
			{@render lines(warnings)}
		</details>
	{/if}
</div>

<style>
	.audit {
		font-size: 12px;
		margin-top: 4px;
		white-space: normal;
	}
	.verdict {
		margin: 0;
	}
	.tag {
		font-weight: 600;
		margin-right: 4px;
	}
	.tag.ok {
		color: var(--color-released-text);
	}
	.tag.bad {
		color: var(--color-danger-text);
	}
	.tag.missing {
		color: var(--color-text-secondary);
	}
	.when {
		color: var(--color-text-muted);
		margin-left: 4px;
	}
	details {
		margin-top: 2px;
	}
	ul {
		margin: 2px 0 0;
		padding-left: 18px;
	}
</style>
