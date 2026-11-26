import { z } from "zod";
import { router, protectedProcedure } from "../trpc.js";
import * as db from "../db/queries.js";
import { countWords } from "../services/utils.js";
import { vectorizeChapter } from "../services/rag.js";
import { ensureNovelOwner, ensureChapterOwner } from "./ownership.js";

export const chaptersRouter = router({
  list: protectedProcedure
    .input(z.object({ novelId: z.number() }))
    .query(async ({ ctx, input }) => {
      await ensureNovelOwner(ctx.user.id, input.novelId);
      return db.getNovelChapters(input.novelId);
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      return ensureChapterOwner(ctx.user.id, input.id);
    }),

  create: protectedProcedure
    .input(
      z.object({
        novelId: z.number(),
        chapterNumber: z.number(),
        title: z.string().min(1).max(255),
        content: z.string(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await ensureNovelOwner(ctx.user.id, input.novelId);

      const wordCount = countWords(input.content);
      const created = await db.createChapterAtPosition({
        ...input,
        wordCount,
      });

      const settings = await db.getUserSettings(ctx.user.id);

      // Vectorize chapter in background
      vectorizeChapter(
        created.id,
        settings?.embeddingApiKey || undefined,
        settings?.embeddingBaseUrl || undefined,
        settings?.embeddingModel || undefined
      ).catch((err) => {
        console.error("Failed to vectorize chapter:", err);
      });

      return {
        id: created.id,
        chapterNumber: created.chapterNumber,
      };
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.number(),
        title: z.string().min(1).max(255).optional(),
        content: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await ensureChapterOwner(ctx.user.id, input.id);

      const updateData: Record<string, unknown> = {};
      if (input.title !== undefined) updateData.title = input.title;
      if (input.content !== undefined) {
        updateData.content = input.content;
        updateData.wordCount = countWords(input.content);
      }

      await db.updateChapter(input.id, updateData);

      // Re-vectorize if content changed
      if (input.content !== undefined) {
        const settings = await db.getUserSettings(ctx.user.id);
        vectorizeChapter(
          input.id,
          settings?.embeddingApiKey || undefined,
          settings?.embeddingBaseUrl || undefined,
          settings?.embeddingModel || undefined
        ).catch((err) => {
          console.error("Failed to vectorize chapter:", err);
        });
      }

      return { success: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await ensureChapterOwner(ctx.user.id, input.id);
      await db.deleteChapter(input.id);
      return { success: true };
    }),
});
