<script lang="ts">
	// A catalog name/description in the selected language: the translation
	// when there is one (English on hover), otherwise the English, muted.
	// Status (missing / stale / Claude's flag) is translation-status.svelte.

	interface Props {
		english: string;
		/** null/undefined = not translated yet. Ignored when language is 'en'. */
		translation: string | null | undefined;
		language: string;
	}
	let { english, translation, language }: Props = $props();
</script>

{#if language === 'en'}{english}{:else if translation}<span lang={language} title="English: {english}"
		>{translation}</span
	>{:else}<span class="untranslated" title="Not translated yet — showing English">{english}</span>{/if}

<style>
	.untranslated {
		color: var(--color-text-muted);
		font-style: italic;
	}
</style>
