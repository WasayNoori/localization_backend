<script lang="ts">
	// Every language of the course in one table: translation and audio progress
	// (% of segments, counts), voice,
	// outline, quiz and audit. Row links are shortcuts only; actions live in the
	// Next step card and the sections below.
	import AudioAuditSummary from '$lib/components/audio-audit-summary.svelte';
	import StatusChip from '$lib/components/status-chip.svelte';
	import { AUDIO_LANGUAGES, SOURCE_LANGUAGE } from '$lib/config/languages';
	import { factsFor, type ChipTone, type CourseFacts, type CourseSection } from '$lib/localization/pipeline';
	import type { LanguageVoiceSettings } from '$lib/types/voice-settings';

	interface Props {
		facts: CourseFacts;
		voices: LanguageVoiceSettings[] | null;
		voiceNames: Record<string, string>;
		onopen: (section: CourseSection) => void;
		/** Shows what Claude flagged in that language (the "N flagged" outline chip). */
		onflagged: (code: string) => void;
	}
	let { facts, voices, voiceNames, onopen, onflagged }: Props = $props();

	const fmt = new Intl.NumberFormat();
	type Cell = { label: string; tone: ChipTone };
	const JOB: Record<string, Cell> = {
		pending: { label: 'Queued', tone: 'running' },
		running: { label: 'Running…', tone: 'running' },
		failed: { label: 'Failed', tone: 'attention' }
	};

	/** Segment progress for one column: a bar with % and counts, plus the latest job's state when it's queued, running or failed. */
	type Progress = { done: number; percent: number; job?: Cell };
	const percentOf = (n: number) => (facts.segmentCount ? Math.floor((n / facts.segmentCount) * 100) : 0);
	function translation(code: string): Progress | null {
		if (code === SOURCE_LANGUAGE.code) return null;
		const l = factsFor(facts, code);
		return { done: l.translated, percent: percentOf(l.translated), job: JOB[l.latestJobs.translate ?? ''] };
	}
	function audio(code: string): Progress {
		const l = factsFor(facts, code);
		return { done: l.audioReady, percent: percentOf(l.audioReady), job: JOB[l.latestJobs.generate ?? ''] };
	}
	function outline(code: string): Cell {
		if (code === SOURCE_LANGUAGE.code) return { label: 'Source', tone: 'todo' };
		const s = factsFor(facts, code).scaffolding ?? { translated: 0, flagged: 0 };
		if (s.flagged) return { label: `${s.flagged} flagged`, tone: 'attention' };
		if (s.translated >= facts.scaffoldingTotal) return { label: 'Done', tone: 'done' };
		return { label: `${s.translated}/${facts.scaffoldingTotal}`, tone: s.translated ? 'progress' : 'todo' };
	}
	function quiz(code: string): Cell {
		if (code === SOURCE_LANGUAGE.code) return { label: '—', tone: 'todo' };
		if (!facts.mondayBoardId) return { label: 'No board', tone: 'todo' };
		const status = factsFor(facts, code).latestJobs.quiz;
		if (status === 'completed') return { label: 'Done', tone: 'done' };
		return JOB[status ?? ''] ?? { label: 'Not started', tone: 'todo' };
	}
	/** Problems (something wrong) outrank missing work (not done yet — neutral, never an error). */
	function audit(code: string): Cell {
		const a = factsFor(facts, code).audit;
		if (!a) return { label: 'Not run', tone: 'todo' };
		if (a.outdated) return { label: 'Out of date — re-run', tone: 'todo' };
		if (a.ok) return { label: 'Passed', tone: 'done' };
		if (a.problems) return { label: `${a.problems} problem(s)`, tone: 'attention' };
		return { label: `${a.missing} missing`, tone: 'todo' };
	}
	/** The language whose audit findings are shown under its row. */
	let openAudit = $state<string | null>(null);
	const COLUMNS = 9;
	const voiceOf = (code: string) => {
		const v = voices?.find((x) => x.targetLanguage === code);
		return voices === null ? '…' : v ? (voiceNames[v.voiceId] ?? v.voiceId) : 'Not set';
	};
</script>

<section class="card grid" aria-labelledby="languages-title">
	<h2 id="languages-title">Languages</h2>
	<div class="scroll">
		<table>
			<thead>
				<tr>
					<th scope="col">Language</th>
					<th scope="col">Translation</th>
					<th scope="col">Audio</th>
					<th scope="col">Voice</th>
					<th scope="col">Outline</th>
					<th scope="col">Quiz</th>
					<th scope="col">Audit</th>
					<th scope="col"><span class="visually-hidden">Shortcuts</span></th>
				</tr>
			</thead>
			<tbody>
				{#each AUDIO_LANGUAGES as lang (lang.code)}
					{@const cells = [translation(lang.code), audio(lang.code)]}
					{@const a = audit(lang.code)}
					{@const detail = factsFor(facts, lang.code).audit?.detail}
					<tr class:off={!facts.production.includes(lang.code)}>
						<th scope="row"><span class="mono">{lang.label}</span> {lang.name}</th>
						{#each cells as p, i (i)}
							<td>
								{#if p === null}
									<StatusChip label="Source" tone="todo" />
								{:else}
									<span class="progress">
										<span
											class="meter"
											class:full={p.percent === 100}
											role="progressbar"
											aria-label="{lang.name} {i === 0 ? 'translation' : 'audio'}"
											aria-valuemin="0"
											aria-valuemax="100"
											aria-valuenow={p.percent}
										><span style:width="{p.percent}%"></span></span>
										<span class="pct">{p.percent}%</span>
										<span class="count">{fmt.format(p.done)}/{fmt.format(facts.segmentCount)}</span>
										{#if p.job}<StatusChip label={p.job.label} tone={p.job.tone} />{/if}
									</span>
								{/if}
							</td>
						{/each}
						<td class="voice">{voiceOf(lang.code)}</td>
						<td>
							{#if factsFor(facts, lang.code).scaffolding?.flagged}
								<button type="button" class="chip-button tap" title="Show what Claude flagged in {lang.name}" onclick={() => onflagged(lang.code)}>
									<StatusChip label={outline(lang.code).label} tone={outline(lang.code).tone} />
								</button>
							{:else}
								<StatusChip label={outline(lang.code).label} tone={outline(lang.code).tone} />
							{/if}
						</td>
						<td><StatusChip label={quiz(lang.code).label} tone={quiz(lang.code).tone} /></td>
						<td>
							{#if detail}
								<button
									type="button"
									class="chip-button tap"
									aria-expanded={openAudit === lang.code}
									aria-controls="audit-{lang.code}"
									title="Show the audit's findings"
									onclick={() => (openAudit = openAudit === lang.code ? null : lang.code)}
								>
									<StatusChip label={a.label} tone={a.tone} />
									<span class="caret" aria-hidden="true">{openAudit === lang.code ? '▴' : '▾'}</span>
								</button>
							{:else}
								<StatusChip label={a.label} tone={a.tone} />
							{/if}
						</td>
						<td class="links">
							{#if lang.code !== SOURCE_LANGUAGE.code}
								<a class="tap" href="?lang={lang.code}" data-sveltekit-noscroll>Titles</a>
								<button type="button" class="link tap" onclick={() => onopen('requests')}>Jobs</button>
							{/if}
						</td>
					</tr>
					{#if openAudit === lang.code && detail}
							<tr class="findings" id="audit-{lang.code}">
								<td colspan={COLUMNS}><AudioAuditSummary audit={detail} label="{lang.name} audit" open /></td>
							</tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>
	<p class="note">Greyed rows have no voice in Settings, so they aren't counted in the steps above.</p>
</section>

<style>
	.grid {
		padding: 20px;
	}
	h2 {
		margin: 0 0 8px;
		font-size: 15px;
		font-weight: 600;
	}
	.scroll {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 13px;
	}
	th,
	td {
		text-align: left;
		padding: 4px 10px;
		border-top: 1px solid var(--color-border-subtle);
		white-space: nowrap;
	}
	thead th {
		border-top: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--color-text-muted);
	}
	tbody th {
		font-weight: 600;
	}
	.off th,
	.off td {
		opacity: 0.6;
	}
	.progress {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.meter {
		display: inline-block;
		width: 72px;
		height: 6px;
		border-radius: 3px;
		background: var(--color-border-subtle);
		overflow: hidden;
	}
	.meter > span {
		display: block;
		height: 6px;
		background: var(--color-accent);
		opacity: 0.6;
	}
	.meter.full > span {
		opacity: 1;
	}
	.pct {
		min-width: 3.5ch;
		font-weight: 600;
	}
	.count {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.voice {
		color: var(--color-text-secondary);
	}
	.links {
		display: flex;
		gap: 12px;
	}
	.link {
		border: 0;
		background: none;
		padding: 0;
		font: inherit;
		color: var(--color-accent);
		text-decoration: underline;
		cursor: pointer;
	}
	.chip-button {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 0;
		background: none;
		padding: 0;
		font: inherit;
		cursor: pointer;
	}
	.caret {
		font-size: 11px;
		color: var(--color-text-muted);
	}
	.findings td {
		border-top: 0;
		padding-bottom: 10px;
		white-space: normal;
	}
	.note {
		margin: 8px 0 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
</style>
