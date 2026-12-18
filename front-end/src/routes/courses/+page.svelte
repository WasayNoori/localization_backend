<script lang="ts">
	import { page } from '$app/state';
	import CourseStatusPill from '$lib/components/course-status-pill.svelte';
	import CoverageBar from '$lib/components/coverage-bar.svelte';
	import NewCourseDialog from '$lib/components/new-course-dialog.svelte';
	import { AUDIO_LANGUAGES } from '$lib/config/languages';
	import { audioPercent } from '$lib/localization/coverage';

	let { data } = $props();
	let newCourse = $state(false);

	const FILTERS = ['All', 'Released', 'Draft'] as const;
	type Filter = (typeof FILTERS)[number];

	// Filter lives in the URL so links and reloads keep it.
	const filter = $derived<Filter>(
		(FILTERS as readonly string[]).includes(page.url.searchParams.get('status') ?? '')
			? (page.url.searchParams.get('status') as Filter)
			: 'All'
	);
	let search = $state('');

	const counts = $derived({
		All: data.courses.length,
		Released: data.courses.filter((c) => c.status === 'Released').length,
		Draft: data.courses.filter((c) => c.status === 'Draft').length
	});

	const visible = $derived(
		data.courses.filter((c) => {
			if (filter !== 'All' && c.status !== filter) return false;
			const q = search.trim().toLowerCase();
			return !q || c.courseName.toLowerCase().includes(q) || c.id.toLowerCase().includes(q);
		})
	);

	/** Languages with any audio: done ones as a bare code, the rest as a bar; 0% is left out. */
	const languagesOf = (course: (typeof data.courses)[number]) =>
		AUDIO_LANGUAGES.map((lang) => ({ ...lang, percent: audioPercent(course.coverage, lang.code, course.segmentCount) })).filter(
			(l) => l.percent > 0
		);

	const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
</script>

<svelte:head><title>Courses · Localization</title></svelte:head>

<NewCourseDialog open={newCourse} onclose={() => (newCourse = false)} />

<div class="heading">
	<div>
		<h1 class="page-title">Courses</h1>
		<p class="sub">Open a course to review its lessons and segments, or request translations.</p>
	</div>
	<div class="controls">
		<nav class="filters" aria-label="Filter by status">
			{#each FILTERS as f (f)}
				<a
					href={f === 'All' ? '/courses' : `/courses?status=${f}`}
					aria-current={filter === f ? 'page' : undefined}>{f} ({counts[f]})</a
				>
			{/each}
		</nav>
		<button type="button" class="btn btn-primary" onclick={() => (newCourse = true)}>+ New course</button>
		<label class="search">
			<span class="visually-hidden">Search courses</span>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
			<input type="search" placeholder="Search by name or code" bind:value={search} />
		</label>
	</div>
</div>

{#if data.courses.length === 0}
	<div class="card empty">
		<p><strong>No courses yet.</strong></p>
		<p><button type="button" class="link" onclick={() => (newCourse = true)}>Create a course</button> to get started.</p>
	</div>
{:else}
	<div class="card table">
		<div class="row head" aria-hidden="true">
			<span>Course</span><span>Status</span><span>Structure</span><span>Audio ready</span><span>Updated</span>
		</div>
		{#each visible as course (course.id)}
			{@const langs = languagesOf(course)}
			<a class="row" href="/courses/{encodeURIComponent(course.id)}">
				<span>
					<span class="name">{course.courseName}</span>
					<span class="code mono">{course.id}</span>
				</span>
				<span><CourseStatusPill status={course.status} /></span>
				<span class="muted">{course.sectionCount} sections · {course.lessonCount} lessons</span>
				<span class="langs">
					{#each langs.filter((l) => l.percent === 100) as lang (lang.code)}
						<span class="done mono" title="{lang.name}: all audio ready">{lang.label}</span>
					{/each}
					{#each langs.filter((l) => l.percent < 100) as lang (lang.code)}
						<span class="bar"><CoverageBar label={lang.label} percent={lang.percent} /></span>
					{/each}
					{#if langs.length === 0}<span class="muted small">None yet</span>{/if}
				</span>
				<span class="muted small">{dateFormat.format(new Date(course.updatedAt))}</span>
			</a>
		{:else}
			<p class="none">No courses match.</p>
		{/each}
	</div>
{/if}

<style>
	.heading {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 16px 24px;
		margin-bottom: 20px;
	}
	.sub {
		margin: 4px 0 0;
		color: var(--color-text-muted);
	}
	.controls {
		display: flex;
		gap: 12px;
		align-items: center;
		flex-wrap: wrap;
	}
	.filters {
		display: flex;
		gap: 2px;
		padding: 3px;
		background: #e9ecef;
		border-radius: 7px;
	}
	.filters a {
		font-size: 13px;
		font-weight: 500;
		padding: 6px 12px;
		border-radius: 5px;
		color: var(--color-text-secondary);
		text-decoration: none;
	}
	.filters a[aria-current='page'] {
		background: var(--color-surface);
		color: var(--color-text);
		box-shadow: 0 0 0 1px var(--color-border-strong);
	}
	.search {
		display: flex;
		align-items: center;
		gap: 8px;
		background: var(--color-surface);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius);
		padding: 0 12px;
		min-height: 40px;
		width: 260px;
		color: var(--color-text-muted);
	}
	.search input {
		border: 0;
		outline: none;
		font: inherit;
		flex-grow: 1;
		background: transparent;
		color: var(--color-text);
	}
	.table {
		overflow: hidden;
	}
	.row {
		display: grid;
		grid-template-columns: minmax(0, 2.4fr) 120px 170px minmax(0, 2fr) 80px;
		gap: 16px;
		align-items: center;
		padding: 14px 20px;
		border-top: 1px solid var(--color-border-subtle);
		color: var(--color-text);
		text-decoration: none;
	}
	a.row:hover {
		background: var(--color-surface-muted);
		color: var(--color-text);
	}
	.head {
		border-top: 0;
		padding-top: 10px;
		padding-bottom: 10px;
		background: var(--color-surface-muted);
		font-size: 12px;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.name {
		display: block;
		font-weight: 600;
		font-size: 15px;
	}
	.code {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.langs {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.done {
		font-size: 12px;
		font-weight: 600;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
	}
	.bar {
		flex: 1 1 120px;
		max-width: 180px;
	}
	.muted {
		color: var(--color-text-secondary);
	}
	.small {
		font-size: 13px;
	}
	.link {
		border: 0;
		background: none;
		padding: 0;
		font: inherit;
		color: var(--color-accent);
		text-decoration: underline;
		cursor: pointer;
	}
	.empty,
	.none {
		padding: 20px;
		color: var(--color-text-secondary);
	}
	.empty p {
		margin: 0 0 4px;
	}
	@media (max-width: 900px) {
		.row {
			grid-template-columns: 1fr;
			gap: 8px;
		}
		.head {
			display: none;
		}
	}
</style>
