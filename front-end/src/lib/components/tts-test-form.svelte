<script lang="ts">
	import { postTtsTest, TtsTestError } from '../api/tts-test';
	import type { TtsTestRequest } from '../types/tts-test';

	// Defaults for the voice/model/settings/output fields — "Reset settings"
	// restores exactly these. Not defaults for text/continuity fields, which
	// are per-test content rather than settings.
	const DEFAULTS = {
		voiceId: '21m00Tcm4TlvDq8ikWAM',
		modelId: 'eleven_multilingual_v2',
		stability: 0.5,
		similarityBoost: 0.75,
		style: 0,
		useSpeakerBoost: true,
		speed: 1,
		outputFormat: 'mp3_44100_192'
	} as const;

	// Required fields
	let text = $state('');
	let voiceId = $state(DEFAULTS.voiceId);
	let modelId = $state(DEFAULTS.modelId);

	// voiceSettings group — plain textboxes, no sliders. Left blank = omitted.
	// <input type="number"> binds its value as an actual number (or
	// undefined when empty/invalid), not a string — declare these as such
	// rather than parsing strings ourselves.
	let stability = $state<number | undefined>(DEFAULTS.stability);
	let similarityBoost = $state<number | undefined>(DEFAULTS.similarityBoost);
	let style = $state<number | undefined>(DEFAULTS.style);
	let speed = $state<number | undefined>(DEFAULTS.speed);
	let useSpeakerBoost = $state(DEFAULTS.useSpeakerBoost);

	// Optional fields
	let previousText = $state('');
	let nextText = $state('');
	let seed = $state<number | undefined>(undefined);
	let previousRequestIds = $state(''); // comma-separated, split before sending
	let outputFormat = $state(DEFAULTS.outputFormat);

	let isSubmitting = $state(false);
	let errorMessage = $state<string | null>(null);
	let audioUrl = $state<string | null>(null);
	let contentType = $state<string | null>(null);
	let requestId = $state<string | null>(null);

	const isValid = $derived(text.trim() !== '' && voiceId.trim() !== '' && modelId.trim() !== '');

	function buildRequest(): TtsTestRequest {
		const request: TtsTestRequest = {
			text,
			voiceId,
			modelId,
			voiceSettings: {
				stability: stability as number,
				similarityBoost: similarityBoost as number,
				style,
				useSpeakerBoost,
				speed
			}
		};

		if (previousText.trim() !== '') request.previousText = previousText;
		if (nextText.trim() !== '') request.nextText = nextText;

		if (seed !== undefined) request.seed = seed;

		const ids = previousRequestIds
			.split(',')
			.map((id) => id.trim())
			.filter((id) => id !== '');
		if (ids.length > 0) request.previousRequestIds = ids;

		if (outputFormat.trim() !== '') request.outputFormat = outputFormat;

		// Drop undefined voiceSettings keys rather than sending them explicitly.
		for (const key of Object.keys(request.voiceSettings) as (keyof typeof request.voiceSettings)[]) {
			if (request.voiceSettings[key] === undefined) delete request.voiceSettings[key];
		}

		return request;
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		if (!isValid || isSubmitting) return;

		isSubmitting = true;
		errorMessage = null;

		if (audioUrl) {
			URL.revokeObjectURL(audioUrl);
			audioUrl = null;
		}
		contentType = null;
		requestId = null;

		try {
			const result = await postTtsTest(buildRequest());
			audioUrl = URL.createObjectURL(result.audioBlob);
			contentType = result.contentType;
			requestId = result.requestId;
		} catch (err) {
			errorMessage =
				err instanceof TtsTestError
					? `${err.status}: ${err.message}`
					: err instanceof Error
						? err.message
						: 'Unknown error';
		} finally {
			isSubmitting = false;
		}
	}

	function resetSettings() {
		voiceId = DEFAULTS.voiceId;
		modelId = DEFAULTS.modelId;
		stability = DEFAULTS.stability;
		similarityBoost = DEFAULTS.similarityBoost;
		style = DEFAULTS.style;
		useSpeakerBoost = DEFAULTS.useSpeakerBoost;
		speed = DEFAULTS.speed;
		outputFormat = DEFAULTS.outputFormat;
	}
</script>

<form onsubmit={handleSubmit}>
	<fieldset>
		<legend>Text &amp; voice</legend>

		<label for="text">Text *</label>
		<textarea id="text" bind:value={text} required rows="4"></textarea>

		<label for="voiceId">Voice ID *</label>
		<input id="voiceId" type="text" bind:value={voiceId} required />

		<label for="modelId">Model ID *</label>
		<input id="modelId" type="text" bind:value={modelId} required />
	</fieldset>

	<fieldset>
		<legend>Voice settings</legend>

		<label for="stability">Stability</label>
		<input id="stability" type="number" bind:value={stability} step="any" />

		<label for="similarityBoost">Similarity boost</label>
		<input id="similarityBoost" type="number" bind:value={similarityBoost} step="any" />

		<label for="style">Style</label>
		<input id="style" type="number" bind:value={style} step="any" />

		<label for="speed">Speed</label>
		<input id="speed" type="number" bind:value={speed} step="any" />

		<label for="useSpeakerBoost">
			<input id="useSpeakerBoost" type="checkbox" bind:checked={useSpeakerBoost} />
			Use speaker boost
		</label>
	</fieldset>

	<fieldset>
		<legend>Continuity (optional)</legend>

		<label for="previousText">Previous text</label>
		<textarea id="previousText" bind:value={previousText} rows="2"></textarea>

		<label for="nextText">Next text</label>
		<textarea id="nextText" bind:value={nextText} rows="2"></textarea>

		<label for="seed">Seed</label>
		<input id="seed" type="number" bind:value={seed} />

		<label for="previousRequestIds">Previous request IDs (comma-separated)</label>
		<input id="previousRequestIds" type="text" bind:value={previousRequestIds} />
	</fieldset>

	<fieldset>
		<legend>Output</legend>

		<label for="outputFormat">Output format</label>
		<input id="outputFormat" type="text" bind:value={outputFormat} />
	</fieldset>

	<div class="actions">
		<button type="submit" disabled={!isValid || isSubmitting}>
			{isSubmitting ? 'Synthesizing…' : 'Synthesize'}
		</button>
		<button type="button" class="reset" onclick={resetSettings}>
			Reset settings
		</button>
		<span class="reset-hint">Restores voice ID, model ID, voice settings, and output format.</span>
	</div>
</form>

{#if errorMessage}
	<p class="error" role="alert">{errorMessage}</p>
{/if}

{#if audioUrl}
	<section class="result">
		<h2>Result</h2>
		<audio controls src={audioUrl}></audio>
		<p>
			<a href={audioUrl} target="_blank" rel="noopener noreferrer" download="tts-test-output">
				Open / download audio
			</a>
		</p>
		<dl>
			<dt>Content-Type</dt>
			<dd>{contentType}</dd>
			<dt>Request ID</dt>
			<dd>{requestId ?? '(none returned)'}</dd>
		</dl>
	</section>
{/if}

<details>
	<summary>Raw response</summary>
	<pre>{JSON.stringify({ contentType, requestId, error: errorMessage }, null, 2)}</pre>
</details>

<style>
	form {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
		max-width: 40rem;
	}

	fieldset {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		border: 1px solid #ccc;
		border-radius: 4px;
		padding: 1rem;
	}

	label {
		font-size: 0.875rem;
		font-weight: 600;
	}

	input,
	textarea {
		font-family: inherit;
		font-size: 1rem;
		padding: 0.4rem;
	}

	button {
		padding: 0.6rem 1.2rem;
		font-size: 1rem;
		cursor: pointer;
	}

	button:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.actions {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}

	button.reset {
		background: none;
		border: 1px solid #ccc;
	}

	.reset-hint {
		font-size: 0.8rem;
		color: #666;
	}

	.error {
		color: #b00020;
		font-weight: 600;
	}

	.result {
		margin-top: 1.5rem;
	}

	pre {
		font-family: ui-monospace, monospace;
		background: #f5f5f5;
		padding: 1rem;
		overflow-x: auto;
	}
</style>
