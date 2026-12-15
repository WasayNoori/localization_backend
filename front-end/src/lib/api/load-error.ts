// Turns an API failure inside a `load` into SvelteKit's error page, keeping
// the backend's status and message.
import { error } from '@sveltejs/kit';
import { ApiError } from './api-client';

export async function loadOrError<T>(promise: Promise<T>): Promise<T> {
	try {
		return await promise;
	} catch (err) {
		if (err instanceof ApiError) error(err.status, err.message);
		error(502, err instanceof Error ? `Backend unreachable: ${err.message}` : 'Backend unreachable');
	}
}
