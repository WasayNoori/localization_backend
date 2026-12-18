<script lang="ts">
	// The seven localization steps with each one's state for this course. State is
	// always written out (not colour alone); a step needing attention says why.
	// Each tile is a button that takes you to where that step is done or fixed.
	import { PIPELINE_STEPS, type StepId, type StepState } from '../localization/pipeline';

	interface Props {
		states: Record<StepId, StepState>;
		reasons?: Partial<Record<StepId, string>>;
		onselect?: (step: StepId) => void;
	}
	let { states, reasons = {}, onselect }: Props = $props();

	const LABEL: Record<StepState, string> = { done: 'Done', current: 'Current', attention: 'Needs attention', todo: 'Not started' };
</script>

<ol class="stepper" aria-label="Localization steps">
	{#each PIPELINE_STEPS as step, i (step.id)}
		{@const state = states[step.id]}
		<li class={state} aria-current={state === 'current' ? 'step' : undefined}>
			<button type="button" class="tile tap" onclick={() => onselect?.(step.id)} title="Go to {step.label}">
				<span class="n" aria-hidden="true">{state === 'done' ? '✓' : state === 'attention' ? '!' : i + 1}</span>
				<span class="text">
					<span class="label">{step.label}</span>
					<span class="state">{state === 'attention' && reasons[step.id] ? reasons[step.id] : LABEL[state]}</span>
				</span>
			</button>
		</li>
	{/each}
</ol>

<style>
	.stepper {
		list-style: none;
		margin: 0 0 16px;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 8px;
	}
	li {
		border-radius: var(--radius);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		min-height: 44px;
	}
	.tile {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		height: 100%;
		padding: 8px 10px;
		border: 0;
		border-radius: var(--radius);
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}
	.tile:hover {
		background: var(--color-surface-muted);
	}
	.n {
		flex: none;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-size: 12px;
		font-weight: 700;
		background: var(--color-neutral-bg);
		color: var(--color-text-muted);
	}
	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.label {
		font-weight: 600;
		font-size: 13px;
	}
	.state {
		font-size: 11px;
		color: var(--color-text-muted);
	}
	.done .n {
		background: var(--color-released-bg);
		color: var(--color-released-text);
	}
	.current {
		border-color: var(--color-accent);
		box-shadow: inset 0 0 0 1px var(--color-accent);
	}
	.current .n {
		background: var(--color-accent);
		color: #ffffff;
	}
	.current .state {
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.attention {
		border-color: var(--color-danger-text);
	}
	.attention .n {
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
	}
	.attention .state {
		color: var(--color-danger-text);
		font-weight: 600;
	}
	@media (max-width: 1000px) {
		.stepper {
			grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
		}
	}
</style>
