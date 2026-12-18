<script lang="ts">
	import ReleasedBanner from '$lib/components/released-banner.svelte';
	import { onDestroy } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { fetchClipAudio } from '$lib/api/clips';
	import { generateLessonLocalization, splitLesson, translateLesson } from '$lib/api/lessons';
	import { describeLoss } from '$lib/localization/split-readiness';
	import { STALE_SPLIT_LABEL } from '$lib/localization/status-labels';
	import SplitTypeSelect from '$lib/components/split-type-select.svelte';
	import type { SplitType } from '$lib/types/catalog';
	import { editSegmentText, overrideSegmentTranslation, retranslateSegment } from '$lib/api/segments';
	import CorrectionForm from '$lib/components/correction-form.svelte';
	import { checkLessonTerms, setSegmentTerm } from '$lib/api/terms';
	import SegmentTerms from '$lib/components/segment-terms.svelte';
	import type { SegmentTermDecision, TermOutcome } from '$lib/types/terms';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
	import RequestDialog from '$lib/components/request-dialog.svelte';
	import ResultNotice from '$lib/components/result-notice.svelte';
	import SegmentStatusBadge from '$lib/components/segment-status-badge.svelte';
	import LocalizedText from '$lib/components/localized-text.svelte';
	import TranslationStatus from '$lib/components/translation-status.svelte';
	import { AUDIO_LANGUAGES, SOURCE_LANGUAGE, findAudioLanguage } from '$lib/config/languages';
	import { audioPercent } from '$lib/localization/coverage';
	import { describeOutcomes, runLessonRequest, type LessonRequestAction } from '$lib/localization/lesson-request';
	import type { SegmentLocalization, SegmentError } from '$lib/types/localization';
	import type { Notice } from '$lib/types/notice';

	let { data } = $props();

	const lesson = $derived(data.localization.lesson);
	const segments = $derived(data.localization.segments);
	const language = $derived(findAudioLanguage(data.language)!);
	/** English tab: the source text has audio but nothing to translate — translation actions hidden. */
	const isSource = $derived(data.language === SOURCE_LANGUAGE.code);
	const courseHref = $derived(`/courses/${encodeURIComponent(data.course.id)}`);

	let notice = $state<Notice | null>(null);
	let busy = $state(false);
	let requestOpen = $state(false);
	let confirmReparse = $state(false);
	/** Translation needs the lesson split from its current script (backend rule); the reason when it isn't. */
	const translateBlocked = $derived(
		lesson.splitStatus === 'split' ? null : lesson.splitStatus === 'stale' ? `${STALE_SPLIT_LABEL} — re-split it first` : 'Split the script first'
	);
	/** Split for the next split; starts as the lesson's own (segments for a new lesson). */
	let splitType = $state<SplitType | ''>('segment');
	$effect.pre(() => {
		splitType = lesson.granularity ?? 'segment';
	});
	const splitLabel = (t: SplitType) => (t === 'sentence' ? 'sentences' : 'segments');
	const switching = $derived(!!lesson.granularity && splitType !== lesson.granularity);
	let selected = $state<string[]>([]);

	// Selection is per language view; drop ids that aren't on screen anymore.
	const selectedVisible = $derived(selected.filter((id) => segments.some((s) => s.id === id)));
	/** Segments whose English was edited after they were translated into this language. */
	const changedIds = $derived(segments.filter((s) => s.translationStale).map((s) => s.id));
	const allSelected = $derived(segments.length > 0 && selectedVisible.length === segments.length);

	const numberOf = (segmentId: string) => {
		const s = segments.find((x) => x.id === segmentId);
		return s ? String(s.sequenceIndex + 1) : segmentId.slice(0, 8);
	};

	const tabPercent = (code: string) =>
		code === data.language
			? Math.round((segments.filter((s) => s.status === 'audio_ready').length / Math.max(segments.length, 1)) * 100)
			: audioPercent(data.coverage, code, segments.length);

	// Ambiguous terms: decisions per segment (language-independent).
	const termsById = $derived(new Map(data.terms.map((t) => [t.id, t])));
	const decisionsFor = (segmentId: string) => data.termDecisions.filter((d) => d.segmentId === segmentId);
	const termCounts = $derived({
		total: data.termDecisions.length,
		unclear: data.termDecisions.filter((d) => d.outcome === 'unclear').length,
		unchecked: data.termDecisions.filter((d) => d.outcome === 'unchecked').length
	});

	const checkTerms = (recheck: boolean) =>
		act(recheck ? 'Asking Claude again about ambiguous terms…' : 'Checking ambiguous terms…', async () => {
			const r = await checkLessonTerms(lesson.id, recheck);
			if (r.error) return { kind: 'error', title: 'Ambiguous-term check failed', lines: [r.error] };
			return {
				kind: 'success',
				title: r.asked ? `Checked ${r.asked} term occurrence(s)` : 'Nothing new to check',
				lines: [
					`${r.outcomes.sense} decided · ${r.outcomes.other} other meaning · ${r.outcomes.unclear} unclear`,
					'Decisions apply when a segment is translated — use Retranslate to apply them to an existing translation.'
				]
			};
		});

	const changeTerm = (d: SegmentTermDecision, outcome: TermOutcome, senseId: string | null) =>
		act(`Saving "${d.term}" for segment ${d.segmentNumber}…`, async () => {
			await setSegmentTerm(d.segmentId, d.termId, outcome, senseId);
			return {
				kind: 'success',
				title: `"${d.term}" in segment ${d.segmentNumber} saved`,
				lines: ['Retranslate the segment (in each language) to apply it to the existing translation.']
			};
		});

	function toggleAll() {
		selected = allSelected ? [] : segments.map((s) => s.id);
	}

	/** Runs an action, shows what happened (including partial failure), then reloads. */
	async function act(working: string, run: () => Promise<Notice>) {
		busy = true;
		notice = { kind: 'working', title: working };
		try {
			notice = await run();
		} catch (err) {
			notice = { kind: 'error', title: 'Request failed', lines: [err instanceof Error ? err.message : String(err)] };
		} finally {
			busy = false;
			await invalidateAll();
		}
	}

	function segmentNotice(title: string, done: string[], errors: SegmentError[], extra: string[] = []): Notice {
		const errs = errors.map((e) => `Segment ${numberOf(e.segmentId)}: ${e.error}`);
		const kind: Notice['kind'] = errs.length === 0 ? 'success' : done.length ? 'partial' : 'error';
		return { kind, title, lines: [`${done.length} segment(s) done`, ...extra], errors: errs };
	}

	const translateSegments = (ids: string[]) =>
		act(`Translating ${ids.length} segment(s) to ${language.name}…`, async () => {
			const r = await translateLesson(lesson.id, data.language, { segmentIds: ids });
			const extra = r.audioStale.length ? [`${r.audioStale.length} clip(s) now out of date — regenerate their audio`] : [];
			return segmentNotice(`Translated to ${language.name}`, r.translated, r.errors, extra);
		});

	const regenerateAudio = (ids: string[]) =>
		act(`Generating audio for ${ids.length} segment(s)…`, async () => {
			// Every segment selected → one whole-lesson call instead of one per segment.
			if (ids.length === segments.length) {
				const r = await generateLessonLocalization(lesson.id, data.language, { force: true });
				return segmentNotice(`Audio regenerated for the whole lesson (${language.label})`, r.succeeded, r.errors);
			}
			const done: string[] = [];
			const errors: SegmentError[] = [];
			for (const id of ids) {
				try {
					const r = await generateLessonLocalization(lesson.id, data.language, { segmentId: id, force: true });
					done.push(...r.succeeded);
					errors.push(...r.errors);
				} catch (err) {
					errors.push({ segmentId: id, error: err instanceof Error ? err.message : String(err) });
				}
			}
			return segmentNotice(`Audio generated (${language.label})`, done, errors);
		});

	const retranslate = (segment: SegmentLocalization) =>
		act(`Retranslating segment ${segment.sequenceIndex + 1}…`, async () => {
			const r = await retranslateSegment(segment.id, data.language);
			return {
				kind: 'success',
				title: `Segment ${segment.sequenceIndex + 1} retranslated`,
				lines: r.hasActiveAudio ? ['Its audio was made from the old text — regenerate audio when ready.'] : []
			};
		});

	/** Segment whose translation is open in the hand-edit form (one at a time). */
	let editingId = $state<string | null>(null);
	const editHint =
		'Stored as is (no DeepL). Course translation keeps it; Retranslate or lesson Translate replace it. Audio is not regenerated.';

	/** Hand override; errors are thrown back to the form so it stays open with the message. */
	async function saveOverride(segment: SegmentLocalization, text: string) {
		const r = await overrideSegmentTranslation(segment.id, data.language, text);
		editingId = null;
		notice = {
			kind: 'success',
			title: `Segment ${segment.sequenceIndex + 1} translation saved`,
			lines: r.hasActiveAudio ? ['Its audio was made from the old text — regenerate audio when ready.'] : []
		};
		await invalidateAll();
	}

	/** Segment whose English is open in the edit form (English tab, one at a time). */
	let editingSourceId = $state<string | null>(null);
	const sourceEditHint =
		'Fixes this segment only, no re-parse. Its translations (hand edits included) and audio in every language go out of date; Translate changed (other language tabs), Generate missing audio or the course translation redo just this segment.';
	const codes = (langs: string[]) => langs.map((l) => l.toUpperCase()).join(', ');

	/** English edit; errors are thrown back to the form so it stays open with the message. */
	async function saveSourceEdit(segment: SegmentLocalization, text: string) {
		const r = await editSegmentText(segment.id, text);
		editingSourceId = null;
		const n = segment.sequenceIndex + 1;
		if (!r.changed) {
			notice = { kind: 'success', title: `Segment ${n}: English unchanged`, lines: [] };
			return;
		}
		const lines: string[] = [];
		if (r.staleTranslations.length) lines.push(`Translations now out of date: ${codes(r.staleTranslations)} — re-translate them.`);
		if (r.staleAudio.length) lines.push(`Audio now out of date: ${codes(r.staleAudio)} — regenerate it.`);
		if (!r.scriptSynced)
			lines.push("The lesson's script wasn't updated (old text not found there exactly once) — a re-parse would bring the old text back.");
		notice = { kind: r.scriptSynced ? 'success' : 'partial', title: `Segment ${n} English updated`, lines };
		await invalidateAll();
	}

	/** Length check flagged DeepL's text but it's fine: send it back unchanged to clear the warning. */
	const acceptAsIs = (segment: SegmentLocalization) =>
		act(`Accepting segment ${segment.sequenceIndex + 1}'s translation…`, async () => {
			await overrideSegmentTranslation(segment.id, data.language, segment.translation!.text);
			return {
				kind: 'success',
				title: `Segment ${segment.sequenceIndex + 1} accepted as is`,
				lines: ['Length warning cleared — audio can be generated now.']
			};
		});

	const split = () => {
		confirmReparse = false;
		// Already split (stale or switching granularity): the confirmation was the resplit consent.
		const resplit = lesson.splitStatus === 'split' || lesson.splitStatus === 'stale';
		act(resplit ? 'Re-splitting script…' : 'Splitting script…', async () => {
			const r = await splitLesson(lesson.id, { type: splitType || undefined, resplit });
			selected = [];
			return { kind: 'success', title: resplit ? 'Re-split' : 'Split', lines: [`${r.segmentCount} ${r.granularity === 'sentence' ? 'sentences' : 'segments'}`] };
		});
	};

	async function submitRequest(req: { languages: string[]; action: LessonRequestAction }) {
		requestOpen = false;
		await act(`Working on ${lesson.lessonName}…`, async () => {
			const outcomes = await runLessonRequest(lesson.id, req.languages, req.action);
			return describeOutcomes(outcomes, (code) => findAudioLanguage(code)?.label ?? code, numberOf);
		});
	}

	// Audio playback: clips are fetched with the API key, played from object URLs.
	const audioUrls = new Map<string, string>();
	let player: HTMLAudioElement | null = null;
	let playingClipId = $state<string | null>(null);
	let loadingClipId = $state<string | null>(null);

	async function togglePlay(clipId: string) {
		if (playingClipId === clipId) {
			player?.pause();
			playingClipId = null;
			return;
		}
		player?.pause();
		try {
			loadingClipId = clipId;
			let url = audioUrls.get(clipId);
			if (!url) {
				url = URL.createObjectURL(await fetchClipAudio(clipId));
				audioUrls.set(clipId, url);
			}
			player = new Audio(url);
			player.onended = () => (playingClipId = null);
			await player.play();
			playingClipId = clipId;
		} catch (err) {
			notice = { kind: 'error', title: 'Could not play audio', lines: [err instanceof Error ? err.message : String(err)] };
		} finally {
			loadingClipId = null;
		}
	}

	onDestroy(() => {
		player?.pause();
		for (const url of audioUrls.values()) URL.revokeObjectURL(url);
	});

	function audioLabel(s: SegmentLocalization): string | null {
		if (!s.translation) return null;
		if (s.status === 'qc_failed') return 'Retry audio';
		if (s.audioStale || s.voiceChanged) return 'Regenerate audio';
		if (s.status === 'translated') return 'Generate audio';
		return null;
	}
</script>

<svelte:head><title>{lesson.lessonName} · {language.label} · Localization</title></svelte:head>

<nav class="breadcrumb" aria-label="Breadcrumb">
	<a href="/courses">Courses</a><span aria-hidden="true">/</span>
	<a href={courseHref}>{data.course.courseName}</a><span aria-hidden="true">/</span>
	{#if data.section}<span>Section {data.section.index}</span><span aria-hidden="true">/</span>{/if}
	<span aria-current="page">{lesson.lessonName}</span>
</nav>

{#if data.course.status === 'Released'}<ReleasedBanner courseId={data.course.id} />{/if}

<fieldset class="lock" disabled={data.course.status === 'Released'}>
<div class="heading">
	<div class="intro">
		<h1 class="page-title lesson-title">
			{#if data.lessonNumber}<span class="mono num">{data.lessonNumber}</span>{/if}<LocalizedText
				english={lesson.lessonName}
				translation={lesson.translation?.lessonName}
				language={data.language}
			/>
		</h1>
		{#if lesson.description}<p class="desc">
				<LocalizedText english={lesson.description} translation={lesson.translation?.description} language={data.language} />
			</p>{/if}
		<TranslationStatus
			language={data.language}
			english={lesson.description ? `${lesson.lessonName} — ${lesson.description}` : lesson.lessonName}
			translated={!!lesson.translation}
			stale={lesson.translation?.stale}
			review={lesson.translation?.review}
			missingLabel="{language.name} name not translated yet — use Course scaffolding on the course page"
		/>
		<p class="meta">
			<span class="mono">{lesson.id}</span> · {segments.length} {lesson.granularity === 'sentence' ? 'segments (one per sentence)' : 'segments'}
			{#if lesson.parsedAt}· split {new Date(lesson.parsedAt).toLocaleDateString()}{/if}
			{#if lesson.splitStatus === 'stale'}<span class="badge-stale">{STALE_SPLIT_LABEL}</span>{/if}
		</p>
		{#if lesson.tags.length}
			<ul class="tags" aria-label="Tags">
				{#each lesson.tags as tag, i (i)}<li>{tag}</li>{/each}
			</ul>
		{/if}
	</div>
	<button
		type="button"
		class="btn btn-primary"
		title={translateBlocked ?? undefined}
		disabled={busy || segments.length === 0 || !!translateBlocked}
		onclick={() => (requestOpen = true)}
	>
		Request lesson translation
	</button>
</div>

{#if lesson.splitStatus === 'not-split' || lesson.splitStatus === 'no-script'}
	<div class="banner">
		{#if lesson.splitStatus === 'not-split'}
			<span>This lesson's script hasn't been split into segments yet.</span>
			<SplitTypeSelect bind:value={splitType} disabled={busy} />
			<button type="button" class="btn btn-sm" disabled={busy} onclick={split}>Split script</button>
		{:else}
			<span>This lesson has no script yet. <a href="/courses/import?courseId={encodeURIComponent(data.course.id)}&mode=files">Upload it</a> as <span class="mono">{lesson.id}.txt</span>.</span>
		{/if}
	</div>
{:else if lesson.splitStatus === 'stale'}
	<div class="banner warn">
		<span>The script changed after these segments were made. Translation is blocked until the lesson is re-split.</span>
		<SplitTypeSelect bind:value={splitType} disabled={busy} />
		<button type="button" class="btn btn-sm" disabled={busy} onclick={() => (confirmReparse = true)}>Re-split…</button>
	</div>
{:else if lesson.granularity}
	<div class="banner subtle">
		<span>Split into {splitLabel(lesson.granularity)}.</span>
		<SplitTypeSelect bind:value={splitType} disabled={busy} label="Change to" />
		<button type="button" class="btn btn-sm" disabled={busy || !switching} onclick={() => (confirmReparse = true)}>Re-split…</button>
	</div>
{/if}

{#if notice}
	<ResultNotice {notice} ondismiss={() => (notice = null)} />
{/if}

{#if segments.length > 0}
	<nav class="tabs" aria-label="Target language">
		{#each AUDIO_LANGUAGES as lang (lang.code)}
			<a href="?lang={lang.code}" aria-current={lang.code === data.language ? 'page' : undefined} data-sveltekit-noscroll>
				<span class="mono">{lang.label}</span> {lang.name} <span class="pct">{tabPercent(lang.code)}%</span>
			</a>
		{/each}
	</nav>

	<div class="card list">
		<div class="toolbar">
			<label class="check">
				<input type="checkbox" checked={allSelected} onchange={toggleAll} />
				<span>Select all</span>
			</label>
			<span class="muted">{selectedVisible.length === 0 ? 'No segments selected' : `${selectedVisible.length} selected`}</span>
			{#if !isSource}
				<button type="button" class="btn btn-sm" title={translateBlocked ?? undefined} disabled={busy || !!translateBlocked || selectedVisible.length === 0} onclick={() => translateSegments(selectedVisible)}>
					Translate selected
				</button>
				{#if changedIds.length}
					<button
						type="button"
						class="btn btn-sm"
						disabled={busy || !!translateBlocked}
						title={translateBlocked ?? 'Segments whose English was edited after they were translated. Text only — regenerate their audio afterwards.'}
						onclick={() => translateSegments(changedIds)}
					>
						Translate changed ({changedIds.length})
					</button>
				{/if}
			{/if}
			<button type="button" class="btn btn-sm" disabled={busy || selectedVisible.length === 0} onclick={() => regenerateAudio(selectedVisible)}>
				Regenerate audio
			</button>
			{#if !isSource && termCounts.total}
				<span class="term-summary" class:warn={termCounts.unclear + termCounts.unchecked > 0}>
					<a href="/terms">Ambiguous terms</a>: {[
						`${termCounts.total} found`,
						termCounts.unclear ? `${termCounts.unclear} unclear` : null,
						termCounts.unchecked ? `${termCounts.unchecked} not checked` : null
					]
						.filter(Boolean)
						.join(' · ')}
				</span>
				<button type="button" class="btn btn-sm" disabled={busy} onclick={() => checkTerms(termCounts.unchecked === 0)}>
					{termCounts.unchecked ? 'Check terms' : 'Ask Claude again'}
				</button>
			{/if}
			<details class="script">
				<summary>Full English script</summary>
				<div class="script-text">
					{#each segments as s (s.id)}<p>{s.sourceText}</p>{/each}
				</div>
			</details>
		</div>

		<div class="segrow head" class:source={isSource} aria-hidden="true">
			<span></span><span>#</span><span>English (source)</span>{#if !isSource}<span>{language.name}</span>{/if}<span>Status</span>
		</div>

		{#each segments as s (s.id)}
			{@const audio = audioLabel(s)}
			<div class="segrow" class:source={isSource} class:selected={selectedVisible.includes(s.id)}>
				<input type="checkbox" value={s.id} bind:group={selected} aria-label="Select segment {s.sequenceIndex + 1}" />
				<span class="mono n">{s.sequenceIndex + 1}</span>
				{#if !isSource}
					<div>
						<p class="text">{s.sourceText}</p>
						<SegmentTerms decisions={decisionsFor(s.id)} terms={termsById} language={data.language} disabled={busy} onchange={changeTerm} />
					</div>
				{/if}
				<div>
					{#if isSource && editingSourceId === s.id}
						<CorrectionForm
							language={SOURCE_LANGUAGE.code}
							fields={[{ key: 'text', label: 'English', value: s.sourceText, multiline: true }]}
							saveLabel="Save English"
							hint={sourceEditHint}
							onsave={(v) => saveSourceEdit(s, v.text)}
							oncancel={() => (editingSourceId = null)}
						/>
					{:else if isSource}
						<p class="text">{s.sourceText}</p>
						{#if s.sourceEditedAt}
							<p class="edited">English edited · {new Date(s.sourceEditedAt).toLocaleDateString()}</p>
						{/if}
					{:else if editingId === s.id}
						<CorrectionForm
							language={language.code}
							fields={[{ key: 'text', label: 'Translation', english: s.sourceText, value: s.translation?.text ?? '', multiline: true }]}
							saveLabel="Save translation"
							hint={editHint}
							onsave={(v) => saveOverride(s, v.text)}
							oncancel={() => (editingId = null)}
						/>
					{:else if s.translation}
						<p class="text" lang={language.code}>{s.translation.text}</p>
						{#if s.translation.editedAt}
							<p class="edited">Edited by hand · {new Date(s.translation.editedAt).toLocaleDateString()}</p>
						{/if}
					{:else}
						<p class="text missing">Not translated yet</p>
					{/if}
					{#if s.status === 'qc_failed' && s.clip?.qcIssues.length}
						<p class="qc">Audio QC: {s.clip.qcIssues.join('; ')}</p>
					{/if}
					{#if s.translation?.lengthWarning}
						<p class="qc">{s.translation.lengthWarning} — no audio until it's retranslated, edited or accepted.</p>
					{/if}
					{#if s.translationStale}
						<p class="qc">The English was edited after this was translated — Translate changed, Retranslate or Generate missing audio redoes it.</p>
					{/if}
					{#if s.audioStale}
						<p class="qc">Audio was made from older text.</p>
					{/if}
					{#if s.voiceChanged}
						<p class="qc">Audio was made with a previous voice — Generate missing audio redoes it.</p>
					{/if}
				</div>
				<div class="status">
					<SegmentStatusBadge status={s.status} label={isSource && s.status === 'translated' ? 'No audio' : undefined} />
					<div class="actions">
						{#if s.clip && s.status === 'audio_ready'}
							<button
								type="button"
								class="btn btn-icon"
								aria-label="{playingClipId === s.clip.id ? 'Pause' : 'Play'} segment {s.sequenceIndex + 1} audio"
								disabled={loadingClipId === s.clip.id}
								onclick={() => togglePlay(s.clip!.id)}
							>
								{#if playingClipId === s.clip.id}
									<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14"></rect><rect x="14" y="5" width="4" height="14"></rect></svg>
								{:else}
									<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"></path></svg>
								{/if}
							</button>
						{/if}
						{#if s.translation && data.language !== 'en'}
							<button type="button" class="btn btn-sm" disabled={busy} onclick={() => retranslate(s)}>Retranslate</button>
							<button
								type="button"
								class="btn btn-sm"
								disabled={busy || editingId === s.id}
								aria-label="Edit segment {s.sequenceIndex + 1} translation"
								onclick={() => (editingId = s.id)}>Edit</button
							>
							{#if s.translation.lengthWarning}
								<button type="button" class="btn btn-sm" disabled={busy} onclick={() => acceptAsIs(s)}>Accept as is</button>
							{/if}
						{:else if !s.translation}
							<button type="button" class="btn btn-sm" title={translateBlocked ?? undefined} disabled={busy || !!translateBlocked} onclick={() => translateSegments([s.id])}>Translate</button>
						{/if}
						{#if isSource}
							<button
								type="button"
								class="btn btn-sm"
								disabled={busy || editingSourceId === s.id}
								aria-label="Edit segment {s.sequenceIndex + 1} English"
								onclick={() => (editingSourceId = s.id)}>Edit</button
							>
						{/if}
						{#if audio}
							<button type="button" class="btn btn-sm" disabled={busy} onclick={() => regenerateAudio([s.id])}>{audio}</button>
						{/if}
					</div>
				</div>
			</div>
		{/each}
	</div>

{/if}
</fieldset>

<RequestDialog
	open={requestOpen}
	scopeLabel="Lesson {data.lessonNumber ?? ''} {lesson.lessonName} · {segments.length} segments"
	initialLanguages={[data.language]}
	languageHint={(code) => `${tabPercent(code)}% audio ready`}
	onsubmit={submitRequest}
	onclose={() => (requestOpen = false)}
/>

<ConfirmDialog
	open={confirmReparse}
	title={switching ? `Split this lesson into ${splitLabel(splitType || 'segment')}?` : 'Re-split this lesson?'}
	message={`Re-splitting rebuilds the ${splitLabel(splitType || 'segment')} from the current script and deletes ${lesson.resplitLoss ? describeLoss(lesson.resplitLoss) : 'every translation and audio clip'} for this lesson, in all languages — they have to be translated and voiced again (DeepL and ElevenLabs cost). Box files aren't deleted: clips get new versions.`}
	confirmLabel="Re-split and delete"
	onconfirm={split}
	onclose={() => (confirmReparse = false)}
/>

<style>
	.lock {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
	}
	.heading {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		flex-wrap: wrap;
		gap: 16px 24px;
		margin-bottom: 20px;
	}
	.intro {
		max-width: 760px;
	}
	.lesson-title {
		font-size: 26px;
	}
	.num {
		font-size: 18px;
		color: var(--color-text-muted);
		font-weight: 500;
		margin-right: 10px;
	}
	.desc {
		margin: 6px 0 0;
		color: var(--color-text-secondary);
	}
	.badge-stale {
		margin-left: 6px;
		padding: 1px 8px;
		border-radius: 999px;
		font-size: 12px;
		font-weight: 600;
		background: var(--color-draft-bg);
		color: var(--color-draft-text);
	}
	.meta {
		margin: 6px 0 0;
		color: var(--color-text-muted);
		font-size: 13px;
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		list-style: none;
		margin: 10px 0 0;
		padding: 0;
	}
	.tags li {
		font-size: 12px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--color-neutral-bg);
		color: var(--color-text-secondary);
	}
	.banner {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 16px;
		margin-bottom: 16px;
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
	}
	.banner.subtle {
		flex-wrap: wrap;
		padding: 6px 12px;
		font-size: 13px;
		color: var(--color-text-muted);
		background: none;
	}
	.banner.warn {
		background: var(--color-draft-bg);
		border-color: #f0c98a;
		color: var(--color-draft-text);
	}
	.tabs {
		display: flex;
		gap: 20px;
		border-bottom: 1px solid var(--color-border);
	}
	.tabs a {
		padding: 10px 4px;
		border-bottom: 2px solid transparent;
		margin-bottom: -1px;
		color: var(--color-text-muted);
		text-decoration: none;
		font-weight: 500;
	}
	.tabs a[aria-current='page'] {
		color: var(--color-text);
		border-bottom-color: var(--color-accent);
	}
	.pct {
		font-weight: 400;
		color: var(--color-text-muted);
	}
	.list {
		border-top: 0;
		border-radius: 0 0 var(--radius-lg) var(--radius-lg);
	}
	.toolbar {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 12px;
		padding: 12px 20px;
		background: var(--color-surface-muted);
	}
	.check {
		display: flex;
		gap: 8px;
		align-items: center;
		font-size: 13px;
		cursor: pointer;
	}
	.term-summary {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.term-summary.warn {
		color: var(--color-draft-text);
	}
	.muted {
		color: var(--color-text-muted);
		font-size: 13px;
	}
	.script {
		margin-left: auto;
		font-size: 13px;
	}
	.script summary {
		cursor: pointer;
		color: var(--color-accent);
	}
	.script-text {
		position: absolute;
		right: 32px;
		z-index: 5;
		width: min(520px, calc(100vw - 64px));
		max-height: 60vh;
		overflow: auto;
		margin-top: 8px;
		padding: 16px 20px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.12);
		font-size: 14px;
		line-height: 1.65;
	}
	.script-text p {
		margin: 0 0 10px;
	}
	.segrow {
		display: grid;
		grid-template-columns: 24px 32px minmax(0, 1fr) minmax(0, 1fr) 210px;
		gap: 16px;
		padding: 16px 20px;
		border-top: 1px solid var(--color-border-subtle);
		align-items: start;
	}
	.segrow.source {
		grid-template-columns: 24px 32px minmax(0, 1fr) 210px;
	}
	.segrow.selected {
		background: #f3f6fd;
	}
	.head {
		padding-top: 10px;
		padding-bottom: 10px;
		font-size: 12px;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.n {
		font-size: 12px;
		color: var(--color-text-muted);
		padding-top: 2px;
	}
	.text {
		margin: 0;
	}
	.edited {
		margin: 6px 0 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.missing {
		color: var(--color-text-muted);
		font-style: italic;
	}
	.qc {
		margin: 8px 0 0;
		font-size: 12px;
		color: var(--color-danger-text);
	}
	.status {
		display: flex;
		flex-direction: column;
		gap: 8px;
		align-items: flex-start;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	input[type='checkbox'] {
		width: 16px;
		height: 16px;
		margin: 2px 0 0;
		accent-color: var(--color-accent);
	}
	@media (max-width: 900px) {
		.segrow {
			grid-template-columns: 24px 32px minmax(0, 1fr);
		}
		.segrow > :nth-child(n + 4) {
			grid-column: 3;
		}
		.head {
			display: none;
		}
	}
</style>
