import adapter from '@sveltejs/adapter-auto';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// adapter-auto only supports some environments, see https://svelte.dev/docs/kit/adapter-auto for a list.
			// If your environment is not supported, or you settled on a specific environment, switch out the adapter.
			// See https://svelte.dev/docs/kit/adapters for more information about adapters.
			adapter: adapter()
		})
	],

	server: {
		// The backend (repo root) has no CORS plugin, so browser fetches to
		// localhost:3000 get blocked. Every API call goes through one `/api`
		// prefix that the dev server proxies (prefix stripped) — in dev
		// PUBLIC_API_BASE_URL=/api (see .env). One prefix instead of one per
		// backend resource, because backend paths like /courses collide with
		// this app's own page routes.
		proxy: {
			'/api': {
				target: 'http://localhost:3000',
				rewrite: (path) => path.replace(/^\/api/, '')
			}
		}
	}
});
