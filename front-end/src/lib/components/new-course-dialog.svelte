<script lang="ts">
	// The New course flow in a modal dialog (Home and the course list open it).
	import NewCourseFlow from '$lib/components/new-course-flow.svelte';

	let { open, onclose }: { open: boolean; onclose: () => void } = $props();
	let dialog: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});
</script>

<dialog bind:this={dialog} aria-labelledby="new-course-title" onclose={onclose}>
	<div class="head">
		<h2 id="new-course-title">New course</h2>
		<button type="button" class="btn btn-icon close" aria-label="Close" onclick={onclose}>✕</button>
	</div>
	{#if open}
		<NewCourseFlow oncancel={onclose} idPrefix="ncd" />
	{/if}
</dialog>

<style>
	dialog {
		width: min(680px, calc(100vw - 24px));
		max-height: calc(100vh - 24px);
		overflow: auto;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		padding: 20px;
		background: var(--color-ground);
	}
	dialog::backdrop {
		background: rgba(22, 25, 29, 0.45);
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 8px;
	}
	h2 {
		margin: 0;
		font-size: 20px;
		font-weight: 600;
	}
	.close {
		min-height: 44px;
		width: 44px;
	}
	@media (max-width: 600px) {
		dialog {
			padding: 14px;
		}
	}
</style>
