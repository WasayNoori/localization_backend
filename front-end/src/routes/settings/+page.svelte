<script lang="ts">
	// One Save for every language: each card edits a form held here; Save
	// PUTs the changed languages (one request each) and reloads once.
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { saveVoiceSettings } from '$lib/api/voice-settings';
	import ResultNotice from '$lib/components/result-notice.svelte';
	import VoiceSettingsCard from '$lib/components/voice-settings-card.svelte';
	import { SOURCE_LANGUAGE, TARGET_LANGUAGES } from '$lib/config/languages';
	import { formFromSaved, isFormChanged, toUpdate, type VoiceSettingsForm } from '$lib/localization/voice-settings-form';
	import type { Notice } from '$lib/types/notice';
	import type { LanguageVoiceSettings } from '$lib/types/voice-settings';

	let { data } = $props();
	const languages = [SOURCE_LANGUAGE, ...TARGET_LANGUAGES];
	const settingsFor = (code: string) => data.settings.find((s: LanguageVoiceSettings) => s.targetLanguage === code) ?? null;
	const missing = $derived(languages.filter((l) => !settingsFor(l.code)));

	let forms = $state<Record<string, VoiceSettingsForm>>(
		untrack(() => Object.fromEntries(languages.map((l) => [l.code, formFromSaved(settingsFor(l.code))])))
	);
	let saveErrors = $state<Record<string, string>>({});
	let saving = $state(false);
	let notice = $state<Notice | null>(null);

	const changed = $derived(languages.filter((l) => isFormChanged(forms[l.code], settingsFor(l.code))));
	const noVoice = $derived(changed.filter((l) => !forms[l.code].voiceId.trim()));

	async function saveAll() {
		saving = true;
		notice = null;
		const toSave = changed;
		const results = await Promise.allSettled(toSave.map((l) => saveVoiceSettings(l.code, toUpdate(forms[l.code]))));
		const errors: Record<string, string> = {};
		results.forEach((r, i) => {
			if (r.status === 'rejected') errors[toSave[i].code] = r.reason instanceof Error ? r.reason.message : String(r.reason);
		});
		await invalidateAll();
		// Reset only the saved languages to the reloaded rows; failed ones keep their edits.
		for (const l of toSave) if (!errors[l.code]) forms[l.code] = formFromSaved(settingsFor(l.code));
		saveErrors = errors;
		const saved = toSave.filter((l) => !errors[l.code]).map((l) => l.label);
		const failed = toSave.filter((l) => errors[l.code]).map((l) => `${l.label}: ${errors[l.code]}`);
		const lines = saved.length
			? [`Saved ${saved.join(', ')}. New audio uses these settings; if a voice changed, Generate audio redoes the clips made with the old one.`]
			: [];
		notice = !failed.length
			? { kind: 'success', title: 'Saved', lines }
			: { kind: saved.length ? 'partial' : 'error', title: saved.length ? 'Some languages not saved' : 'Not saved', lines, errors: failed };
		saving = false;
	}

	function discardAll() {
		for (const l of changed) forms[l.code] = formFromSaved(settingsFor(l.code));
		saveErrors = {};
	}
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
			bind:form={forms[language.code]}
			voices={data.options.ok ? data.options.voices : []}
			models={data.options.ok ? data.options.models : []}
			saveError={saveErrors[language.code] ?? null}
		/>
	{/each}
</div>

<div class="save-bar">
	{#if notice}<ResultNotice {notice} ondismiss={() => (notice = null)} />{/if}
	<div class="save-row">
		<span class="save-status" role="status">
			{#if noVoice.length}
				Choose a voice for {noVoice.map((l) => l.label).join(', ')} before saving.
			{:else if changed.length}
				Unsaved changes: {changed.map((l) => l.label).join(', ')}
			{:else}
				All changes saved.
			{/if}
		</span>
		<button type="button" class="btn btn-sm" onclick={discardAll} disabled={saving || !changed.length}>Discard all</button>
		<button type="button" class="btn btn-primary btn-sm" onclick={saveAll} disabled={saving || !changed.length || noVoice.length > 0}>
			{saving ? 'Saving…' : changed.length > 1 ? `Save ${changed.length} languages` : 'Save'}
		</button>
	</div>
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
	.save-bar {
		position: sticky;
		bottom: 0;
		margin-top: 16px;
		padding: 12px 0;
		background: var(--color-ground);
		border-top: 1px solid var(--color-border);
	}
	.save-bar :global(.notice) {
		margin-bottom: 8px;
	}
	.save-row {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.save-status {
		flex: 1;
		font-size: 13px;
		color: var(--color-text-secondary);
	}
	@media (max-width: 480px) {
		.cards {
			grid-template-columns: 1fr;
		}
	}
</style>
