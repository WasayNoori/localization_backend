// Thin fetch wrapper — the one place the base URL lives. Auth is the
// HttpOnly session cookie (POST /auth/login), sent by the browser on these
// same-origin requests; no key or token in this code. Swapping in Entra ID
// later touches this file and $lib/api/auth.ts only.
/**
 * Where every API call goes: the backend serves its API under /api on this
 * same origin (deployed), and Vite proxies /api to it in dev. A constant, not
 * an env var: it's the same everywhere, and a clean checkout (CI) has no .env.
 */
const API_BASE_URL = '/api';

/** A non-2xx backend response, carrying the backend's own message. */
export class ApiError extends Error {
	constructor(
		public readonly status: number,
		message: string,
		/** The parsed error body, for responses that carry data (e.g. 409 `{ jobId, job }`). */
		public readonly body: unknown = null
	) {
		super(message);
		this.name = 'ApiError';
	}
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
	const response = await fetch(`${API_BASE_URL}${path}`, { ...init, credentials: 'same-origin' });
	// Session expired or ended (password reset, login removed): back to the login page.
	if (response.status === 401 && !path.startsWith('/auth/') && typeof window !== 'undefined') {
		const next = window.location.pathname + window.location.search;
		window.location.assign(`/login?next=${encodeURIComponent(next)}`);
	}
	return response;
}

/**
 * JSON in, JSON out. Backend errors are `{ error, message }`; their message
 * is surfaced as-is rather than replaced with a generic one.
 */
export async function apiJson<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
	const { json, ...rest } = init;
	const headers = new Headers(rest.headers);
	if (json !== undefined) headers.set('Content-Type', 'application/json');

	const response = await apiFetch(path, {
		...rest,
		headers,
		body: json !== undefined ? JSON.stringify(json) : rest.body
	});

	if (!response.ok) {
		const body = await response.json().catch(() => null);
		const message = body?.message ?? body?.error ?? `Request failed with status ${response.status}`;
		throw new ApiError(response.status, message, body);
	}
	return (await response.json()) as T;
}

/** Path segment encoding for ids that come from data (lesson ids, etc.). */
export const seg = (value: string) => encodeURIComponent(value);
