import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { Database } from "../../src/db/client.js";
import { courses, ttsClips } from "../../src/db/schema.js";
import type { IFileStorageService, StoredItem } from "../../src/interfaces/IFileStorageService.js";
import { auditCourseAudio } from "../../src/services/audit/auditCourseAudio.js";
import { clipFileName, clipsDirInCourse, segmentsFileName } from "../../src/services/output/outputLayout.js";
import { seedClip, seedCourse, seedLesson, segmentIdsOf } from "../helpers/fixtures.js";
import { createTestDb } from "../helpers/test-db.js";

/** In-memory folder tree: only what the audit reads (findFolderPath, listItems). */
function fakeBox() {
  const children = new Map<string, StoredItem[]>([["root", []]]);
  let next = 0;
  const add = (parentId: string, name: string, type: "file" | "folder", id = `${type}-${++next}`) => {
    children.get(parentId)!.push({ id, name, type });
    if (type === "folder") children.set(id, []);
    return id;
  };
  const folderPath = (path: string[]) =>
    path.reduce((parent, name) => children.get(parent)!.find((i) => i.name === name && i.type === "folder")?.id ?? add(parent, name, "folder"), "root");
  const box = {
    async findFolderPath(root: string, path: string[]) {
      let id: string | undefined = root;
      for (const name of path) id = children.get(id!)?.find((i) => i.name === name && i.type === "folder")?.id;
      return id ?? null;
    },
    async listItems(folderId: string) {
      return children.get(folderId) ?? [];
    },
  } as unknown as IFileStorageService;
  return { box, add, folderPath };
}

describe("auditCourseAudio", () => {
  let db: Database;
  let close: () => Promise<void>;
  const { box, add, folderPath } = fakeBox();
  const t = (lessonId: string) => ({ lessonId, language: "en" });

  before(async () => {
    ({ db, close } = await createTestDb());
    await seedCourse(db, "C");
    await db.update(courses).set({ boxFolderId: "root" }).where(eq(courses.id, "C"));
    await seedLesson(db, "C", "C01_01", { script: null });
    await seedLesson(db, "C", "C01_02");
    await seedLesson(db, "C", "C01_03", { script: null });
    await seedLesson(db, "C", "C01_04", { split: ["A.", "B."] });
    await seedLesson(db, "C", "C01_05", { split: ["A.", "B."] });
    await seedLesson(db, "C", "C01_06", { split: ["A."] });

    // C01_05 complete: clips in the database and the same files in Box, plus Segments.txt.
    const lessonFolder = folderPath(["EN", "C01_05"]);
    add(lessonFolder, segmentsFileName(t("C01_05")), "file");
    const clips5 = folderPath(clipsDirInCourse(t("C01_05")));
    for (const [i, segmentId] of (await segmentIdsOf(db, "C01_05")).entries()) {
      await seedClip(db, segmentId, "en");
      const fileId = add(clips5, clipFileName(t("C01_05"), i + 1), "file");
      await db.update(ttsClips).set({ boxFileId: fileId }).where(eq(ttsClips.segmentId, segmentId));
    }
    // C01_06: the Box file isn't the one the database points to — a problem.
    const [s6] = await segmentIdsOf(db, "C01_06");
    await seedClip(db, s6, "en");
    await db.update(ttsClips).set({ boxFileId: "someone-else" }).where(eq(ttsClips.segmentId, s6));
    add(folderPath(["EN", "C01_06"]), segmentsFileName(t("C01_06")), "file");
    add(folderPath(clipsDirInCourse(t("C01_06"))), clipFileName(t("C01_06"), 1), "file");
  });
  after(() => close());

  test("work not done yet is missing, grouped by kind; only wrong things are problems", async () => {
    const audit = await auditCourseAudio({ db, fileStorageService: box }, "C", "en");
    assert.deepEqual(audit.missing, [
      { what: "Missing script", lessonIds: ["C01_01", "C01_03"] },
      { what: "Not split", lessonIds: ["C01_02"] },
      { what: "Missing audio", lessonIds: ["C01_04"] },
    ]);
    assert.deepEqual(audit.problems, [{ lessonId: "C01_06", problem: "Clip(s) 001: the Box file isn't the one the database points to" }]);
    assert.equal(audit.lessonsOk, 1);
    assert.equal(audit.ok, false);
  });
});
