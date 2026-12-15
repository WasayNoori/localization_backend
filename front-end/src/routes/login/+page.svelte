<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { login } from '$lib/api/auth';

	let username = $state('');
	let password = $state('');
	let busy = $state(false);
	let message = $state<string | null>(null);

	/** Only paths on this site — never an absolute or protocol-relative URL. */
	const next = $derived.by(() => {
		const n = page.url.searchParams.get('next') ?? '/courses';
		return n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/login') ? n : '/courses';
	});

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		message = null;
		try {
			await login(username, password);
			await goto(next, { invalidateAll: true });
		} catch (err) {
			message = err instanceof Error ? err.message : String(err);
			password = '';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Log in · Localization</title></svelte:head>

<form class="card" onsubmit={submit}>
	<h1 class="page-title">Log in</h1>
	<div class="field">
		<label for="login-username">Username</label>
		<!-- svelte-ignore a11y_autofocus -->
		<input id="login-username" bind:value={username} autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus />
	</div>
	<div class="field">
		<label for="login-password">Password</label>
		<input id="login-password" type="password" bind:value={password} autocomplete="current-password" required />
	</div>
	{#if message}<p class="error" role="alert">{message}</p>{/if}
	<button type="submit" class="btn btn-primary" disabled={busy || !username || !password}>{busy ? 'Logging in…' : 'Log in'}</button>
	<p class="hint">No login yet, or forgot your password? Ask the admin.</p>
</form>

<style>
	form {
		max-width: 360px;
		margin: 48px auto 0;
		padding: 24px;
		display: flex;
		flex-direction: column;
		gap: 14px;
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
	}
	.error {
		margin: 0;
		padding: 8px 12px;
		border-radius: var(--radius-sm);
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
	}
	.hint {
		margin: 0;
		font-size: 13px;
		color: var(--color-text-muted);
	}
</style>
