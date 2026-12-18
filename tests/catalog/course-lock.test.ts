import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import type { Database } from "../../src/db/client.js";
import { courses } from "../../src/db/schema.js";
import { courseLock } from "../../src/plugins/course-lock.js";
import { DbCourseLock } from "../../src/services/catalog/DbCourseLock.js";
import { seedCourse, seedLesson, segmentIdsOf } from "../helpers/fixtures.js";
import { createTestDb } from "../helpers/test-db.js";

describe("course lock: Released courses are read-only", () => {
  let db: Database;
  let close: () => Promise<void>;
  let app: FastifyInstance;
  let releasedSegment: string;

  before(async () => {
    ({ db, close } = await createTestDb());
    await seedCourse(db, "R");
    await seedCourse(db, "D");
    await seedCourse(db, "N");
    await db.update(courses).set({ status: "Released" }).where(eq(courses.id, "R"));
    await db.update(courses).set({ status: "Draft" }).where(eq(courses.id, "D"));
    await seedLesson(db, "R", "R_01", { split: ["One."] });
    await seedLesson(db, "D", "D_01");
    [releasedSegment] = await segmentIdsOf(db, "R_01");

    app = Fastify();
    app.decorate("courseLock", new DbCourseLock(db));
    await app.register(courseLock);
    const ok = async () => ({ ok: true });
    app.get("/courses/:courseId", ok);
    app.post("/courses/:courseId/parse", ok);
    app.patch("/courses/:courseId", { config: { courseLockExempt: true } }, ok);
    app.post("/courses/import", ok);
    app.post("/lessons/:lessonId/translations/:lang", ok);
    app.put("/segments/:segmentId/translations/:lang", ok);
    await app.ready();
  });
  after(async () => {
    await app.close();
    await close();
  });

  const status = async (method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: object) =>
    (await app.inject({ method, url, payload })).statusCode;

  test("writes to a Released course, its lessons and segments get 409", async () => {
    assert.equal(await status("POST", "/courses/R/parse", {}), 409);
    assert.equal(await status("POST", "/lessons/R_01/translations/fr", {}), 409);
    assert.equal(await status("PUT", `/segments/${releasedSegment}/translations/fr`, {}), 409);
    assert.equal(await status("POST", "/courses/import", { id: "R", courseName: "x", sections: [] }), 409);
    const res = await app.inject({ method: "POST", url: "/courses/R/parse", payload: {} });
    assert.equal(res.json().error, "CourseReleased");
  });

  test("reads, details, Draft and unset courses pass", async () => {
    assert.equal(await status("GET", "/courses/R"), 200);
    assert.equal(await status("PATCH", "/courses/R", { status: "Draft" }), 200);
    assert.equal(await status("POST", "/courses/import", { id: "R", status: "Draft", courseName: "x", sections: [] }), 200);
    assert.equal(await status("POST", "/courses/D/parse", {}), 200);
    assert.equal(await status("POST", "/courses/N/parse", {}), 200);
    assert.equal(await status("POST", "/lessons/D_01/translations/fr", {}), 200);
  });
});
