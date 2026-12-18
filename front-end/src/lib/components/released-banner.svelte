<script lang="ts">
	// Released courses are read-only (the backend answers 409 to any change).
	// This says so and offers the one way out: set the course back to Draft.
	import { invalidateAll } from '$app/navigation';
	import { updateCourseDetails } from '$lib/api/courses';

	let { courseId }: { courseId: string } = $props();
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function switchToDraft() {
		busy = true;
		error = null;
		try {
			await updateCourseDetails(courseId, { status: 'Draft' });
			await invalidateAll();
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}
</script>

<div class="banner" role="status">
	<span><strong>Released — read-only.</strong> Nothing in this course can be changed (splits, translations, audio, outline, quiz). Switch it to Draft to make changes.</span>
	<button type="button" class="btn btn-sm" disabled={busy} onclick={switchToDraft}>{busy ? 'Switching…' : 'Switch to Draft'}</button>
	{#if error}<span class="error" role="alert">{error}</span>{/if}
</div>

<style>
	.banner {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 16px;
		padding: 10px 16px;
		margin-bottom: 16px;
		border-radius: var(--radius);
		border: 1px solid var(--color-released-text);
		background: var(--color-released-bg);
		color: var(--color-text);
		font-size: 13px;
	}
	.error {
		color: var(--color-danger-text);
	}
</style>
