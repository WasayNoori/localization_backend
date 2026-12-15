<script lang="ts">
	import type { CourseStatus } from '../types/catalog';

	let { status }: { status: CourseStatus | null } = $props();
</script>

<span class="pill" class:released={status === 'Released'} class:draft={status === 'Draft'}>
	{status ?? 'No status'}
</span>

<style>
	.pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
		font-weight: 600;
		padding: 3px 10px;
		border-radius: 999px;
		white-space: nowrap;
		background: var(--color-neutral-bg);
		color: var(--color-text-secondary);
	}
	.pill::before {
		content: '';
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: currentColor;
	}
	.released {
		background: var(--color-released-bg);
		color: var(--color-released-text);
	}
	.draft {
		background: var(--color-draft-bg);
		color: var(--color-draft-text);
	}
</style>
