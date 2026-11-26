import { z } from "zod";
import { router, protectedProcedure } from "../trpc.js";
import {
  exportToTXT,
  exportToMarkdown,
  exportToEPub,
  generateExportFilename,
} from "../services/export.js";
import { ensureNovelOwner } from "./ownership.js";

export const exportRouter = router({
  txt: protectedProcedure
    .input(z.object({ novelId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const novel = await ensureNovelOwner(ctx.user.id, input.novelId);
      const content = await exportToTXT(input.novelId);

      const filename = generateExportFilename(novel, "txt");
      return { content, filename };
    }),

  markdown: protectedProcedure
    .input(z.object({ novelId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const novel = await ensureNovelOwner(ctx.user.id, input.novelId);
      const content = await exportToMarkdown(input.novelId);

      const timestamp = new Date().toISOString().split("T")[0];
      const sanitizedTitle = novel.title.replace(/[^\w\u4e00-\u9fa5]/g, "_");
      const filename = `${sanitizedTitle}_${timestamp}.md`;
      return { content, filename };
    }),

  epub: protectedProcedure
    .input(z.object({ novelId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const novel = await ensureNovelOwner(ctx.user.id, input.novelId);
      const buffer = await exportToEPub(input.novelId);

      const filename = `${novel.title.replace(/[^\w\u4e00-\u9fa5]/g, "_")}_${
        new Date().toISOString().split("T")[0]
      }.epub`;

      // Convert buffer to base64 for transmission
      const base64 = buffer.toString("base64");
      return { content: base64, filename };
    }),
});
