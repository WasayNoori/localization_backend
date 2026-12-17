<script lang="ts">
	// Every language of the course in one table: translation, audio, voice,
	// outline, quiz and audit. Row links are shortcuts only; actions live in the
	// Next step card and the sections below.
	import StatusChip from '$lib/components/status-chip.svelte';
	import { AUDIO_LANGUAGES, SOURCE_LANGUAGE } from '$lib/config/languages';
	import { factsFor, isTranslated, isVoiced, type ChipTone, type CourseFacts, type CourseSection } from '$lib/localization/pipeline';
	import type { LanguageVoiceSettings } from '$lib/types/voice-settings';

	interface Props {
		facts: CourseFacts;
		voices: LanguageVoiceSettings[] | null;
		voiceNames: Record<string, string>;
		onopen: (section: CourseSection) => void;
	}
	let { facts, voices, voiceNames, onopen }: Props = $props();

	const fmt = new Intl.NumberFormat();
	type Cell = { label: string; tone: ChipTone };
	const JOB: Record<string, Cell> = {
		pending: { label: 'Queued', tone: 'running' },
		running: { label: 'Running…', tone: 'running' },
		failed: { label: 'Failed', tone: 'attention' }
	};

	function translation(code: string): Cell {
		if (code === SOURCE_LANGUAGE.code) return { label: 'Source', tone: 'todo' };
		const l = factsFor(facts, code);
		const job = JOB[l.latestJobs.translate ?? ''];
		if (job) return job;
		if (isTranslated(facts, code)) return { label: 'Done', tone: 'done' };
		if (l.translated > 0) return { label: `${fmt.format(l.translated)}/${fmt.format(facts.segmentCount)}`, tone: 'progress' };
		return { label: 'Not started', tone: 'todo' };
	}
	function audio(code: string): Cell {
		const l = factsFor(facts, code);
		const job = JOB[l.latestJobs.generate ?? ''];
		if (job) return job;
		if (isVoiced(facts, code)) return { label: `${fmt.format(l.audioReady)}/${fmt.format(facts.segmentCount)}`, tone: 'done' };
		return { label: `${fmt.format(l.audioReady)}/${fmt.format(facts.segmentCount)}`, tone: l.audioReady ? 'progress' : 'todo' };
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
	function audit(code: string): Cell {
		const a = factsFor(facts, code).audit;
		if (!a) return { label: 'Not run', tone: 'todo' };
		return a.ok ? { label: 'Passed', tone: 'done' } : { label: `${a.problems} problem(s)`, tone: 'attention' };
	}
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
					<tr class:off={!facts.production.includes(lang.code)}>
						<th scope="row"><span class="mono">{lang.label}</span> {lang.name}</th>
						{#each cells as c, i (i)}<td><StatusChip label={c.label} tone={c.tone} /></td>{/each}
						<td class="voice">{voiceOf(lang.code)}</td>
						{#each [outline(lang.code), quiz(lang.code), audit(lang.code)] as c, i (i)}<td><StatusChip label={c.label} tone={c.tone} /></td>{/each}
						<td class="links">
							{#if lang.code !== SOURCE_LANGUAGE.code}
								<a class="tap" href="?lang={lang.code}" data-sveltekit-noscroll>Titles</a>
								<button type="button" class="link tap" onclick={() => onopen('requests')}>Jobs</button>
							{/if}
						</td>
					</tr>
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
	.note {
		margin: 8px 0 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
</style>
