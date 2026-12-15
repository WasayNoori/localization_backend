<script lang="ts">
	// Add or edit one ambiguous term: the word, a note, and at least two senses,
	// each with an English meaning (what Claude chooses from) and a translation per language.
	import { saveTerm } from '$lib/api/terms';
	import { TARGET_LANGUAGES } from '$lib/config/languages';
	import type { AmbiguousTerm } from '$lib/types/terms';

	interface Props {
		/** Null = new term. */
		term: AmbiguousTerm | null;
		onsaved: (term: AmbiguousTerm) => void;
		oncancel: () => void;
	}
	let { term, onsaved, oncancel }: Props = $props();

	type SenseDraft = { id?: string; meaning: string; translations: Record<string, string> };
	const blankSense = (): SenseDraft => ({ meaning: '', translations: Object.fromEntries(TARGET_LANGUAGES.map((l) => [l.code, ''])) });

	// The form starts from the term as it was when opened (remounted per edit).
	// svelte-ignore state_referenced_locally
	let word = $state(term?.term ?? '');
	// svelte-ignore state_referenced_locally
	let note = $state(term?.note ?? '');
	// svelte-ignore state_referenced_locally
	let active = $state(term?.active ?? true);
	// svelte-ignore state_referenced_locally
	let senses = $state<SenseDraft[]>(
		term
			? term.senses.map((s) => ({ id: s.id, meaning: s.meaning, translations: { ...blankSense().translations, ...s.translations } }))
			: [blankSense(), blankSense()]
	);
	let saving = $state(false);
	let error = $state<string | null>(null);

	const valid = $derived(word.trim().length > 0 && senses.length >= 2 && senses.every((s) => s.meaning.trim()));

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!valid) return;
		saving = true;
		error = null;
		try {
			const saved = await saveTerm(
				{ term: word.trim(), note: note.trim() || null, active, senses: senses.map((s) => ({ id: s.id, meaning: s.meaning.trim(), translations: s.translations })) },
				term?.id
			);
			onsaved(saved);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			saving = false;
		}
	}
</script>

<form class="editor" onsubmit={save}>
	<div class="row">
		<label class="field">
			<span>English term</span>
			<input bind:value={word} placeholder="Tab" required />
		</label>
		<label class="field grow">
			<span>Note (optional)</span>
			<input bind:value={note} placeholder="Why it's ambiguous" />
		</label>
		<label class="check"><input type="checkbox" bind:checked={active} /> Active</label>
	</div>

	<table>
		<thead>
			<tr>
				<th>Meaning (English — what Claude picks from)</th>
				{#each TARGET_LANGUAGES as l (l.code)}<th class="lang">{l.label}</th>{/each}
				<th></th>
			</tr>
		</thead>
		<tbody>
			{#each senses as sense, i (i)}
				<tr>
					<td><input bind:value={sense.meaning} placeholder="a tab of a dialog box or PropertyManager" aria-label="Meaning {i + 1}" /></td>
					{#each TARGET_LANGUAGES as l (l.code)}
						<td><input bind:value={sense.translations[l.code]} lang={l.code} aria-label="{l.name} translation for meaning {i + 1}" /></td>
					{/each}
					<td>
						<button type="button" class="btn btn-sm" disabled={senses.length <= 2} onclick={() => (senses = senses.filter((_, j) => j !== i))}
							>Remove</button
						>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
	<button type="button" class="btn btn-sm" onclick={() => (senses = [...senses, blankSense()])}>Add meaning</button>

	<p class="hint">
		A language left blank gets no instruction for that meaning (DeepL decides). Changing a meaning's wording or adding one
		makes Claude check the segments again. Terms apply to new translations; existing ones change only when re-translated
		(or, if they were made with an older version of this term, on the next course translation). Remove the word from the
		DeepL glossary too.
	</p>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<div class="actions">
		<button type="submit" class="btn btn-primary btn-sm" disabled={saving || !valid}>{saving ? 'Saving…' : 'Save term'}</button>
		<button type="button" class="btn btn-sm" disabled={saving} onclick={oncancel}>Cancel</button>
	</div>
</form>

<style>
	.editor {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		align-items: end;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 12px;
		font-weight: 600;
	}
	.grow {
		flex: 1;
		min-width: 220px;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		padding-bottom: 6px;
	}
	input:not([type='checkbox']) {
		font: inherit;
		font-size: 14px;
		padding: 5px 8px;
		border: 1px solid var(--color-border-strong, var(--color-border));
		border-radius: var(--radius-sm);
		width: 100%;
		box-sizing: border-box;
		background: var(--color-surface);
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th {
		text-align: left;
		font-size: 12px;
		font-weight: 600;
		color: var(--color-text-muted);
		padding: 4px;
	}
	th.lang {
		width: 13%;
	}
	td {
		padding: 3px 4px;
		vertical-align: top;
	}
	.hint {
		margin: 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.error {
		margin: 0;
		font-size: 13px;
		color: var(--color-danger-text);
	}
	.actions {
		display: flex;
		gap: 8px;
	}
</style>
