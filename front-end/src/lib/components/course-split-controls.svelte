<script lang="ts">
	// Starts the course split job (POST /courses/:courseId/parse): lessons not
	// split yet are split, proofread first if ticked. Re-splitting lessons whose
	// script changed deletes their translations and audio, so that path previews
	// the loss (dryRun) and asks for confirmation first.
	import { ApiError } from '$lib/api/api-client';
	import { previewCourseSplit, startCourseSplit } from '$lib/api/jobs';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
	import SplitTypeSelect from '$lib/components/split-type-select.svelte';
	import { describeLoss } from '$lib/localization/split-readiness';
	import type { CourseReadiness, CourseSplitOptions, SplitType } from '$lib/types/catalog';
	import type { ProcessingJob } from '$lib/types/jobs';

	interface Props {
		courseId: string;
		readiness: CourseReadiness;
		/** A split job is pending or running for this course. */
		running: boolean;
		/** The job started — or, on 409, the active job that blocks it. */
		onstarted: (job: ProcessingJob) => void;
	}
	let { courseId, readiness, running, onstarted }: Props = $props();

	let granularity = $state<SplitType | ''>('');
	let proofread = $state(true);
	let resplitStale = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let confirm = $state<{ message: string } | null>(null);

	const count = $derived(readiness.notSplit + (resplitStale ? readiness.stale : 0));
	const options = (): CourseSplitOptions => ({ granularity: granularity || undefined, proofread, resplitStale });
	const isJobStarted = (b: unknown): b is { job: ProcessingJob } => typeof b === 'object' && b !== null && 'job' in b;

	async function request() {
		error = null;
		if (!resplitStale || readiness.stale === 0) return start();
		busy = true;
		try {
			const plan = await previewCourseSplit(courseId, options());
			const resplit = plan.lessons.filter((l) => l.action === 'resplit').map((l) => l.lessonId);
			if (!resplit.length) return start();
			confirm = {
				message:
					`Re-splitting ${resplit.length} lesson(s) whose script changed (${resplit.join(', ')}) deletes ${describeLoss(plan.totals.loss)}, ` +
					`in every language. They have to be translated and voiced again (DeepL and ElevenLabs cost). ` +
					(plan.totals.split ? `${plan.totals.split} lesson(s) not split yet are split too.` : '')
			};
		} catch (err) {
			error = `Preview failed: ${err instanceof Error ? err.message : String(err)}`;
		} finally {
			busy = false;
		}
	}

	async function start() {
		confirm = null;
		busy = true;
		try {
			onstarted((await startCourseSplit(courseId, options())).job);
		} catch (err) {
			if (err instanceof ApiError && err.status === 409 && isJobStarted(err.body)) {
				error = err.message;
				if (err.body.job.type === 'parse') onstarted(err.body.job);
			} else error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}
</script>

<fieldset class="split">
	<legend>Split scripts</legend>
	<SplitTypeSelect bind:value={granularity} allowKeep label="Split into" disabled={busy || running} />
	<label class="check"><input type="checkbox" bind:checked={proofread} disabled={busy || running} /> Check scripts for typos first</label>
	<label class="check" title="Deletes those lessons' translations and audio — you'll see how much before confirming.">
		<input type="checkbox" bind:checked={resplitStale} disabled={busy || running || readiness.stale === 0} />
		Re-split {readiness.stale} lesson(s) whose script changed
	</label>
	<button type="button" class="btn btn-sm" disabled={busy || running || count === 0} onclick={request}>
		{busy ? 'Checking…' : count ? `Split ${count} lesson(s)` : 'Nothing to split'}
	</button>
	{#if error}<p class="msg error" role="alert">{error}</p>{/if}
</fieldset>

<ConfirmDialog
	open={!!confirm}
	title="Re-split lessons and delete their work?"
	message={confirm?.message ?? ''}
	confirmLabel="Re-split and delete"
	onconfirm={start}
	onclose={() => (confirm = null)}
/>

<style>
	.split {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 8px 12px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md, 8px);
		padding: 8px 12px 10px;
		margin: 0 0 12px;
	}
	legend {
		font-size: 12px;
		font-weight: 600;
		padding: 0 4px;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
	}
	.msg.error {
		flex-basis: 100%;
		margin: 0;
		font-size: 13px;
		color: var(--color-danger-text);
	}
</style>
