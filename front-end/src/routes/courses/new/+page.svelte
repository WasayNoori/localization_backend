<script lang="ts">
	// Same two-step flow as the New course dialog, as a page (direct links, bookmarks).
	import { goto } from '$app/navigation';
	import NewCourseFlow from '$lib/components/new-course-flow.svelte';
</script>

<svelte:head><title>New course · Localization</title></svelte:head>

<nav class="breadcrumb" aria-label="Breadcrumb">
	<a href="/courses">Courses</a><span aria-hidden="true">/</span><span aria-current="page">New course</span>
</nav>

<h1 class="page-title">New course</h1>
<p class="sub">Details first; then add its sections and lessons from monday.com or a JSON file.</p>

<NewCourseFlow oncancel={() => goto('/courses')} />

<style>
	.sub {
		color: var(--color-text-muted);
		margin: 4px 0 18px;
		max-width: 640px;
	}
</style>
