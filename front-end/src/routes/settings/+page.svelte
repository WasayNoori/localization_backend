<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import VoiceSettingsCard from '$lib/components/voice-settings-card.svelte';
	import { SOURCE_LANGUAGE, TARGET_LANGUAGES } from '$lib/config/languages';
	import type { LanguageVoiceSettings } from '$lib/types/voice-settings';

	let { data } = $props();
	const languages = [SOURCE_LANGUAGE, ...TARGET_LANGUAGES];
	const settingsFor = (code: string) => data.settings.find((s: LanguageVoiceSettings) => s.targetLanguage === code) ?? null;
	const missing = $derived(languages.filter((l) => !settingsFor(l.code)));
</script>

<svelte:head><title>Settings · Localization</title></svelte:head>

<h1 class="page-title">Settings</h1>
<p class="intro">
	Voice for each language's audio (ElevenLabs). Every lesson in a language uses that language's settings. Changes apply to
	audio generated afterwards — clips already made keep the voice they were made with.
</p>

{#if missing.length}
	<p class="warn" role="status">
		No voice yet for {missing.map((l) => l.label).join(', ')} — audio can't be generated in {missing.length === 1 ? 'that language' : 'those languages'} until one is picked.
	</p>
{/if}
{#if !data.options.ok}
	<p class="warn" role="status">
		Couldn't load the voice list from ElevenLabs ({data.options.error}). You can still type a voice ID.
	</p>
{/if}

<h2 class="section-heading">Voices</h2>
<div class="cards">
	{#each languages as language (language.code)}
		<VoiceSettingsCard
			{language}
			current={settingsFor(language.code)}
			voices={data.options.ok ? data.options.voices : []}
			models={data.options.ok ? data.options.models : []}
			onsaved={() => invalidateAll()}
		/>
	{/each}
</div>

<style>
	.intro {
		max-width: 75ch;
		color: var(--color-text-secondary);
		margin: 4px 0 16px;
	}
	.warn {
		padding: 8px 12px;
		border-radius: var(--radius-sm);
		background: var(--color-draft-bg, var(--color-danger-bg));
		color: var(--color-draft-text);
		margin: 0 0 12px;
	}
	.section-heading {
		font-size: 16px;
		margin: 20px 0 10px;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(420px, 1fr));
		gap: 16px;
	}
	@media (max-width: 480px) {
		.cards {
			grid-template-columns: 1fr;
		}
	}
</style>
