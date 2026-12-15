/** Outcome of a user action, rendered by result-notice.svelte. */
export interface Notice {
	kind: 'working' | 'success' | 'partial' | 'error';
	title: string;
	lines?: string[];
	errors?: string[];
}
