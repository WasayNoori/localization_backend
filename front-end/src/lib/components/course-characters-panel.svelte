<script lang="ts">
	// Character counts for a course, counted on demand (button) — nothing is stored, so it always matches the
	// current segments, translations and clips. Remaining work per language with a rough time estimate.
	import { getCourseCharacterCounts } from '$lib/api/courses';
	import { SOURCE_LANGUAGE, TARGET_LANGUAGES } from '$lib/config/languages';
	import { AUDIO_CHARS_PER_MINUTE, TRANSLATION_CHARS_PER_MINUTE } from '$lib/config/estimates';
	import type { CourseCharacterCounts, LanguageCharacterCounts } from '$lib/types/catalog';

	let { courseId }: { courseId: string } = $props();

	const languages = [SOURCE_LANGUAGE, ...TARGET_LANGUAGES];
	const labelOf = (code: string) => languages.find((l) => l.code === code)?.label ?? code.toUpperCase();

	let counts = $state<CourseCharacterCounts | null>(null);
	let loading = $state(false);
	let error = $state<string | null>(null);

	async function count() {
		loading = true;
		error = null;
		try {
			counts = await getCourseCharacterCounts(courseId, languages.map((l) => l.code));
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			loading = false;
		}
	}

	const n = new Intl.NumberFormat();
	const minutesFor = (l: LanguageCharacterCounts) =>
		(l.translation?.remaining ?? 0) / TRANSLATION_CHARS_PER_MINUTE + l.audio.remaining / AUDIO_CHARS_PER_MINUTE;
	function duration(minutes: number): string {
		if (minutes < 1) return minutes > 0 ? '< 1 min' : '—';
		const m = Math.round(minutes);
		return m < 60 ? `~${m} min` : `~${Math.floor(m / 60)} h ${m % 60} min`;
	}
	const totalMinutes = $derived(counts ? counts.languages.reduce((t, l) => t + minutesFor(l), 0) : 0);
	const anyEstimated = $derived(!!counts?.languages.some((l) => l.audio.remainingEstimated > 0));
</script>

<div class="card panel">
	<div class="head">
		<h2>Characters</h2>
		<button type="button" class="btn btn-sm" disabled={loading} onclick={count}
			>{loading ? 'Counting…' : counts ? 'Recount' : 'Count characters'}</button
		>
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if !counts && !error}
		<p class="note">Counts English, translation and audio characters now, for cost and time estimates.</p>
	{/if}
	{#if counts}
		<p class="english">
			<b>{n.format(counts.english.characters)}</b> English characters · {n.format(counts.english.segments)} segments
		</p>
		{#if counts.english.unparsedLessons > 0}
			<p class="note">
				Includes {n.format(counts.english.unparsedCharacters)} from {counts.english.unparsedLessons} unparsed script(s).
			</p>
		{/if}
		{#if counts.english.lessonsWithoutScript > 0}
			<p class="note warn">{counts.english.lessonsWithoutScript} lesson(s) have no script — not counted.</p>
		{/if}
		<table>
			<thead>
				<tr><th></th><th>Translate left</th><th>Audio left</th><th>Time left</th></tr>
			</thead>
			<tbody>
				{#each counts.languages as l (l.language)}
					<tr>
						<th scope="row" class="mono">{labelOf(l.language)}</th>
						<td title={l.translation ? `${n.format(l.translation.done)} done` : 'English is the source'}
							>{l.translation ? n.format(l.translation.remaining) : '—'}</td
						>
						<td
							title="{n.format(l.audio.done)} done{l.audio.remainingEstimated ? ` · ${n.format(l.audio.remainingEstimated)} estimated (×${l.expansionRatio} of English)` : ''}"
							>{n.format(l.audio.remaining)}{#if l.audio.remainingEstimated > 0}*{/if}</td
						>
						<td>{duration(minutesFor(l))}</td>
					</tr>
				{/each}
			</tbody>
			<tfoot>
				<tr><th scope="row">All</th><td></td><td></td><td>{duration(totalMinutes)}</td></tr>
			</tfoot>
		</table>
		<p class="note">
			Translate = English characters (DeepL). Audio = spoken characters (ElevenLabs).
			{#if anyEstimated}* Partly estimated from English — not translated yet.{/if}
			Time at ~{n.format(TRANSLATION_CHARS_PER_MINUTE)}/min translation and ~{n.format(AUDIO_CHARS_PER_MINUTE)}/min audio,
			one language at a time. Hover a number for what's done. Counted {new Date(counts.countedAt).toLocaleTimeString()}.
		</p>
	{/if}
</div>

<style>
	.panel {
		padding: 20px;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		margin-bottom: 12px;
	}
	h2 {
		margin: 0;
		font-size: 15px;
		font-weight: 600;
	}
	.english {
		margin: 0 0 4px;
		font-size: 13px;
	}
	.note {
		margin: 4px 0 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.warn {
		color: var(--color-draft-text);
	}
	.error {
		margin: 0;
		font-size: 13px;
		color: var(--color-danger-text);
	}
	table {
		width: 100%;
		margin-top: 10px;
		border-collapse: collapse;
		font-size: 13px;
	}
	th,
	td {
		padding: 4px 4px;
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	thead th {
		font-size: 11px;
		font-weight: 600;
		color: var(--color-text-muted);
	}
	tbody th,
	tfoot th {
		text-align: left;
		font-weight: 600;
	}
	tfoot th,
	tfoot td {
		border-top: 1px solid var(--color-border);
		font-weight: 600;
	}
</style>
