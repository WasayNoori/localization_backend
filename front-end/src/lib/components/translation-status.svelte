<script lang="ts">
	// Status line under a localized name/description: not translated yet,
	// English changed since translation, Claude's flag (with the English,
	// since judging a flag needs the original) or "corrected by hand", plus
	// the Edit button when `onedit` is given. Renders nothing for 'en'.
	import type { ScaffoldingReview } from '../types/catalog';

	interface Props {
		language: string;
		english: string;
		translated: boolean;
		stale?: boolean;
		review?: ScaffoldingReview | null;
		/** Shown when not translated. Omit to show nothing. */
		missingLabel?: string;
		/** Opens the correction form; no button when omitted or not translated. */
		onedit?: () => void;
		/** Opens the correction form prefilled with Claude's suggested fix. */
		onsuggest?: (suggestion: Record<string, string>) => void;
	}
	let { language, english, translated, stale = false, review = null, missingLabel, onedit, onsuggest }: Props = $props();
	const FIELD_LABEL: Record<string, string> = { courseName: 'Name', lessonName: 'Name', title: 'Title', description: 'Description' };
	const suggestion = $derived(review?.suggestion && Object.keys(review.suggestion).length ? review.suggestion : null);
	const SOURCE_LABEL = { deepl: "DeepL retry with Claude's instruction — passed Claude's check", claude: "Claude's wording" } as const;
	const sources = $derived(suggestion ? [...new Set(Object.values(suggestion).map((s) => s.source))] : []);
	const useSuggestion = (event: MouseEvent) => {
		event.preventDefault();
		if (suggestion) onsuggest?.(Object.fromEntries(Object.entries(suggestion).map(([field, s]) => [field, s.text])));
	};
	const flagged = $derived(review?.status === 'flagged');
	// preventDefault: inside a <summary> a click would also toggle the section.
	const open = (event: MouseEvent) => {
		event.preventDefault();
		onedit?.();
	};
</script>

{#if language !== 'en'}
	{#if !translated}
		{#if missingLabel}<span class="status missing">{missingLabel}</span>{/if}
	{:else}
		{#if stale}<span class="status stale">English changed since translation — re-translate</span>{/if}
		{#if flagged}
			<span class="status flag" role="note">
				<strong>Flagged by Claude:</strong>
				{review?.note}
				<span class="english">English: {english}</span>
				{#if suggestion}
					<span class="suggestion" lang={language}>
						<strong>Suggested fix</strong> <span class="source">({sources.map((s) => SOURCE_LABEL[s]).join(' / ')}):</span>
						{#each Object.entries(suggestion) as [field, s] (field)}
							<span class="suggested">{#if Object.keys(suggestion).length > 1}{FIELD_LABEL[field] ?? field}: {/if}{s.text}</span>
						{/each}
					</span>
				{/if}
				{#if suggestion && onsuggest}<button type="button" class="btn btn-sm fix" onclick={useSuggestion}>Use suggestion…</button>{/if}
				{#if onedit}<button type="button" class="btn btn-sm fix" onclick={open}>{suggestion ? 'Fix it myself' : 'Fix translation'}</button>{/if}
			</span>
		{:else}
			{#if review?.edited && !stale}<span class="status edited">Corrected by hand</span>{/if}
			{#if onedit}<button type="button" class="edit" onclick={open}>Edit translation</button>{/if}
		{/if}
	{/if}
{/if}

<style>
	.status {
		display: block;
		font-size: 12px;
		font-weight: 400;
	}
	.missing {
		color: var(--color-text-muted);
	}
	.stale {
		color: var(--color-draft-text);
	}
	.flag {
		padding: 4px 8px;
		margin: 2px 0;
		border-radius: var(--radius-sm);
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
	}
	.suggestion {
		display: block;
		margin-top: 4px;
		color: var(--color-text);
	}
	.suggested {
		display: block;
	}
	.source {
		color: var(--color-text-muted);
	}
	.english {
		display: block;
		color: var(--color-text-muted);
	}
	.edited {
		color: var(--color-released-text);
	}
	.fix {
		margin-top: 4px;
	}
	.edit {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-size: 12px;
		font-weight: 400;
		color: var(--color-accent-text);
		text-decoration: underline;
		cursor: pointer;
	}
</style>
