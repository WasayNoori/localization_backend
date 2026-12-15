<script lang="ts">
	// Ambiguous terms found in one segment, with the meaning decided for each (by Claude or a person).
	// Changing one saves a person's decision; it applies the next time the segment is translated.
	import type { AmbiguousTerm, SegmentTermDecision, TermOutcome } from '$lib/types/terms';

	interface Props {
		decisions: SegmentTermDecision[];
		terms: Map<string, AmbiguousTerm>;
		/** Current target language, to show the translation each meaning gives. */
		language: string;
		disabled: boolean;
		onchange: (decision: SegmentTermDecision, outcome: TermOutcome, senseId: string | null) => void;
	}
	let { decisions, terms, language, disabled, onchange }: Props = $props();

	const valueOf = (d: SegmentTermDecision) => (d.outcome === 'sense' ? d.senseId! : d.outcome);
	function pick(d: SegmentTermDecision, value: string) {
		if (value === 'other' || value === 'unclear') onchange(d, value, null);
		else onchange(d, 'sense', value);
	}
	const title = (d: SegmentTermDecision) =>
		d.outcome === 'unchecked'
			? 'Not checked yet — the next translation checks it'
			: [`Decided by ${d.decidedBy === 'person' ? 'you' : 'Claude'}`, d.note].filter(Boolean).join(' — ');
</script>

{#if decisions.length}
	<ul class="terms" aria-label="Ambiguous terms in this segment">
		{#each decisions as d (d.termId)}
			{@const term = terms.get(d.termId)}
			<li class="chip {d.outcome}" class:person={d.decidedBy === 'person'} title={title(d)}>
				<span class="word">{d.term}</span>
				<select value={valueOf(d)} {disabled} onchange={(e) => pick(d, e.currentTarget.value)} aria-label="Meaning of {d.term}">
					{#if d.outcome === 'unchecked'}<option value="unchecked" disabled>not checked</option>{/if}
					{#each term?.senses ?? [] as s (s.id)}
						<option value={s.id}>{s.meaning}{s.translations[language] ? ` → ${s.translations[language]}` : ''}</option>
					{/each}
					<option value="other">other meaning — DeepL decides</option>
					<option value="unclear">unclear — DeepL decides</option>
				</select>
				{#if d.decidedBy === 'person'}<span class="by">you</span>{/if}
			</li>
		{/each}
	</ul>
{/if}

<style>
	.terms {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 1px 2px 1px 8px;
		border: 1px solid var(--color-border);
		border-radius: 999px;
		font-size: 12px;
		background: var(--color-surface);
	}
	.chip.unclear,
	.chip.unchecked {
		border-color: var(--color-draft-text);
		color: var(--color-draft-text);
	}
	.word {
		font-weight: 600;
	}
	select {
		font: inherit;
		font-size: 12px;
		border: none;
		background: transparent;
		color: inherit;
		field-sizing: content;
		max-width: 100%;
	}
	.by {
		font-size: 10px;
		font-weight: 600;
		color: var(--color-text-muted);
		padding-right: 6px;
	}
</style>
