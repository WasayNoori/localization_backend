<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import CourseDetailsForm from '$lib/components/course-details-form.svelte';

	let { data } = $props();
	const course = $derived(data.course);
	const back = $derived(`/courses/${encodeURIComponent(course.id)}`);
</script>

<svelte:head><title>Edit {course.courseName} · Localization</title></svelte:head>

<nav class="breadcrumb" aria-label="Breadcrumb">
	<a href="/courses">Courses</a><span aria-hidden="true">/</span><a href={back}>{course.courseName}</a><span aria-hidden="true">/</span><span aria-current="page">Edit details</span>
</nav>

<h1 class="page-title">Edit course details</h1>
<p class="sub">
	Name and description changes are English: their translations show as stale until the scaffolding is re-run. Sections
	and lessons are changed with <a href="/courses/import?courseId={encodeURIComponent(course.id)}">Import JSON</a>; scripts with <a href="/courses/import?courseId={encodeURIComponent(course.id)}&mode=files">Upload scripts</a>.
</p>

{#key course.id}
	<CourseDetailsForm
		{course}
		onsaved={async () => {
			await invalidateAll();
			goto(back);
		}}
		oncancel={() => goto(back)}
	/>
{/key}

<style>
	.sub {
		color: var(--color-text-muted);
		margin: 4px 0 18px;
		max-width: 640px;
	}
</style>
