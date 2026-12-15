<script lang="ts">
	import { SEGMENT_STATUS_LABEL } from '../localization/status-labels';
	import type { SegmentStatus } from '../types/localization';

	/** label overrides the standard one (English tab: "No audio" instead of "Translated"). */
	let { status, label }: { status: SegmentStatus; label?: string } = $props();
</script>

<span class="badge {status}">{label ?? SEGMENT_STATUS_LABEL[status]}</span>

<style>
	.badge {
		display: inline-flex;
		align-items: center;
		font-size: 12px;
		font-weight: 600;
		padding: 3px 8px;
		border-radius: var(--radius-sm);
		white-space: nowrap;
	}
	.audio_ready {
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
	}
	.translated {
		background: var(--color-neutral-bg);
		color: var(--color-text-secondary);
	}
	.qc_failed {
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
	}
	.not_translated {
		background: var(--color-surface);
		color: var(--color-text-muted);
		border: 1px dashed #a9b1bb;
	}
</style>
