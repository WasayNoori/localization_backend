<script lang="ts">
	// Outcome of an action. Partial failure is shown as partial — per-segment
	// errors are always listed, never collapsed into "Done".
	import type { Notice } from '../types/notice';

	let { notice, ondismiss }: { notice: Notice; ondismiss: () => void } = $props();
</script>

<div class="notice {notice.kind}" role={notice.kind === 'error' ? 'alert' : 'status'}>
	<div class="content">
		<strong>{notice.title}</strong>
		{#each notice.lines ?? [] as line}<div>{line}</div>{/each}
		{#if notice.errors?.length}
			<ul>
				{#each notice.errors as error}<li>{error}</li>{/each}
			</ul>
		{/if}
	</div>
	{#if notice.kind !== 'working'}
		<button type="button" class="btn btn-sm" onclick={ondismiss}>Dismiss</button>
	{/if}
</div>

<style>
	.notice {
		display: flex;
		gap: 16px;
		align-items: flex-start;
		justify-content: space-between;
		padding: 12px 16px;
		border-radius: var(--radius-lg);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		margin-bottom: 16px;
	}
	.content {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.success {
		border-color: #9fd3c1;
		background: var(--color-released-bg);
	}
	.partial {
		border-color: #f0c98a;
		background: var(--color-draft-bg);
	}
	.error {
		border-color: #f3b49b;
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
	}
	ul {
		margin: 6px 0 0;
		padding-left: 18px;
		font-size: 13px;
	}
</style>
