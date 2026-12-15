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
	}
	let { language, english, translated, stale = false, review = null, missingLabel, onedit }: Props = $props();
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
				{#if onedit}<button type="button" class="btn btn-sm fix" onclick={open}>Fix translation</button>{/if}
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
