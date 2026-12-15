import { existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import fp from "fastify-plugin";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import { env } from "../config/env.js";
import { API_PREFIX } from "../config/http.js";

/**
 * Serves the frontend (SvelteKit static build, front-end/build) at / — the
 * landing site — from the same origin as /api, which the login cookie needs.
 * Unknown paths without a file extension get index.html (client-side
 * routing); unknown /api paths get a JSON 404. Like UseStaticFiles +
 * MapFallbackToFile("index.html") in ASP.NET Core. No build present (local
 * dev, where Vite serves the frontend) → API only.
 */
export const frontend = fp(async (app: FastifyInstance) => {
  const root = resolve(env.FRONTEND_DIR);
  const hasBuild = existsSync(join(root, "index.html"));

  if (hasBuild) {
    await app.register(fastifyStatic, {
      root,
      // index.html is served by the fallback below, with no-cache.
      index: false,
      setHeaders: (res, path) => {
        // Hashed file names under _app/immutable never change; everything else is revalidated.
        const immutable = path.replace(/\\/g, "/").includes("/_app/immutable/");
        res.header("cache-control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    // The landing page (the static plugin answers 403 for a bare directory).
    app.get("/", (_request, reply) => reply.header("cache-control", "no-cache").type("text/html").sendFile("index.html"));
  } else {
    app.log.warn(`No frontend build at ${root} — serving the API only (in dev, run the Vite dev server in front-end/)`);
  }

  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split("?")[0];
    const isPage = request.method === "GET" && !path.startsWith(`${API_PREFIX}/`) && path !== API_PREFIX && !extname(path);
    if (hasBuild && isPage) {
      return reply.header("cache-control", "no-cache").type("text/html").sendFile("index.html");
    }
    return reply.code(404).send({ error: "NotFound", message: `No route for ${request.method} ${path}` });
  });
});
