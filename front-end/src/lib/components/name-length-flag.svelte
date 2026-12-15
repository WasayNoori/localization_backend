<script lang="ts">
	// Badge shown next to a lesson or section name that is too long for a website tile.
	import { TILE_NAME_MAX_CHARS, charCount } from '$lib/config/limits';

	let { text }: { text: string | null | undefined } = $props();
	const count = $derived(text ? charCount(text) : 0);
</script>

{#if count > TILE_NAME_MAX_CHARS}
	<span class="too-long" title="Longer than {TILE_NAME_MAX_CHARS} characters, so the website tile shrinks the font. Shorten it with Edit."
		>{count} / {TILE_NAME_MAX_CHARS}</span
	>
{/if}

<style>
	.too-long {
		display: inline-block;
		margin-left: 6px;
		padding: 0 6px;
		border: 1px solid currentColor;
		border-radius: 999px;
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
		font-size: 11px;
		font-weight: 600;
		line-height: 18px;
		white-space: nowrap;
		vertical-align: middle;
	}
</style>
