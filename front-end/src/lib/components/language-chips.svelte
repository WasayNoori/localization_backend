<script lang="ts">
	import { TARGET_LANGUAGES } from '../config/languages';
	import { audioPercent } from '../localization/coverage';
	import type { LanguageCoverage } from '../types/catalog';

	let { coverage, segmentCount }: { coverage: LanguageCoverage[]; segmentCount: number } = $props();

	const chips = $derived(
		TARGET_LANGUAGES.map((l) => {
			const pct = audioPercent(coverage, l.code, segmentCount);
			return {
				label: l.label,
				name: l.name,
				pct,
				text: pct === 100 ? '✓' : pct === 0 ? '–' : `${pct}%`,
				level: pct === 100 ? 'full' : pct === 0 ? 'none' : 'part'
			};
		})
	);
</script>

<ul class="chips" aria-label="Audio ready per language">
	{#each chips as chip (chip.label)}
		<li class="chip {chip.level}" title="{chip.name}: {chip.pct}% audio ready">
			{chip.label} {chip.text}
		</li>
	{/each}
</ul>

<style>
	.chips {
		display: flex;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.chip {
		font-family: var(--font-mono);
		font-size: 12px;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		white-space: nowrap;
	}
	.full {
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
	}
	.part {
		background: var(--color-neutral-bg);
		color: var(--color-text-secondary);
	}
	.none {
		background: var(--color-surface);
		color: var(--color-text-muted);
		border: 1px dashed #a9b1bb;
	}
</style>
