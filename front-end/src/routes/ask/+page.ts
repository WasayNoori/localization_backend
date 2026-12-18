import { redirect } from '@sveltejs/kit';

// Admin only for now (the tab is hidden for everyone else). UI-only gate: Ask
// has no backend yet — when it gets one, that endpoint must check the role too.
export async function load({ parent }) {
	const { user } = await parent();
	if (user?.role !== 'admin') redirect(307, '/');
	return {};
}
