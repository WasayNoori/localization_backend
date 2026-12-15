import { redirect } from '@sveltejs/kit';

// The course list is the home page.
export function load() {
	redirect(307, '/courses');
}
