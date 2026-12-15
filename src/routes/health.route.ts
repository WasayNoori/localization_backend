import type { FastifyInstance } from "fastify";

export async function healthRoute(app: FastifyInstance) {
  app.get(
    "/health",
    {
      // No login: Azure's health probe calls it.
      config: { public: true },
      schema: {
        description: "Liveness check — always returns { status: \"ok\" }, no dependencies checked.",
        tags: ["health"],
        response: {
          200: {
            type: "object",
            properties: {
              status: { type: "string" },
            },
          },
        },
      },
    },
    async () => ({ status: "ok" })
  );
}