<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>Error · Localization</title></svelte:head>

<div class="card">
	<h1>{page.status === 404 ? 'Not found' : 'Something went wrong'}</h1>
	<p>{page.error?.message}</p>
	<p class="muted">Status {page.status}. <a href="/courses">Back to courses</a></p>
</div>

<style>
	.card {
		padding: 24px;
		max-width: 640px;
	}
	h1 {
		margin: 0 0 8px;
		font-size: 22px;
	}
	.muted {
		color: var(--color-text-muted);
		font-size: 13px;
	}
</style>
