<script lang="ts">
	// One language's ElevenLabs voice: pick voice + model, tune stability /
	// similarity (style, speed, speaker boost under "More"), preview with the
	// unsaved values (POST /tts/test), save (PUT /languages/:lang/voice-settings).
	import { untrack } from 'svelte';
	import { postTtsTest } from '$lib/api/tts-test';
	import { saveVoiceSettings } from '$lib/api/voice-settings';
	import { VOICE_SAMPLE_TEXT, type TargetLanguage } from '$lib/config/languages';
	import type { VoiceSettings } from '$lib/types/tts-test';
	import type { LanguageVoiceSettings, TtsModel, TtsVoice } from '$lib/types/voice-settings';

	interface Props {
		language: TargetLanguage;
		current: LanguageVoiceSettings | null;
		voices: TtsVoice[];
		models: TtsModel[];
		onsaved: () => void;
	}
	let { language, current, voices, models, onsaved }: Props = $props();

	const DEFAULT_MODEL = 'eleven_multilingual_v2';
	const DEFAULTS: Required<VoiceSettings> = { stability: 0.5, similarityBoost: 0.75, style: 0, speed: 1, useSpeakerBoost: true };

	type Form = { voiceId: string; modelId: string; settings: Required<VoiceSettings> };
	const fromCurrent = (c: LanguageVoiceSettings | null): Form => ({
		voiceId: c?.voiceId ?? '',
		modelId: c?.modelId ?? DEFAULT_MODEL,
		settings: { ...DEFAULTS, ...(c?.voiceSettings ?? {}) } as Required<VoiceSettings>
	});

	let form = $state<Form>(untrack(() => fromCurrent(current)));
	// Re-sync when the saved row changes (after save + reload).
	$effect(() => {
		const c = current;
		untrack(() => (form = fromCurrent(c)));
	});

	const saved = $derived(fromCurrent(current));
	const dirty = $derived(JSON.stringify(form) !== JSON.stringify(saved) || !current);
	const voice = $derived(voices.find((v) => v.voiceId === form.voiceId.trim()) ?? null);
	const languageModels = $derived(
		models.filter((m) => !m.languages.length || m.languages.includes(language.code) || m.modelId === form.modelId)
	);
	const voiceLabel = (v: TtsVoice) =>
		[v.name, [v.labels.accent, v.labels.gender, v.labels.age].filter(Boolean).join(', '), v.category].filter(Boolean).join(' · ');

	let sample = $state(untrack(() => VOICE_SAMPLE_TEXT[language.code] ?? VOICE_SAMPLE_TEXT.en));
	let previewUrl = $state<string | null>(null);
	let previewing = $state(false);
	let saving = $state(false);
	let message = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);
	const id = `vs-${untrack(() => language.code)}`;

	async function preview() {
		previewing = true;
		message = null;
		try {
			const r = await postTtsTest({ text: sample.trim(), voiceId: form.voiceId, modelId: form.modelId, voiceSettings: form.settings });
			if (previewUrl) URL.revokeObjectURL(previewUrl);
			previewUrl = URL.createObjectURL(r.audioBlob);
		} catch (err) {
			message = { kind: 'error', text: `Preview failed: ${err instanceof Error ? err.message : err}` };
		} finally {
			previewing = false;
		}
	}

	async function save() {
		saving = true;
		message = null;
		try {
			await saveVoiceSettings(language.code, { voiceId: form.voiceId.trim(), modelId: form.modelId, voiceSettings: form.settings });
			message = { kind: 'ok', text: 'Saved. New audio in this language uses these settings. If the voice changed, Generate audio redoes the clips made with the old one.' };
			onsaved();
		} catch (err) {
			message = { kind: 'error', text: `Not saved: ${err instanceof Error ? err.message : err}` };
		} finally {
			saving = false;
		}
	}
</script>

<section class="card" aria-labelledby="{id}-title">
	<header>
		<h3 id="{id}-title"><span class="mono">{language.label}</span> {language.name}</h3>
		{#if !current}
			<span class="status missing">No voice — audio blocked</span>
		{:else if dirty}
			<span class="status unsaved">Unsaved changes</span>
		{:else}
			<span class="status ok">Saved {new Date(current.updatedAt).toLocaleDateString()}</span>
		{/if}
	</header>

	<label for="{id}-voice">Voice</label>
	{#if voices.length}
		<select id="{id}-voice" bind:value={form.voiceId}>
			<option value="" disabled>Choose a voice…</option>
			{#if form.voiceId.trim() && !voice}<option value={form.voiceId}>Custom ID (not in the list)</option>{/if}
			{#each voices as v (v.voiceId)}<option value={v.voiceId}>{voiceLabel(v)}</option>{/each}
		</select>
		<label for="{id}-voice-id" class="sub">Voice ID — or paste one that isn't in the list</label>
	{/if}
	<input id={voices.length ? `${id}-voice-id` : `${id}-voice`} class="mono" placeholder="ElevenLabs voice ID" spellcheck="false" autocomplete="off" bind:value={form.voiceId} />
	{#if voice?.previewUrl}
		<p class="hint"><a href={voice.previewUrl} target="_blank" rel="noreferrer">Voice's own sample</a></p>
	{:else if form.voiceId.trim() && voices.length && !voice}
		<p class="hint">Not in your account's voice list — Preview to check it works.</p>
	{/if}

	<label for="{id}-model">Model</label>
	{#if languageModels.length}
		<select id="{id}-model" bind:value={form.modelId}>
			{#each languageModels as m (m.modelId)}<option value={m.modelId}>{m.name} ({m.modelId})</option>{/each}
		</select>
	{:else}
		<input id="{id}-model" class="mono" bind:value={form.modelId} />
	{/if}

	<div class="slider">
		<label for="{id}-stability">Stability</label>
		<output for="{id}-stability">{form.settings.stability.toFixed(2)}</output>
		<input id="{id}-stability" type="range" min="0" max="1" step="0.05" bind:value={form.settings.stability} />
		<span class="range-hint">more expressive ↔ more consistent</span>
	</div>
	<div class="slider">
		<label for="{id}-similarity">Similarity</label>
		<output for="{id}-similarity">{form.settings.similarityBoost.toFixed(2)}</output>
		<input id="{id}-similarity" type="range" min="0" max="1" step="0.05" bind:value={form.settings.similarityBoost} />
		<span class="range-hint">how closely it matches the original voice</span>
	</div>

	<details>
		<summary>More settings</summary>
		<div class="slider">
			<label for="{id}-style">Style</label>
			<output for="{id}-style">{form.settings.style.toFixed(2)}</output>
			<input id="{id}-style" type="range" min="0" max="1" step="0.05" bind:value={form.settings.style} />
			<span class="range-hint">0 = neutral, most predictable</span>
		</div>
		<div class="slider">
			<label for="{id}-speed">Speed</label>
			<output for="{id}-speed">{form.settings.speed.toFixed(2)}×</output>
			<input id="{id}-speed" type="range" min="0.7" max="1.2" step="0.05" bind:value={form.settings.speed} />
		</div>
		<label class="check"><input type="checkbox" bind:checked={form.settings.useSpeakerBoost} /> Speaker boost</label>
	</details>

	<label for="{id}-sample">Preview text</label>
	<textarea id="{id}-sample" rows="3" lang={language.code} bind:value={sample}></textarea>

	<div class="actions">
		<button type="button" class="btn btn-sm" onclick={preview} disabled={previewing || !form.voiceId || !sample.trim()}>
			{previewing ? 'Generating…' : 'Preview'}
		</button>
		<button type="button" class="btn btn-primary btn-sm" onclick={save} disabled={saving || !dirty || !form.voiceId.trim()}>
			{saving ? 'Saving…' : 'Save'}
		</button>
		{#if current && dirty}
			<button type="button" class="btn btn-sm" onclick={() => (form = fromCurrent(current))}>Revert</button>
		{/if}
	</div>
	{#if previewUrl}
		<!-- svelte-ignore a11y_media_has_caption -->
		<audio controls autoplay src={previewUrl} aria-label="Preview of {language.name} voice"></audio>
		<p class="hint">Preview uses the values above, saved or not. Uses ElevenLabs credits.</p>
	{/if}
	{#if message}<p class="msg {message.kind}" role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>{/if}
</section>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 16px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md, 8px);
		background: var(--color-surface);
	}
	header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 4px;
	}
	h3 {
		margin: 0;
		font-size: 15px;
	}
	.status {
		font-size: 12px;
	}
	.status.missing {
		color: var(--color-danger-text);
		font-weight: 600;
	}
	.status.unsaved {
		color: var(--color-draft-text);
	}
	.status.ok {
		color: var(--color-released-text);
	}
	label {
		font-size: 12px;
		font-weight: 600;
		margin-top: 6px;
	}
	select,
	input:not([type]),
	textarea {
		font: inherit;
		font-size: 14px;
		padding: 6px 8px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		width: 100%;
		box-sizing: border-box;
	}
	label.sub {
		font-weight: 400;
		color: var(--color-text-muted);
		margin-top: 2px;
	}
	.slider {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		column-gap: 8px;
		margin-top: 6px;
	}
	.slider label {
		margin: 0;
	}
	.slider output {
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.slider input {
		grid-column: 1 / -1;
		width: 100%;
	}
	.range-hint {
		grid-column: 1 / -1;
		font-size: 11px;
		color: var(--color-text-muted);
	}
	details {
		margin-top: 6px;
	}
	summary {
		cursor: pointer;
		font-size: 13px;
		color: var(--color-accent-text);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 6px;
		font-weight: 400;
	}
	.actions {
		display: flex;
		gap: 8px;
		margin-top: 8px;
	}
	.hint {
		margin: 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	audio {
		width: 100%;
		margin-top: 6px;
	}
	.msg {
		margin: 4px 0 0;
		font-size: 13px;
	}
	.msg.ok {
		color: var(--color-released-text);
	}
	.msg.error {
		color: var(--color-danger-text);
	}
</style>
