import adapter from '@sveltejs/adapter-static';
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

			// Static build (front-end/build), served at / by the backend (src/plugins/frontend.ts).
			// Client-rendered app (ssr = false): every page is index.html, the fallback.
			adapter: adapter({ fallback: 'index.html' })
		})
	],

	server: {
		// Dev only: the API lives under /api on the backend (src/config/http.ts), as it does
		// in production where the backend also serves this app — so the proxy passes the
		// path through unchanged and the browser sees one origin (the login cookie needs it).
		proxy: {
			'/api': {
				target: 'http://localhost:3000'
			}
		}
	}
});
