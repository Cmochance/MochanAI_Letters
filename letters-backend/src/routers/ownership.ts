import { TRPCError } from "@trpc/server";
import * as db from "../db/queries.js";

export async function ensureNovelOwner(userId: number, novelId: number) {
  const novel = await db.getNovelById(novelId);
  if (!novel || novel.userId !== userId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Novel not found" });
  }
  return novel;
}

export async function ensureChapterOwner(userId: number, chapterId: number) {
  const chapter = await db.getChapterById(chapterId);
  if (!chapter) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Chapter not found" });
  }

  const novel = await db.getNovelById(chapter.novelId);
  if (!novel || novel.userId !== userId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Chapter not found" });
  }

  return chapter;
}
