import { listTerms } from '$lib/api/terms';
import { loadOrError } from '$lib/api/load-error';

export async function load() {
	return { terms: await loadOrError(listTerms()) };
}
