<script lang="ts">
	import { AUDIO_LANGUAGES, SOURCE_LANGUAGE } from '../config/languages';
	import { TRANSLATING_ACTIONS, type LessonRequestAction } from '../localization/lesson-request';

	interface Props {
		open: boolean;
		/** e.g. "Lesson 1.1 Design Validation · 6 segments" */
		scopeLabel: string;
		/** Languages ticked when the dialog opens. */
		initialLanguages: string[];
		/** Optional per-language hint, e.g. "50% audio ready". */
		languageHint?: (code: string) => string;
		onsubmit: (request: { languages: string[]; action: LessonRequestAction }) => void;
		onclose: () => void;
	}

	let { open, scopeLabel, initialLanguages, languageHint, onsubmit, onclose }: Props = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let languages = $state<string[]>([]);
	let action = $state<LessonRequestAction>('translate');
	let acknowledged = $state(false);

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			languages = [...initialLanguages];
			action = initialLanguages.includes(SOURCE_LANGUAGE.code) ? 'generate-missing' : 'translate';
			acknowledged = false;
			dialog.showModal();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});

	// English is the source: with EN ticked only the audio options apply.
	const translateDisabled = $derived(languages.includes(SOURCE_LANGUAGE.code));
	$effect(() => {
		if (translateDisabled && TRANSLATING_ACTIONS.includes(action)) action = 'generate-missing';
	});

	const destructive = $derived(action === 'redo-all' || action === 'regenerate-audio');
	const canSubmit = $derived(languages.length > 0 && (!destructive || acknowledged));

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!canSubmit) return;
		onsubmit({ languages: [...languages], action });
	}
</script>

<dialog bind:this={dialog} aria-labelledby="request-title" onclose={onclose}>
	<form method="dialog" onsubmit={submit}>
		<header>
			<h2 id="request-title">Request lesson translation</h2>
			<p>{scopeLabel}</p>
		</header>

		<div class="body">
			<fieldset>
				<legend>Target languages</legend>
				<div class="lang-grid">
					{#each AUDIO_LANGUAGES as lang (lang.code)}
						<label class="option">
							<input type="checkbox" value={lang.code} bind:group={languages} />
							<span>
								<span class="mono">{lang.label}</span>
								{lang.name}
								{#if languageHint}<span class="hint">{languageHint(lang.code)}</span>{/if}
							</span>
						</label>
					{/each}
				</div>
			</fieldset>

			<fieldset>
				<legend>What to do</legend>
				<div class="stack">
					<label class="option" class:disabled={translateDisabled}>
						<input type="radio" name="action" value="translate" bind:group={action} disabled={translateDisabled} />
						<span
							>Translate all segments
							<span class="hint"
								>{translateDisabled ? 'Not for English — untick EN to translate.' : 'Re-translates every segment. Text only; audio is left as is.'}</span
							></span
						>
					</label>
					<label class="option">
						<input type="radio" name="action" value="generate-missing" bind:group={action} />
						<span
							>Generate missing audio
							<span class="hint"
								>Audio for segments that don't have it, or whose clip was made with a voice changed in Settings since.
								Untranslated segments are translated first.</span
							></span
						>
					</label>
					<label class="option">
						<input type="radio" name="action" value="regenerate-audio" bind:group={action} />
						<span
							>Regenerate all audio
							<span class="hint danger">Replaces every clip in the selected languages, from the current text. Nothing is translated.</span></span
						>
					</label>
					<label class="option" class:disabled={translateDisabled}>
						<input type="radio" name="action" value="redo-all" bind:group={action} disabled={translateDisabled} />
						<span
							>Re-translate and regenerate all audio
							<span class="hint danger"
								>{translateDisabled ? 'Not for English — untick EN to translate.' : 'Replaces every translation and every clip in the selected languages.'}</span
							></span
						>
					</label>
				</div>
			</fieldset>

			{#if destructive}
				<label class="ack">
					<input type="checkbox" bind:checked={acknowledged} />
					<span
						>{action === 'redo-all'
							? 'I understand the current translations and audio will be replaced.'
							: 'I understand the current audio will be replaced (ElevenLabs cost).'}</span
					>
				</label>
			{/if}
		</div>

		<footer>
			<button type="button" class="btn" onclick={onclose}>Cancel</button>
			<button type="submit" class="btn {destructive ? 'btn-danger' : 'btn-primary'}" disabled={!canSubmit}>
				{languages.length === 0 ? 'Pick a language' : destructive ? 'Replace and regenerate' : 'Start'}
			</button>
		</footer>
	</form>
</dialog>

<style>
	dialog {
		width: 560px;
		max-width: calc(100% - 32px);
		padding: 0;
		border: 0;
		border-radius: 10px;
		box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25);
		color: var(--color-text);
	}
	dialog::backdrop {
		background: rgba(22, 25, 29, 0.45);
	}
	header {
		padding: 24px 24px 0;
	}
	h2 {
		margin: 0;
		font-size: 18px;
		font-weight: 600;
	}
	header p {
		margin: 6px 0 0;
		color: var(--color-text-secondary);
	}
	.body {
		padding: 20px 24px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
	}
	legend {
		font-weight: 600;
		margin-bottom: 8px;
	}
	.lang-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}
	.stack {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.option {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		padding: 10px 12px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		cursor: pointer;
	}
	.option:hover {
		background: var(--color-surface-muted);
	}
	.option.disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}
	.option.disabled:hover {
		background: none;
	}
	.hint {
		display: block;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.hint.danger {
		color: var(--color-danger-text);
	}
	.ack {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		padding: 10px 12px;
		background: var(--color-danger-bg);
		border-radius: var(--radius);
		color: var(--color-danger-text);
		cursor: pointer;
	}
	input[type='checkbox'],
	input[type='radio'] {
		width: 16px;
		height: 16px;
		margin: 2px 0 0;
		accent-color: var(--color-accent);
	}
	footer {
		padding: 16px 24px;
		border-top: 1px solid var(--color-border-subtle);
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
