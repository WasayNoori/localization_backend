<script lang="ts">
	// A short status with a tone (done / in progress / running / needs attention / not started).
	import type { ChipTone } from '../localization/pipeline';

	let { label, tone }: { label: string; tone: ChipTone } = $props();
</script>

<span class="chip {tone}">{label}</span>

<style>
	.chip {
		display: inline-block;
		font-size: 12px;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 999px;
		white-space: nowrap;
		background: var(--color-neutral-bg);
		color: var(--color-text-secondary);
	}
	.done {
		background: var(--color-released-bg);
		color: var(--color-released-text);
	}
	.progress,
	.running {
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
	}
	.attention {
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
	}
	.todo {
		color: var(--color-text-muted);
	}
</style>
