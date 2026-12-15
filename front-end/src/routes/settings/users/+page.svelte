<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { createUser, deleteUser, resetPassword } from '$lib/api/auth';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
	import type { IssuedPassword, LocalUser } from '$lib/types/auth';

	let { data } = $props();

	let username = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);
	/** Shown once after create/reset — the backend never returns it again. */
	let issued = $state<IssuedPassword | null>(null);
	let copied = $state(false);
	let removing = $state<LocalUser | null>(null);
	let resetting = $state<LocalUser | null>(null);

	const fmt = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

	async function run(action: () => Promise<IssuedPassword | void>) {
		busy = true;
		error = null;
		copied = false;
		try {
			const result = await action();
			if (result) issued = result;
			await invalidateAll();
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	async function add(event: SubmitEvent) {
		event.preventDefault();
		await run(async () => {
			const result = await createUser(username, password || undefined);
			username = '';
			password = '';
			return result;
		});
	}

	async function confirmRemove() {
		const user = removing;
		removing = null;
		if (user) await run(() => deleteUser(user.id));
	}

	async function confirmReset() {
		const user = resetting;
		resetting = null;
		if (user) await run(() => resetPassword(user.id));
	}

	async function copy() {
		if (!issued) return;
		await navigator.clipboard.writeText(issued.password);
		copied = true;
	}
</script>

<svelte:head><title>Users · Localization</title></svelte:head>

<h1 class="page-title">Users</h1>
<p class="intro">
	Logins for this app until company sign-in (Entra ID) is set up. Everyone can use the whole app; only admins see this page.
	Passwords are shown once, right after you create or reset them — send them to the person yourself.
</p>

{#if issued}
	<div class="issued" role="status">
		<div>
			Password for <strong>{issued.username}</strong>:
			<span class="mono password">{issued.password}</span>
			<div class="muted">Copy it now — it won't be shown again.</div>
		</div>
		<div class="issued-actions">
			<button type="button" class="btn btn-sm" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
			<button type="button" class="btn btn-sm" onclick={() => (issued = null)}>Done</button>
		</div>
	</div>
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}

<div class="card">
	<table>
		<thead>
			<tr><th>Username</th><th>Role</th><th>Created</th><th>Password set</th><th><span class="visually-hidden">Actions</span></th></tr>
		</thead>
		<tbody>
			{#each data.users as user (user.id)}
				<tr>
					<td class="mono">{user.username}</td>
					<td>{user.role === 'admin' ? 'Admin' : 'User'}</td>
					<td>{fmt(user.createdAt)}</td>
					<td>{fmt(user.passwordChangedAt)}</td>
					<td class="actions">
						{#if user.role !== 'admin'}
							<button type="button" class="btn btn-sm" disabled={busy} onclick={() => (resetting = user)}>Reset password</button>
							<button type="button" class="btn btn-sm" disabled={busy} onclick={() => (removing = user)}>Remove</button>
						{:else}
							<span class="muted">Managed with the CLI</span>
						{/if}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<h2 class="section-heading">Add a login</h2>
<form class="add" onsubmit={add}>
	<div class="field">
		<label for="new-username">Username</label>
		<input id="new-username" class="mono" bind:value={username} autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="e.g. jane" required />
	</div>
	<div class="field">
		<label for="new-password">Password <span class="muted">(optional, min 10)</span></label>
		<input id="new-password" class="mono" bind:value={password} autocomplete="new-password" placeholder="Leave empty to generate one" />
	</div>
	<button type="submit" class="btn btn-primary" disabled={busy || !username.trim()}>Add login</button>
</form>

<ConfirmDialog
	open={removing !== null}
	title="Remove “{removing?.username}”?"
	message="They're logged out at once and can't log in again. Their work in the app stays."
	confirmLabel="Remove login"
	onconfirm={confirmRemove}
	onclose={() => (removing = null)}
/>
<ConfirmDialog
	open={resetting !== null}
	title="Reset the password for “{resetting?.username}”?"
	message="A new password is generated and shown once. Their old password stops working and they're logged out everywhere."
	confirmLabel="Reset password"
	onconfirm={confirmReset}
	onclose={() => (resetting = null)}
/>

<style>
	.intro {
		max-width: 75ch;
		color: var(--color-text-secondary);
		margin: 4px 0 16px;
	}
	.issued {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 16px;
		padding: 12px 16px;
		margin-bottom: 16px;
		border-radius: var(--radius-lg);
		background: var(--color-released-bg);
		color: var(--color-released-text);
	}
	.password {
		font-size: 16px;
		margin-left: 6px;
		user-select: all;
	}
	.issued-actions {
		display: flex;
		gap: 8px;
	}
	.error {
		padding: 8px 12px;
		border-radius: var(--radius-sm);
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
		margin: 0 0 12px;
	}
	.muted {
		color: var(--color-text-muted);
		font-weight: 400;
		font-size: 13px;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 14px;
	}
	th,
	td {
		text-align: left;
		padding: 10px 14px;
		border-bottom: 1px solid var(--color-border-subtle);
	}
	th {
		font-size: 13px;
		font-weight: 600;
		color: var(--color-text-secondary);
	}
	tbody tr:last-child td {
		border-bottom: 0;
	}
	.actions {
		display: flex;
		gap: 8px;
		justify-content: flex-end;
	}
	.section-heading {
		font-size: 16px;
		margin: 24px 0 10px;
	}
	.add {
		display: flex;
		gap: 12px;
		align-items: flex-end;
		flex-wrap: wrap;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	label {
		font-size: 13px;
		font-weight: 600;
	}
	input {
		font: inherit;
		font-size: 14px;
		padding: 7px 9px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		min-width: 240px;
	}
</style>
