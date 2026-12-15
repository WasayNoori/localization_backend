<script lang="ts">
	// How a lesson's script is split: segments (sentences packed into ~85–250
	// characters) or one segment per sentence (tighter video sync).
	// `allowKeep` adds "as parsed" — each lesson keeps the split it has.
	import type { SplitType } from '$lib/types/catalog';

	interface Props {
		value: SplitType | '';
		allowKeep?: boolean;
		disabled?: boolean;
		label?: string;
	}
	let { value = $bindable(), allowKeep = false, disabled = false, label = 'Split into' }: Props = $props();
</script>

<label class="split" title="Segments pack sentences into ~85–250 characters; Sentences gives one segment per sentence (closer video sync, more clips).">
	<span>{label}</span>
	<select bind:value {disabled}>
		{#if allowKeep}<option value="">As parsed (new: segments)</option>{/if}
		<option value="segment">Segments</option>
		<option value="sentence">Sentences</option>
	</select>
</label>

<style>
	.split {
		display: inline-flex;
		flex-direction: column;
		gap: 2px;
		font-size: 12px;
		font-weight: 600;
	}
	select {
		font: inherit;
		font-size: 13px;
		font-weight: 400;
		padding: 4px 6px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}
</style>
