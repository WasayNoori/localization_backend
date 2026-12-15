<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import CourseDetailsForm from '$lib/components/course-details-form.svelte';
</script>

<svelte:head><title>New course · Localization</title></svelte:head>

<nav class="breadcrumb" aria-label="Breadcrumb">
	<a href="/courses">Courses</a><span aria-hidden="true">/</span><span aria-current="page">New course</span>
</nav>

<h1 class="page-title">New course</h1>
<p class="sub">
	Course details only. Add sections and lessons afterwards with <b>Import JSON</b> on the course page — or skip this
	form and <a href="/courses/import">import the whole course</a> in one go.
</p>

<CourseDetailsForm
	onsaved={async (c) => {
		await invalidateAll();
		goto(`/courses/${encodeURIComponent(c.id)}`);
	}}
	oncancel={() => goto('/courses')}
/>

<style>
	.sub {
		color: var(--color-text-muted);
		margin: 4px 0 18px;
		max-width: 640px;
	}
</style>
