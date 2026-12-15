<script lang="ts">
	interface Props {
		open: boolean;
		title: string;
		/** What will be lost — shown verbatim. */
		message: string;
		confirmLabel: string;
		onconfirm: () => void;
		onclose: () => void;
	}

	let { open, title, message, confirmLabel, onconfirm, onclose }: Props = $props();
	let dialog: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});
</script>

<dialog bind:this={dialog} aria-labelledby="confirm-title" onclose={onclose}>
	<h2 id="confirm-title">{title}</h2>
	<p>{message}</p>
	<div class="actions">
		<button type="button" class="btn" onclick={onclose}>Cancel</button>
		<button type="button" class="btn btn-danger" onclick={onconfirm}>{confirmLabel}</button>
	</div>
</dialog>

<style>
	dialog {
		width: 460px;
		max-width: calc(100% - 32px);
		border: 0;
		border-radius: 10px;
		padding: 24px;
		box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25);
		color: var(--color-text);
	}
	dialog::backdrop {
		background: rgba(22, 25, 29, 0.45);
	}
	h2 {
		margin: 0 0 8px;
		font-size: 18px;
	}
	p {
		margin: 0 0 20px;
		color: var(--color-text-secondary);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
