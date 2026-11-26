import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "../trpc.js";
import * as db from "../db/queries.js";
import type { InsertUserSettings } from "../db/schema.js";
import { isEmbeddingConfigured, getEmbeddingModel } from "../services/embedding.js";
import { isStorageConfigured } from "../services/storage.js";
import { validatePublicHttpsBaseUrl } from "../services/urlSecurity.js";

const MASK_TOKEN = "***";

function maskSecret(secret: string | null | undefined): string | null {
  const trimmed = secret?.trim();
  if (!trimmed) return null;
  if (trimmed.length > 8) {
    return `${trimmed.slice(0, 3)}${MASK_TOKEN}${trimmed.slice(-4)}`;
  }
  return MASK_TOKEN;
}

function isMaskedSecret(value: string): boolean {
  return value.includes(MASK_TOKEN);
}

function assertValidOptionalBaseUrl(value: string, fieldName: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const result = validatePublicHttpsBaseUrl(trimmed);
  if (!result.valid) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Invalid ${fieldName}: ${result.reason}`,
    });
  }
  return result.normalizedUrl;
}

export const settingsRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => {
    const settings = await db.getUserSettings(ctx.user.id);
    if (!settings) {
      return null;
    }

    const hasApiKey = Boolean(settings.apiKey?.trim());
    const hasEmbeddingApiKey = Boolean(settings.embeddingApiKey?.trim());

    return {
      ...settings,
      apiKey: maskSecret(settings.apiKey),
      embeddingApiKey: maskSecret(settings.embeddingApiKey),
      hasApiKey,
      hasEmbeddingApiKey,
    };
  }),

  update: protectedProcedure
    .input(
      z.object({
        // Chat completion API settings
        apiKey: z.string().optional(),
        clearApiKey: z.boolean().optional(),
        apiBaseUrl: z.string().optional(),
        modelName: z.string().optional(),
        writingStyle: z.string().optional(),
        // Embedding API settings
        embeddingApiKey: z.string().optional(),
        clearEmbeddingApiKey: z.boolean().optional(),
        embeddingBaseUrl: z.string().optional(),
        embeddingModel: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const updateData: Omit<InsertUserSettings, "id" | "createdAt" | "updatedAt"> = {
        userId: ctx.user.id,
      };

      if (input.clearApiKey) {
        updateData.apiKey = null;
      } else if (input.apiKey !== undefined) {
        const trimmedApiKey = input.apiKey.trim();
        if (trimmedApiKey === "") {
          updateData.apiKey = null;
        } else if (!isMaskedSecret(trimmedApiKey)) {
          updateData.apiKey = trimmedApiKey;
        }
      }

      if (input.clearEmbeddingApiKey) {
        updateData.embeddingApiKey = null;
      } else if (input.embeddingApiKey !== undefined) {
        const trimmedEmbeddingApiKey = input.embeddingApiKey.trim();
        if (trimmedEmbeddingApiKey === "") {
          updateData.embeddingApiKey = null;
        } else if (!isMaskedSecret(trimmedEmbeddingApiKey)) {
          updateData.embeddingApiKey = trimmedEmbeddingApiKey;
        }
      }

      if (input.apiBaseUrl !== undefined) {
        updateData.apiBaseUrl = assertValidOptionalBaseUrl(
          input.apiBaseUrl,
          "apiBaseUrl"
        );
      }

      if (input.embeddingBaseUrl !== undefined) {
        updateData.embeddingBaseUrl = assertValidOptionalBaseUrl(
          input.embeddingBaseUrl,
          "embeddingBaseUrl"
        );
      }

      if (input.modelName !== undefined) {
        updateData.modelName = input.modelName.trim() || null;
      }

      if (input.writingStyle !== undefined) {
        updateData.writingStyle = input.writingStyle;
      }

      if (input.embeddingModel !== undefined) {
        updateData.embeddingModel = input.embeddingModel.trim() || null;
      }

      await db.upsertUserSettings(updateData);
      return { success: true };
    }),

  /**
   * Get system configuration status
   * Returns information about which features are available
   */
  getSystemStatus: protectedProcedure.query(() => {
    return {
      // Embedding service status
      embeddingConfigured: isEmbeddingConfigured(),
      defaultEmbeddingModel: getEmbeddingModel(),
      // Storage service status
      storageConfigured: isStorageConfigured(),
    };
  }),
});
