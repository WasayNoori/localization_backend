<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { deleteTerm } from '$lib/api/terms';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
	import TermEditor from '$lib/components/term-editor.svelte';
	import { TARGET_LANGUAGES } from '$lib/config/languages';
	import type { AmbiguousTerm } from '$lib/types/terms';

	let { data } = $props();
	const terms = $derived(data.terms);

	// 'new' | a term id | null
	let editing = $state<string | null>(null);
	let removing = $state<AmbiguousTerm | null>(null);
	let error = $state<string | null>(null);

	async function saved() {
		editing = null;
		await invalidateAll();
	}

	async function remove() {
		const term = removing;
		removing = null;
		if (!term) return;
		error = null;
		try {
			await deleteTerm(term.id);
			await invalidateAll();
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		}
	}
</script>

<svelte:head><title>Ambiguous terms · Localization</title></svelte:head>

<div class="heading">
	<h1 class="page-title">Ambiguous terms</h1>
	<button type="button" class="btn btn-primary" disabled={editing !== null} onclick={() => (editing = 'new')}>Add term</button>
</div>
<p class="intro">
	Common words whose translation depends on the sentence — kept <b>out</b> of the DeepL glossaries. Before translating,
	Claude decides which meaning each segment uses; DeepL then gets an instruction with that meaning's translation. Check or
	change the decisions on a lesson's page.
</p>
{#if error}<p class="error" role="alert">{error}</p>{/if}

{#if editing === 'new'}
	<div class="card panel"><TermEditor term={null} onsaved={saved} oncancel={() => (editing = null)} /></div>
{/if}

{#if terms.length === 0 && editing !== 'new'}
	<p class="card panel empty">No ambiguous terms yet. Add one, e.g. “Tab”: a dialog tab (onglet) or a sheet-metal tab (patte).</p>
{/if}

<ul class="terms">
	{#each terms as t (t.id)}
		<li class="card panel" class:inactive={!t.active}>
			{#if editing === t.id}
				<TermEditor term={t} onsaved={saved} oncancel={() => (editing = null)} />
			{:else}
				<div class="term-head">
					<h2>{t.term}{#if !t.active}<span class="badge">inactive</span>{/if}</h2>
					<span class="muted">{t.segmentCount} segment(s) decided</span>
					<div class="actions">
						<button type="button" class="btn btn-sm" disabled={editing !== null} onclick={() => (editing = t.id)}>Edit</button>
						<button type="button" class="btn btn-sm" disabled={editing !== null} onclick={() => (removing = t)}>Delete</button>
					</div>
				</div>
				{#if t.note}<p class="note">{t.note}</p>{/if}
				<table>
					<thead>
						<tr><th>Meaning</th>{#each TARGET_LANGUAGES as l (l.code)}<th class="lang">{l.label}</th>{/each}</tr>
					</thead>
					<tbody>
						{#each t.senses as s (s.id)}
							<tr>
								<td>{s.meaning}</td>
								{#each TARGET_LANGUAGES as l (l.code)}
									<td lang={l.code} class:missing={!s.translations[l.code]}>{s.translations[l.code] ?? '—'}</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		</li>
	{/each}
</ul>

<ConfirmDialog
	open={removing !== null}
	title="Delete “{removing?.term}”?"
	message="Its meanings and every segment decision for it are deleted. Translations already made with it are kept; those made with its instructions get re-translated without them on the next course translation."
	confirmLabel="Delete term"
	onconfirm={remove}
	onclose={() => (removing = null)}
/>

<style>
	.heading {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
	}
	.intro {
		max-width: 80ch;
		color: var(--color-text-secondary);
		margin: 4px 0 16px;
	}
	.panel {
		padding: 16px;
		margin-bottom: 12px;
	}
	.empty {
		color: var(--color-text-muted);
	}
	.terms {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.inactive {
		opacity: 0.65;
	}
	.term-head {
		display: flex;
		align-items: baseline;
		gap: 12px;
	}
	h2 {
		margin: 0;
		font-size: 16px;
	}
	.badge {
		margin-left: 8px;
		font-size: 11px;
		font-weight: 600;
		color: var(--color-text-muted);
	}
	.muted {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.actions {
		margin-left: auto;
		display: flex;
		gap: 6px;
	}
	.note {
		margin: 4px 0 0;
		font-size: 13px;
		color: var(--color-text-secondary);
	}
	table {
		width: 100%;
		margin-top: 8px;
		border-collapse: collapse;
		font-size: 13px;
	}
	th {
		text-align: left;
		font-size: 11px;
		font-weight: 600;
		color: var(--color-text-muted);
		padding: 4px 6px;
	}
	th.lang {
		width: 14%;
	}
	td {
		padding: 4px 6px;
		border-top: 1px solid var(--color-border);
	}
	td.missing {
		color: var(--color-text-muted);
	}
	.error {
		color: var(--color-danger-text);
	}
</style>
