<script lang="ts">
	import '$lib/styles/tokens.css';
	import favicon from '$lib/assets/favicon.svg';
	import { page } from '$app/state';
	import { TARGET_LANGUAGES } from '$lib/config/languages';
	import { logout } from '$lib/api/auth';

	let { children, data } = $props();

	const section = $derived(
		page.url.pathname.startsWith('/settings/users')
			? 'users'
			: page.url.pathname.startsWith('/tools')
			? 'tools'
			: page.url.pathname.startsWith('/settings')
				? 'settings'
				: page.url.pathname.startsWith('/terms')
					? 'terms'
					: page.url.pathname.startsWith('/ask')
						? 'ask'
						: page.url.pathname === '/'
							? 'home'
							: 'courses'
	);

	async function signOut() {
		await logout();
		// Full reload: nothing of the previous session stays in memory.
		window.location.assign('/login');
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link
		rel="stylesheet"
		href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap"
	/>
</svelte:head>

<header>
	<div class="bar">
		<a class="brand" href="/">
			<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
				<circle cx="12" cy="12" r="9"></circle><path d="M3 12h18"></path><path d="M12 3a14 14 0 0 1 0 18"></path><path d="M12 3a14 14 0 0 0 0 18"></path>
			</svg>
			Localization
		</a>
		{#if data.user}
		<nav aria-label="Main">
			<a href="/" aria-current={section === 'home' ? 'page' : undefined}>Home</a>
			<a href="/courses" aria-current={section === 'courses' ? 'page' : undefined}>Courses</a>
			<a href="/terms" aria-current={section === 'terms' ? 'page' : undefined}>Terms</a>
			<a href="/tools/tts-test" aria-current={section === 'tools' ? 'page' : undefined}>TTS test</a>
			<a href="/settings" aria-current={section === 'settings' ? 'page' : undefined}>Settings</a>
			{#if data.user.role === 'admin'}
				<a href="/ask" aria-current={section === 'ask' ? 'page' : undefined}>Ask</a>
				<a href="/settings/users" aria-current={section === 'users' ? 'page' : undefined}>Users</a>
			{/if}
		</nav>
		<div class="langs">
			<span>Target languages</span>
			<span class="mono">{TARGET_LANGUAGES.map((l) => l.label).join(' · ')}</span>
		</div>
		<div class="account">
			<span class="mono">{data.user.username}</span>
			<button type="button" class="signout" onclick={signOut}>Log out</button>
		</div>
		{/if}
	</div>
</header>

<main>
	{@render children()}
</main>

<style>
	header {
		background: var(--color-header);
		color: #ffffff;
	}
	.bar {
		max-width: 1360px;
		margin: 0 auto;
		padding: 0 32px;
		min-height: 56px;
		display: flex;
		align-items: center;
		gap: 32px;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		font-weight: 600;
		font-size: 15px;
		color: #ffffff;
		text-decoration: none;
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0 24px;
	}
	nav a {
		color: #c9cfd6;
		text-decoration: none;
		padding: 16px 0;
		border-bottom: 2px solid transparent;
	}
	nav a:hover,
	nav a[aria-current='page'] {
		color: #ffffff;
	}
	nav a[aria-current='page'] {
		border-bottom-color: #ffffff;
	}
	.langs {
		margin-left: auto;
		display: flex;
		gap: 12px;
		font-size: 13px;
		color: #c9cfd6;
	}
	.langs .mono {
		color: #ffffff;
	}
	.account {
		display: flex;
		align-items: center;
		gap: 12px;
		font-size: 13px;
		color: #ffffff;
	}
	.signout {
		font: inherit;
		background: none;
		border: 0;
		padding: 0;
		color: #c9cfd6;
		cursor: pointer;
		text-decoration: underline;
	}
	.signout:hover {
		color: #ffffff;
	}
	main {
		max-width: 1360px;
		margin: 0 auto;
		padding: 28px 32px 64px;
	}
	@media (max-width: 720px) {
		.bar,
		main {
			padding-left: 16px;
			padding-right: 16px;
		}
		.langs {
			display: none;
		}
	}
</style>
