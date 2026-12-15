<script lang="ts">
	let {
		label,
		percent,
		detail
	}: { label: string; percent: number; detail?: string } = $props();
</script>

<div class="coverage">
	<div class="row">
		<span class="mono">{label}</span>
		<span class="pct">{percent}%</span>
	</div>
	<div
		class="bar"
		role="progressbar"
		aria-label="{label} audio ready"
		aria-valuemin="0"
		aria-valuemax="100"
		aria-valuenow={percent}
	>
		<div style:width="{percent}%"></div>
	</div>
	{#if detail}<div class="detail">{detail}</div>{/if}
</div>

<style>
	.row {
		display: flex;
		justify-content: space-between;
		font-size: 12px;
		margin-bottom: 4px;
	}
	.pct {
		color: var(--color-text-muted);
	}
	.bar {
		height: 6px;
		background: var(--color-border-subtle);
		border-radius: 3px;
		overflow: hidden;
	}
	.bar > div {
		height: 6px;
		background: var(--color-accent);
	}
	.detail {
		font-size: 12px;
		color: var(--color-text-muted);
		margin-top: 6px;
	}
</style>
