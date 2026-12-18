<script lang="ts" module>
	export interface CorrectionField {
		key: string;
		label: string;
		/** Shown under the field; omit when editing the English itself. */
		english?: string;
		/** What the field starts with. */
		value: string;
		/** The stored text "changed" is measured against, when the form starts from something else (e.g. Claude's suggested fix). Default: value. */
		current?: string;
		multiline?: boolean;
		/** Shows a live character count that turns red above this many characters (a warning; saving is still allowed). */
		maxChars?: number;
	}
</script>

<script lang="ts">
	// Inline form to correct a translated text by hand (scaffolding names and
	// descriptions, segment translations). Shows the English under each field.
	// The caller saves and closes the form; errors from save are shown here.
	import { charCount } from '$lib/config/limits';

	interface Props {
		language: string;
		fields: CorrectionField[];
		onsave: (values: Record<string, string>) => Promise<void>;
		oncancel: () => void;
		saveLabel?: string;
		/** What happens to the correction later; shown next to the buttons. */
		hint?: string;
	}
	let {
		language,
		fields,
		onsave,
		oncancel,
		saveLabel = 'Save correction',
		hint = 'Kept when you “Re-translate all”; replaced only if the English changes.'
	}: Props = $props();

	// Starts from the fields as they were when the form opened (it's remounted per edit).
	// svelte-ignore state_referenced_locally
	let values = $state<Record<string, string>>(Object.fromEntries(fields.map((f) => [f.key, f.value])));
	const escape = (e: KeyboardEvent) => e.key === 'Escape' && oncancel();
	// `autofocus` is ignored for elements added after page load — focus on open instead.
	let form: HTMLFormElement;
	$effect(() => {
		form.querySelector<HTMLElement>('input, textarea')?.focus();
	});
	let saving = $state(false);
	let error = $state<string | null>(null);
	const formId = `correct-${Math.random().toString(36).slice(2, 8)}`;
	const stored = (f: CorrectionField) => (f.current ?? f.value).trim();
	const changed = $derived(fields.some((f) => values[f.key].trim() !== stored(f)));
	const empty = $derived(fields.some((f) => !values[f.key].trim()));

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!changed || empty) return;
		saving = true;
		error = null;
		try {
			await onsave(Object.fromEntries(fields.filter((f) => values[f.key].trim() !== stored(f)).map((f) => [f.key, values[f.key].trim()])));
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			saving = false;
		}
	}
</script>

<form class="correct" onsubmit={submit} bind:this={form}>
	{#each fields as field (field.key)}
		<label for="{formId}-{field.key}">{field.label} ({language.toUpperCase()})</label>
		{#if field.multiline}
			<textarea id="{formId}-{field.key}" lang={language} rows="2" bind:value={values[field.key]} onkeydown={escape}></textarea>
		{:else}
			<input id="{formId}-{field.key}" lang={language} bind:value={values[field.key]} onkeydown={escape} />
		{/if}
		{#if field.maxChars}
			{@const count = charCount(values[field.key].trim())}
			<span class="count" class:over={count > field.maxChars}
				>{count} / {field.maxChars} characters{#if count > field.maxChars} — too long for the website tile (font shrinks){/if}</span
			>
		{/if}
		{#if field.english}<span class="english">English: {field.english}</span>{/if}
	{/each}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<div class="actions">
		<button type="submit" class="btn btn-primary btn-sm" disabled={saving || !changed || empty}>{saving ? 'Saving…' : saveLabel}</button>
		<button type="button" class="btn btn-sm" onclick={oncancel} disabled={saving}>Cancel</button>
		<span class="hint">{hint}</span>
	</div>
</form>

<style>
	.correct {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 6px 0;
		padding: 10px 12px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		font-weight: 400;
	}
	label {
		font-size: 12px;
		font-weight: 600;
		margin-top: 4px;
	}
	input,
	textarea {
		font: inherit;
		font-size: 14px;
		padding: 6px 8px;
		border: 1px solid var(--color-border-strong, var(--color-border));
		border-radius: var(--radius-sm);
		width: 100%;
		box-sizing: border-box;
	}
	.count {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.count.over {
		color: var(--color-danger-text);
		font-weight: 600;
	}
	.english {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-top: 6px;
	}
	.hint {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.error {
		margin: 4px 0 0;
		font-size: 13px;
		color: var(--color-danger-text);
	}
</style>
