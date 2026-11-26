import { randomUUID } from "node:crypto";
import { eq, desc, and, sql, inArray, isNull, lt } from "drizzle-orm";
import { db } from "./index.js";
import {
  users,
  novels,
  chapters,
  chapterEmbeddings,
  userSettings,
  notes,
  noteEmbeddings,
  aiPlanDocuments,
  aiPlanVersions,
  aiExpandJobs,
  papers,
  paperSections,
  paperSectionEmbeddings,
  paperNotes,
  paperNoteEmbeddings,
  paperKbSyncItems,
  paperKbSyncLocks,
  paperDataType,
  paperKbEntityType,
  paperKbLang,
  paperKbSyncStatus,
  type InsertUser,
  type InsertNovel,
  type InsertChapter,
  type InsertChapterEmbedding,
  type InsertUserSettings,
  type InsertNote,
  type InsertNoteEmbedding,
  type InsertAIExpandJob,
  type InsertPaper,
  type InsertPaperSection,
  type InsertPaperSectionEmbedding,
  type InsertPaperNote,
  type InsertPaperNoteEmbedding,
  type InsertPaperKbSyncItem,
  workspaceType,
  expandJobStatus,
  noteCategory,
  paperNoteCategory,
} from "./schema.js";

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DbExecutor = typeof db | DbTransaction;

const MAX_UNIQUE_RETRY_ATTEMPTS = 3;
const PAPER_KB_LOCK_LEASE_SECONDS = 600;

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const directCode = (error as { code?: unknown }).code;
  if (directCode === "23505") return true;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    return (cause as { code?: unknown }).code === "23505";
  }
  return false;
}

async function withUniqueViolationRetry<T>(
  operation: () => Promise<T>,
  maxAttempts: number = MAX_UNIQUE_RETRY_ATTEMPTS
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isPgUniqueViolation(error) || attempt === maxAttempts) {
        throw error;
      }
    }
  }
  throw lastError;
}

export type WorkspaceTypeValue = (typeof workspaceType.enumValues)[number];
export type ExpandJobStatusValue = (typeof expandJobStatus.enumValues)[number];
export type NoteCategoryValue = (typeof noteCategory.enumValues)[number];
export type PaperNoteCategoryValue =
  (typeof paperNoteCategory.enumValues)[number];
export type PaperDataTypeValue = (typeof paperDataType.enumValues)[number];
export type PaperKbEntityTypeValue = (typeof paperKbEntityType.enumValues)[number];
export type PaperKbLangValue = (typeof paperKbLang.enumValues)[number];
export type PaperKbSyncStatusValue =
  (typeof paperKbSyncStatus.enumValues)[number];

// ============ Users ============

export async function getUserBySupabaseId(supabaseId: string) {
  const result = await db
    .select()
    .from(users)
    .where(eq(users.supabaseId, supabaseId))
    .limit(1);
  return result[0] || null;
}

export async function createUser(data: InsertUser) {
  const result = await db.insert(users).values(data).returning({ id: users.id });
  return result[0].id;
}

export async function updateUserLastSignIn(userId: number) {
  await db
    .update(users)
    .set({ lastSignedIn: new Date() })
    .where(eq(users.id, userId));
}

// ============ Novels ============

export async function getUserNovels(userId: number) {
  return db
    .select()
    .from(novels)
    .where(eq(novels.userId, userId))
    .orderBy(desc(novels.updatedAt));
}

export async function getNovelById(novelId: number) {
  const result = await db
    .select()
    .from(novels)
    .where(eq(novels.id, novelId))
    .limit(1);
  return result[0] || null;
}

export async function createNovel(data: Omit<InsertNovel, "id">) {
  const result = await db
    .insert(novels)
    .values(data)
    .returning({ id: novels.id });
  return result[0].id;
}

export async function updateNovel(
  novelId: number,
  data: Partial<Omit<InsertNovel, "id" | "userId">>
) {
  await db
    .update(novels)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(novels.id, novelId));
}

export async function deleteNovel(novelId: number) {
  await db.delete(novels).where(eq(novels.id, novelId));
}

export async function updateNovelWordCount(
  novelId: number,
  executor: DbExecutor = db
) {
  const result = await executor
    .select({ total: sql<number>`COALESCE(SUM(${chapters.wordCount}), 0)` })
    .from(chapters)
    .where(eq(chapters.novelId, novelId));

  const totalWords = Number(result[0]?.total) || 0;
  await executor
    .update(novels)
    .set({ totalWords, updatedAt: new Date() })
    .where(eq(novels.id, novelId));
}

// ============ Chapters ============

export async function getNovelChapters(novelId: number) {
  return db
    .select()
    .from(chapters)
    .where(eq(chapters.novelId, novelId))
    .orderBy(chapters.chapterNumber);
}

export async function getChapterById(chapterId: number) {
  const result = await db
    .select()
    .from(chapters)
    .where(eq(chapters.id, chapterId))
    .limit(1);
  return result[0] || null;
}

export async function getRecentChapters(novelId: number, limit: number = 3) {
  return db
    .select()
    .from(chapters)
    .where(eq(chapters.novelId, novelId))
    .orderBy(desc(chapters.chapterNumber))
    .limit(limit);
}

export async function createChapter(data: Omit<InsertChapter, "id">) {
  const result = await db
    .insert(chapters)
    .values(data)
    .returning({ id: chapters.id });

  await updateNovelWordCount(data.novelId);

  return result[0].id;
}

export async function createChapterAtPosition(data: Omit<InsertChapter, "id">) {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: novels.id })
      .from(novels)
      .where(eq(novels.id, data.novelId))
      .for("update");

    const statsResult = await tx
      .select({
        count: sql<number>`COUNT(*)`,
        maxChapterNumber: sql<number>`COALESCE(MAX(${chapters.chapterNumber}), 0)`,
      })
      .from(chapters)
      .where(eq(chapters.novelId, data.novelId));

    const chapterCount = Number(statsResult[0]?.count) || 0;
    const maxChapterNumber = Number(statsResult[0]?.maxChapterNumber) || 0;
    const normalizedChapterNumber = Math.max(
      1,
      Math.min(data.chapterNumber, chapterCount + 1)
    );

    // Shift existing chapters in two disjoint passes so row triggers updating
    // blog_public_posts.slug never collide with an adjacent chapter's slug mid-UPDATE.
    if (normalizedChapterNumber <= maxChapterNumber) {
      const shiftOffset = Math.max(1_000_000, maxChapterNumber + 1);
      const shiftNow = new Date();

      await tx
        .update(chapters)
        .set({
          chapterNumber: sql`${chapters.chapterNumber} + ${shiftOffset}::integer`,
          updatedAt: shiftNow,
        })
        .where(
          and(
            eq(chapters.novelId, data.novelId),
            sql`${chapters.chapterNumber} >= ${normalizedChapterNumber}`
          )
        );

      await tx
        .update(chapters)
        .set({
          chapterNumber: sql`${chapters.chapterNumber} - ${shiftOffset - 1}::integer`,
          updatedAt: shiftNow,
        })
        .where(
          and(
            eq(chapters.novelId, data.novelId),
            sql`${chapters.chapterNumber} >= ${normalizedChapterNumber + shiftOffset}`
          )
        );
    }

    const result = await tx
      .insert(chapters)
      .values({
        ...data,
        chapterNumber: normalizedChapterNumber,
      })
      .returning({ id: chapters.id });

    await updateNovelWordCount(data.novelId, tx);

    return {
      id: result[0].id,
      chapterNumber: normalizedChapterNumber,
    };
  });
}

export async function updateChapter(
  chapterId: number,
  data: Partial<Omit<InsertChapter, "id" | "novelId">>
) {
  const chapter = await getChapterById(chapterId);
  if (!chapter) return;

  await db
    .update(chapters)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(chapters.id, chapterId));

  if (data.wordCount !== undefined) {
    await updateNovelWordCount(chapter.novelId);
  }
}

export async function deleteChapter(chapterId: number) {
  const chapter = await getChapterById(chapterId);
  if (!chapter) return;

  await db.delete(chapters).where(eq(chapters.id, chapterId));
  await updateNovelWordCount(chapter.novelId);
}

// ============ Chapter Embeddings ============

export async function getChapterEmbeddings(novelId: number) {
  return db
    .select()
    .from(chapterEmbeddings)
    .where(eq(chapterEmbeddings.novelId, novelId))
    .orderBy(chapterEmbeddings.chapterId, chapterEmbeddings.chunkIndex);
}

export async function deleteChapterEmbeddings(chapterId: number) {
  await db
    .delete(chapterEmbeddings)
    .where(eq(chapterEmbeddings.chapterId, chapterId));
}

export async function deleteNovelEmbeddings(novelId: number) {
  await db
    .delete(chapterEmbeddings)
    .where(eq(chapterEmbeddings.novelId, novelId));
}

export async function createChapterEmbedding(
  data: Omit<InsertChapterEmbedding, "id">
) {
  const result = await db
    .insert(chapterEmbeddings)
    .values(data)
    .returning({ id: chapterEmbeddings.id });
  return result[0].id;
}

export async function createChapterEmbeddingsBatch(
  data: Array<Omit<InsertChapterEmbedding, "id">>
) {
  if (data.length === 0) return [];
  const result = await db
    .insert(chapterEmbeddings)
    .values(data)
    .returning({ id: chapterEmbeddings.id });
  return result.map((r) => r.id);
}

export async function replaceChapterEmbeddings(
  chapterId: number,
  data: Array<Omit<InsertChapterEmbedding, "id">>
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(710001, ${chapterId}::integer)`
    );
    await tx
      .delete(chapterEmbeddings)
      .where(eq(chapterEmbeddings.chapterId, chapterId));
    if (data.length === 0) return [];
    const result = await tx
      .insert(chapterEmbeddings)
      .values(data)
      .returning({ id: chapterEmbeddings.id });
    return result.map((r) => r.id);
  });
}

export async function searchSimilarChunks(
  novelId: number,
  queryEmbedding: number[],
  limit: number = 10
) {
  const vectorString = `[${queryEmbedding.join(",")}]`;

  const result = await db.execute(sql`
    SELECT
      id,
      chapter_id,
      novel_id,
      content_chunk,
      chunk_index,
      1 - (embedding <=> ${vectorString}::vector) as similarity
    FROM chapter_embeddings
    WHERE novel_id = ${novelId}
    ORDER BY embedding <=> ${vectorString}::vector
    LIMIT ${limit}
  `);

  return result.map((row) => ({
    id: Number(row.id),
    chapter_id: Number(row.chapter_id),
    novel_id: Number(row.novel_id),
    content_chunk: String(row.content_chunk ?? ""),
    chunk_index: Number(row.chunk_index),
    similarity: Number(row.similarity),
  }));
}

export async function getEmbeddingCount(novelId: number): Promise<number> {
  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(chapterEmbeddings)
    .where(eq(chapterEmbeddings.novelId, novelId));
  return Number(result[0]?.count) || 0;
}

// ============ User Settings ============

export async function getUserSettings(userId: number) {
  const result = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  return result[0] || null;
}

export async function upsertUserSettings(
  data: Omit<InsertUserSettings, "id" | "createdAt" | "updatedAt">
) {
  const existing = await getUserSettings(data.userId);

  if (existing) {
    await db
      .update(userSettings)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(userSettings.userId, data.userId));
  } else {
    await db.insert(userSettings).values(data);
  }
}

// ============ Notes ============

export async function getUserNotes(userId: number) {
  return db
    .select()
    .from(notes)
    .where(eq(notes.userId, userId))
    .orderBy(desc(notes.updatedAt));
}

export async function getNotesByCategory(
  userId: number,
  category: NoteCategoryValue
) {
  return db
    .select()
    .from(notes)
    .where(and(eq(notes.userId, userId), eq(notes.category, category)))
    .orderBy(desc(notes.updatedAt));
}

export async function getUserNovelNotes(userId: number, novelId: number) {
  return db
    .select()
    .from(notes)
    .where(and(eq(notes.userId, userId), eq(notes.novelId, novelId)))
    .orderBy(desc(notes.updatedAt));
}

export async function getUserUnboundNotes(userId: number) {
  return db
    .select()
    .from(notes)
    .where(and(eq(notes.userId, userId), isNull(notes.novelId)))
    .orderBy(desc(notes.updatedAt));
}

export async function getNovelNotes(novelId: number) {
  return db
    .select()
    .from(notes)
    .where(eq(notes.novelId, novelId))
    .orderBy(desc(notes.updatedAt));
}

export async function getNovelNotesByCategory(
  novelId: number,
  category: NoteCategoryValue,
  limit?: number
) {
  const query = db
    .select()
    .from(notes)
    .where(and(eq(notes.novelId, novelId), eq(notes.category, category)))
    .orderBy(desc(notes.updatedAt));

  if (limit && limit > 0) {
    return query.limit(limit);
  }

  return query;
}

export async function getUserNoteById(userId: number, noteId: number) {
  const result = await db
    .select()
    .from(notes)
    .where(and(eq(notes.userId, userId), eq(notes.id, noteId)))
    .limit(1);
  return result[0] || null;
}

export async function getNoteById(noteId: number) {
  const result = await db
    .select()
    .from(notes)
    .where(eq(notes.id, noteId))
    .limit(1);
  return result[0] || null;
}

export async function createNote(data: Omit<InsertNote, "id">) {
  const result = await db
    .insert(notes)
    .values(data)
    .returning({ id: notes.id });
  return result[0].id;
}

export async function updateNote(
  noteId: number,
  data: Partial<Omit<InsertNote, "id" | "userId">>
) {
  await db
    .update(notes)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(notes.id, noteId));
}

export async function deleteNote(noteId: number) {
  await db.delete(notes).where(eq(notes.id, noteId));
}

// ============ Novel Note Embeddings ============

export async function deleteNoteEmbeddings(noteId: number) {
  await db.delete(noteEmbeddings).where(eq(noteEmbeddings.noteId, noteId));
}

export async function deleteNovelNoteEmbeddings(novelId: number) {
  await db.delete(noteEmbeddings).where(eq(noteEmbeddings.novelId, novelId));
}

export async function createNoteEmbeddingsBatch(
  data: Array<Omit<InsertNoteEmbedding, "id">>
) {
  if (data.length === 0) return [];
  const result = await db
    .insert(noteEmbeddings)
    .values(data)
    .returning({ id: noteEmbeddings.id });
  return result.map((r) => r.id);
}

export async function replaceNoteEmbeddings(
  noteId: number,
  data: Array<Omit<InsertNoteEmbedding, "id">>
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(710002, ${noteId}::integer)`
    );
    await tx.delete(noteEmbeddings).where(eq(noteEmbeddings.noteId, noteId));
    if (data.length === 0) return [];
    const result = await tx
      .insert(noteEmbeddings)
      .values(data)
      .returning({ id: noteEmbeddings.id });
    return result.map((r) => r.id);
  });
}

export async function getNovelNoteEmbeddingCount(
  novelId: number
): Promise<number> {
  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(noteEmbeddings)
    .where(eq(noteEmbeddings.novelId, novelId));
  return Number(result[0]?.count) || 0;
}

export async function searchSimilarNoteChunks(
  novelId: number,
  queryEmbedding: number[],
  limit: number = 8
) {
  const vectorString = `[${queryEmbedding.join(",")}]`;

  const result = await db.execute(sql`
    SELECT
      id,
      note_id,
      novel_id,
      category,
      content_chunk,
      chunk_index,
      1 - (embedding <=> ${vectorString}::vector) as similarity
    FROM note_embeddings
    WHERE novel_id = ${novelId}
    ORDER BY embedding <=> ${vectorString}::vector
    LIMIT ${limit}
  `);

  return result.map((row) => ({
    id: Number(row.id),
    note_id: Number(row.note_id),
    novel_id: Number(row.novel_id),
    category: String(row.category ?? "inspiration") as NoteCategoryValue,
    content_chunk: String(row.content_chunk ?? ""),
    chunk_index: Number(row.chunk_index),
    similarity: Number(row.similarity),
  }));
}

// ============ Persisted Plans ============

export async function getPlanDocumentByScope(
  userId: number,
  workspace: WorkspaceTypeValue,
  workspaceId: number,
  sectionNumber: number
) {
  const result = await db
    .select()
    .from(aiPlanDocuments)
    .where(
      and(
        eq(aiPlanDocuments.userId, userId),
        eq(aiPlanDocuments.workspaceType, workspace),
        eq(aiPlanDocuments.workspaceId, workspaceId),
        eq(aiPlanDocuments.sectionNumber, sectionNumber)
      )
    )
    .limit(1);
  return result[0] || null;
}

export async function getPlanDocumentByChapter(
  userId: number,
  workspaceId: number,
  chapterId: number
) {
  const result = await db
    .select()
    .from(aiPlanDocuments)
    .where(
      and(
        eq(aiPlanDocuments.userId, userId),
        eq(aiPlanDocuments.workspaceType, "novel"),
        eq(aiPlanDocuments.workspaceId, workspaceId),
        eq(aiPlanDocuments.chapterId, chapterId)
      )
    )
    .limit(1);
  return result[0] || null;
}

export async function getPlanDocumentById(userId: number, documentId: number) {
  const result = await db
    .select()
    .from(aiPlanDocuments)
    .where(
      and(eq(aiPlanDocuments.id, documentId), eq(aiPlanDocuments.userId, userId))
    )
    .limit(1);

  return result[0] || null;
}

export async function getRecentNovelPlanSummaries(
  novelId: number,
  beforeSectionNumber: number,
  limit: number = 3
): Promise<
  Array<{
    sectionNumber: number;
    chapterId: number | null;
    chapterTitle: string | null;
    version: number;
    theme: string;
    framework: string;
    conflicts: string;
    interactions: string;
  }>
> {
  if (beforeSectionNumber <= 1 || limit <= 0) {
    return [];
  }

  const documents = await db
    .select({
      id: aiPlanDocuments.id,
      sectionNumber: aiPlanDocuments.sectionNumber,
      chapterId: aiPlanDocuments.chapterId,
    })
    .from(aiPlanDocuments)
    .where(
      and(
        eq(aiPlanDocuments.workspaceType, "novel"),
        eq(aiPlanDocuments.workspaceId, novelId),
        lt(aiPlanDocuments.sectionNumber, beforeSectionNumber)
      )
    )
    .orderBy(desc(aiPlanDocuments.sectionNumber))
    .limit(limit);

  if (documents.length === 0) {
    return [];
  }

  const chapterIds = Array.from(
    new Set(
      documents
        .map((doc) => doc.chapterId)
        .filter((chapterId): chapterId is number => typeof chapterId === "number")
    )
  );
  const chapterTitleMap = new Map<number, string>();

  if (chapterIds.length > 0) {
    const chapterRows = await db
      .select({
        id: chapters.id,
        title: chapters.title,
      })
      .from(chapters)
      .where(inArray(chapters.id, chapterIds));

    for (const row of chapterRows) {
      chapterTitleMap.set(row.id, row.title);
    }
  }

  const versionRows = await Promise.all(
    documents.map(async (doc) => {
      const latest = await getLatestPlanVersion(doc.id);
      if (!latest) return null;

      return {
        sectionNumber: doc.sectionNumber,
        chapterId: doc.chapterId ?? null,
        chapterTitle:
          doc.chapterId && chapterTitleMap.has(doc.chapterId)
            ? chapterTitleMap.get(doc.chapterId)!
            : null,
        version: latest.version,
        theme: latest.theme,
        framework: latest.framework,
        conflicts: latest.conflicts,
        interactions: latest.interactions,
      };
    })
  );

  return versionRows.filter(
    (
      row
    ): row is {
      sectionNumber: number;
      chapterId: number | null;
      chapterTitle: string | null;
      version: number;
      theme: string;
      framework: string;
      conflicts: string;
      interactions: string;
    } => row !== null
  );
}

async function findPlanDocumentForUpdateInTx(
  tx: DbTransaction,
  userId: number,
  workspace: WorkspaceTypeValue,
  workspaceId: number,
  sectionNumber: number,
  chapterId?: number
) {
  if (workspace === "novel" && chapterId) {
    const byChapter = await tx
      .select()
      .from(aiPlanDocuments)
      .where(
        and(
          eq(aiPlanDocuments.userId, userId),
          eq(aiPlanDocuments.workspaceType, "novel"),
          eq(aiPlanDocuments.workspaceId, workspaceId),
          eq(aiPlanDocuments.chapterId, chapterId)
        )
      )
      .for("update")
      .limit(1);
    if (byChapter[0]) {
      return byChapter[0];
    }
  }

  const byScope = await tx
    .select()
    .from(aiPlanDocuments)
    .where(
      and(
        eq(aiPlanDocuments.userId, userId),
        eq(aiPlanDocuments.workspaceType, workspace),
        eq(aiPlanDocuments.workspaceId, workspaceId),
        eq(aiPlanDocuments.sectionNumber, sectionNumber)
      )
    )
    .for("update")
    .limit(1);

  const existing = byScope[0] || null;
  if (!existing) return null;

  if (
    workspace === "novel" &&
    chapterId &&
    existing.chapterId !== chapterId
  ) {
    const updated = await tx
      .update(aiPlanDocuments)
      .set({
        chapterId,
        updatedAt: new Date(),
      })
      .where(eq(aiPlanDocuments.id, existing.id))
      .returning();
    return updated[0] ?? { ...existing, chapterId };
  }

  return existing;
}

async function getOrCreatePlanDocumentInTx(
  tx: DbTransaction,
  userId: number,
  workspace: WorkspaceTypeValue,
  workspaceId: number,
  sectionNumber: number,
  chapterId?: number
) {
  const existing = await findPlanDocumentForUpdateInTx(
    tx,
    userId,
    workspace,
    workspaceId,
    sectionNumber,
    chapterId
  );
  if (existing) {
    return existing;
  }

  const inserted = await tx
    .insert(aiPlanDocuments)
    .values({
      userId,
      workspaceType: workspace,
      workspaceId,
      chapterId,
      sectionNumber,
    })
    .onConflictDoNothing()
    .returning();

  if (inserted[0]) {
    return inserted[0];
  }

  const afterConflict = await findPlanDocumentForUpdateInTx(
    tx,
    userId,
    workspace,
    workspaceId,
    sectionNumber,
    chapterId
  );
  if (afterConflict) {
    return afterConflict;
  }

  throw Object.assign(new Error("Concurrent plan document conflict"), {
    code: "23505",
  });
}

async function insertNextPlanVersionInTx(
  tx: DbTransaction,
  documentId: number,
  outline: {
    theme: string;
    framework: string;
    conflicts: string;
    interactions: string;
  }
) {
  const latest = await tx
    .select({ version: aiPlanVersions.version })
    .from(aiPlanVersions)
    .where(eq(aiPlanVersions.documentId, documentId))
    .orderBy(desc(aiPlanVersions.version))
    .limit(1);

  const nextVersion = (latest[0]?.version || 0) + 1;

  const inserted = await tx
    .insert(aiPlanVersions)
    .values({
      documentId,
      version: nextVersion,
      theme: outline.theme,
      framework: outline.framework,
      conflicts: outline.conflicts,
      interactions: outline.interactions,
    })
    .returning();

  await tx
    .update(aiPlanDocuments)
    .set({ updatedAt: new Date() })
    .where(eq(aiPlanDocuments.id, documentId));

  return inserted[0];
}

export async function getOrCreatePlanDocument(
  userId: number,
  workspace: WorkspaceTypeValue,
  workspaceId: number,
  sectionNumber: number,
  chapterId?: number
) {
  return withUniqueViolationRetry(() =>
    db.transaction((tx) =>
      getOrCreatePlanDocumentInTx(
        tx,
        userId,
        workspace,
        workspaceId,
        sectionNumber,
        chapterId
      )
    )
  );
}

export async function getLatestPlanVersion(documentId: number) {
  const result = await db
    .select()
    .from(aiPlanVersions)
    .where(eq(aiPlanVersions.documentId, documentId))
    .orderBy(desc(aiPlanVersions.version))
    .limit(1);

  return result[0] || null;
}

export async function createPlanVersion(
  userId: number,
  workspace: WorkspaceTypeValue,
  workspaceId: number,
  sectionNumber: number,
  outline: {
    theme: string;
    framework: string;
    conflicts: string;
    interactions: string;
  },
  chapterId?: number
) {
  return withUniqueViolationRetry(() =>
    db.transaction(async (tx) => {
      const document = await getOrCreatePlanDocumentInTx(
        tx,
        userId,
        workspace,
        workspaceId,
        sectionNumber,
        chapterId
      );

      const version = await insertNextPlanVersionInTx(tx, document.id, outline);

      return {
        document,
        version,
      };
    })
  );
}

export async function createPlanVersionForDocument(
  documentId: number,
  outline: {
    theme: string;
    framework: string;
    conflicts: string;
    interactions: string;
  }
) {
  return withUniqueViolationRetry(() =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: aiPlanDocuments.id })
        .from(aiPlanDocuments)
        .where(eq(aiPlanDocuments.id, documentId))
        .for("update");

      return insertNextPlanVersionInTx(tx, documentId, outline);
    })
  );
}

export async function getLatestPlanByScope(
  userId: number,
  workspace: WorkspaceTypeValue,
  workspaceId: number,
  sectionNumber: number,
  chapterId?: number
) {
  let document = null;
  if (workspace === "novel" && chapterId) {
    document = await getPlanDocumentByChapter(userId, workspaceId, chapterId);
  }

  if (!document) {
    document = await getPlanDocumentByScope(
      userId,
      workspace,
      workspaceId,
      sectionNumber
    );
  }

  if (!document) return null;

  const latestVersion = await getLatestPlanVersion(document.id);
  if (!latestVersion) return null;

  return {
    document,
    version: latestVersion,
  };
}

export async function listPlanVersions(documentId: number) {
  return db
    .select()
    .from(aiPlanVersions)
    .where(eq(aiPlanVersions.documentId, documentId))
    .orderBy(desc(aiPlanVersions.version));
}

export async function getPlanVersion(documentId: number, version: number) {
  const result = await db
    .select()
    .from(aiPlanVersions)
    .where(
      and(
        eq(aiPlanVersions.documentId, documentId),
        eq(aiPlanVersions.version, version)
      )
    )
    .limit(1);

  return result[0] || null;
}

// ============ Async Expand Jobs ============

export async function createExpandJob(
  data: Omit<InsertAIExpandJob, "id" | "createdAt" | "updatedAt"> & {
    status?: ExpandJobStatusValue;
  }
) {
  const inserted = await db
    .insert(aiExpandJobs)
    .values({
      ...data,
      status: data.status || "pending",
    })
    .returning();

  return inserted[0];
}

export async function getExpandJobById(userId: number, jobId: number) {
  const result = await db
    .select()
    .from(aiExpandJobs)
    .where(and(eq(aiExpandJobs.id, jobId), eq(aiExpandJobs.userId, userId)))
    .limit(1);

  return result[0] || null;
}

export async function getExpandJobsByWorkspace(
  userId: number,
  workspaceTypeValue: WorkspaceTypeValue,
  workspaceId: number,
  limit: number = 10,
  chapterId?: number
) {
  const conditions = [
    eq(aiExpandJobs.userId, userId),
    eq(aiExpandJobs.workspaceType, workspaceTypeValue),
    eq(aiExpandJobs.workspaceId, workspaceId),
  ];

  if (workspaceTypeValue === "novel" && chapterId !== undefined) {
    conditions.push(eq(aiExpandJobs.chapterId, chapterId));
  }

  return db
    .select()
    .from(aiExpandJobs)
    .where(and(...conditions))
    .orderBy(desc(aiExpandJobs.createdAt))
    .limit(limit);
}

export async function updateExpandJob(
  jobId: number,
  userId: number,
  data: Partial<
    Pick<
      InsertAIExpandJob,
      "status" | "resultContent" | "errorMessage" | "startedAt" | "finishedAt"
    >
  >
) {
  await db
    .update(aiExpandJobs)
    .set({
      ...data,
      updatedAt: new Date(),
    })
    .where(and(eq(aiExpandJobs.id, jobId), eq(aiExpandJobs.userId, userId)));
}

export async function getPendingExpandJobs(limit: number = 20) {
  return db
    .select()
    .from(aiExpandJobs)
    .where(eq(aiExpandJobs.status, "pending"))
    .orderBy(aiExpandJobs.createdAt)
    .limit(limit);
}

// ============ Papers ============

export async function getUserPapers(userId: number) {
  return db
    .select()
    .from(papers)
    .where(eq(papers.userId, userId))
    .orderBy(desc(papers.updatedAt));
}

export async function getAllPapers() {
  return db.select().from(papers).orderBy(desc(papers.updatedAt));
}

export async function getPaperById(paperId: number) {
  const result = await db
    .select()
    .from(papers)
    .where(eq(papers.id, paperId))
    .limit(1);
  return result[0] || null;
}

export async function createPaper(data: Omit<InsertPaper, "id">) {
  const result = await db
    .insert(papers)
    .values(data)
    .returning({ id: papers.id });
  return result[0].id;
}

export async function updatePaper(
  paperId: number,
  data: Partial<Omit<InsertPaper, "id" | "userId">>
) {
  await db
    .update(papers)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(papers.id, paperId));
}

export async function deletePaper(paperId: number) {
  await db.delete(papers).where(eq(papers.id, paperId));
}

export async function updatePaperWordCount(paperId: number) {
  const result = await db
    .select({ total: sql<number>`COALESCE(SUM(${paperSections.wordCount}), 0)` })
    .from(paperSections)
    .where(eq(paperSections.paperId, paperId));

  const totalWords = Number(result[0]?.total) || 0;

  await db
    .update(papers)
    .set({ totalWords, updatedAt: new Date() })
    .where(eq(papers.id, paperId));
}

// ============ Paper Sections ============

export async function getPaperSections(paperId: number) {
  return db
    .select()
    .from(paperSections)
    .where(eq(paperSections.paperId, paperId))
    .orderBy(paperSections.sectionNumber);
}

export async function getPaperFigureSections(paperId: number) {
  return db
    .select()
    .from(paperSections)
    .where(
      and(eq(paperSections.paperId, paperId), sql`${paperSections.dataType} IS NOT NULL`)
    )
    .orderBy(paperSections.sectionNumber);
}

export async function getPaperSectionById(sectionId: number) {
  const result = await db
    .select()
    .from(paperSections)
    .where(eq(paperSections.id, sectionId))
    .limit(1);

  return result[0] || null;
}

export async function getPaperSectionByDataType(
  paperId: number,
  dataType: PaperDataTypeValue
) {
  const result = await db
    .select()
    .from(paperSections)
    .where(and(eq(paperSections.paperId, paperId), eq(paperSections.dataType, dataType)))
    .limit(1);

  return result[0] || null;
}

export async function getRecentPaperSections(paperId: number, limit: number = 2) {
  return db
    .select()
    .from(paperSections)
    .where(eq(paperSections.paperId, paperId))
    .orderBy(desc(paperSections.sectionNumber))
    .limit(limit);
}

export async function createPaperSection(data: Omit<InsertPaperSection, "id">) {
  const result = await db
    .insert(paperSections)
    .values(data)
    .returning({ id: paperSections.id });

  await updatePaperWordCount(data.paperId);

  return result[0].id;
}

export async function updatePaperSection(
  sectionId: number,
  data: Partial<Omit<InsertPaperSection, "id" | "paperId">>
) {
  const existing = await getPaperSectionById(sectionId);
  if (!existing) return;

  await db
    .update(paperSections)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(paperSections.id, sectionId));

  if (data.wordCount !== undefined) {
    await updatePaperWordCount(existing.paperId);
  }
}

export async function deletePaperSection(sectionId: number) {
  const existing = await getPaperSectionById(sectionId);
  if (!existing) return;

  await db.delete(paperSections).where(eq(paperSections.id, sectionId));
  await updatePaperWordCount(existing.paperId);
}

// ============ Paper Section Embeddings ============

export async function deletePaperSectionEmbeddings(sectionId: number) {
  await db
    .delete(paperSectionEmbeddings)
    .where(eq(paperSectionEmbeddings.sectionId, sectionId));
}

export async function createPaperSectionEmbeddingsBatch(
  data: Array<Omit<InsertPaperSectionEmbedding, "id">>
) {
  if (data.length === 0) return [];

  const result = await db
    .insert(paperSectionEmbeddings)
    .values(data)
    .returning({ id: paperSectionEmbeddings.id });

  return result.map((r) => r.id);
}

export async function replacePaperSectionEmbeddings(
  sectionId: number,
  data: Array<Omit<InsertPaperSectionEmbedding, "id">>
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(710003, ${sectionId}::integer)`
    );
    await tx
      .delete(paperSectionEmbeddings)
      .where(eq(paperSectionEmbeddings.sectionId, sectionId));
    if (data.length === 0) return [];

    const result = await tx
      .insert(paperSectionEmbeddings)
      .values(data)
      .returning({ id: paperSectionEmbeddings.id });

    return result.map((r) => r.id);
  });
}

export async function getPaperSectionEmbeddingCount(
  paperId: number
): Promise<number> {
  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(paperSectionEmbeddings)
    .where(eq(paperSectionEmbeddings.paperId, paperId));

  return Number(result[0]?.count) || 0;
}

export async function searchSimilarPaperSectionChunks(
  paperId: number,
  queryEmbedding: number[],
  limit: number = 8
) {
  const vectorString = `[${queryEmbedding.join(",")}]`;

  const result = await db.execute(sql`
    SELECT
      id,
      section_id,
      paper_id,
      content_chunk,
      chunk_index,
      1 - (embedding <=> ${vectorString}::vector) as similarity
    FROM paper_section_embeddings
    WHERE paper_id = ${paperId}
    ORDER BY embedding <=> ${vectorString}::vector
    LIMIT ${limit}
  `);

  return result.map((row) => ({
    id: Number(row.id),
    section_id: Number(row.section_id),
    paper_id: Number(row.paper_id),
    content_chunk: String(row.content_chunk ?? ""),
    chunk_index: Number(row.chunk_index),
    similarity: Number(row.similarity),
  }));
}

// ============ Paper Notes ============

export async function getPaperNotes(paperId: number) {
  return db
    .select()
    .from(paperNotes)
    .where(eq(paperNotes.paperId, paperId))
    .orderBy(desc(paperNotes.updatedAt));
}

export async function getPaperNotesByCategory(
  paperId: number,
  category: PaperNoteCategoryValue,
  limit?: number
) {
  const query = db
    .select()
    .from(paperNotes)
    .where(and(eq(paperNotes.paperId, paperId), eq(paperNotes.category, category)))
    .orderBy(desc(paperNotes.updatedAt));

  if (limit && limit > 0) {
    return query.limit(limit);
  }

  return query;
}

export async function getPaperNoteById(userId: number, noteId: number) {
  const result = await db
    .select()
    .from(paperNotes)
    .where(and(eq(paperNotes.id, noteId), eq(paperNotes.userId, userId)))
    .limit(1);

  return result[0] || null;
}

export async function getPaperNoteByIdUnsafe(noteId: number) {
  const result = await db
    .select()
    .from(paperNotes)
    .where(eq(paperNotes.id, noteId))
    .limit(1);

  return result[0] || null;
}

export async function createPaperNote(data: Omit<InsertPaperNote, "id">) {
  const result = await db
    .insert(paperNotes)
    .values(data)
    .returning({ id: paperNotes.id });

  return result[0].id;
}

export async function updatePaperNote(
  noteId: number,
  data: Partial<Omit<InsertPaperNote, "id" | "userId">>
) {
  await db
    .update(paperNotes)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(paperNotes.id, noteId));
}

export async function deletePaperNote(noteId: number) {
  await db.delete(paperNotes).where(eq(paperNotes.id, noteId));
}

// ============ Paper Note Embeddings ============

export async function deletePaperNoteEmbeddings(noteId: number) {
  await db
    .delete(paperNoteEmbeddings)
    .where(eq(paperNoteEmbeddings.noteId, noteId));
}

export async function createPaperNoteEmbeddingsBatch(
  data: Array<Omit<InsertPaperNoteEmbedding, "id">>
) {
  if (data.length === 0) return [];

  const result = await db
    .insert(paperNoteEmbeddings)
    .values(data)
    .returning({ id: paperNoteEmbeddings.id });

  return result.map((r) => r.id);
}

export async function replacePaperNoteEmbeddings(
  noteId: number,
  data: Array<Omit<InsertPaperNoteEmbedding, "id">>
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(710004, ${noteId}::integer)`
    );
    await tx
      .delete(paperNoteEmbeddings)
      .where(eq(paperNoteEmbeddings.noteId, noteId));
    if (data.length === 0) return [];

    const result = await tx
      .insert(paperNoteEmbeddings)
      .values(data)
      .returning({ id: paperNoteEmbeddings.id });

    return result.map((r) => r.id);
  });
}

export async function getPaperNoteEmbeddingCount(
  paperId: number
): Promise<number> {
  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(paperNoteEmbeddings)
    .where(eq(paperNoteEmbeddings.paperId, paperId));

  return Number(result[0]?.count) || 0;
}

export async function searchSimilarPaperNoteChunks(
  paperId: number,
  queryEmbedding: number[],
  limit: number = 8
) {
  const vectorString = `[${queryEmbedding.join(",")}]`;

  const result = await db.execute(sql`
    SELECT
      id,
      note_id,
      paper_id,
      category,
      content_chunk,
      chunk_index,
      1 - (embedding <=> ${vectorString}::vector) as similarity
    FROM paper_note_embeddings
    WHERE paper_id = ${paperId}
    ORDER BY embedding <=> ${vectorString}::vector
    LIMIT ${limit}
  `);

  return result.map((row) => ({
    id: Number(row.id),
    note_id: Number(row.note_id),
    paper_id: Number(row.paper_id),
    category: String(row.category ?? "research_question") as PaperNoteCategoryValue,
    content_chunk: String(row.content_chunk ?? ""),
    chunk_index: Number(row.chunk_index),
    similarity: Number(row.similarity),
  }));
}

// ============ Paper Knowledge Sync ============

export async function getPaperKbSyncItems(paperId: number) {
  return db
    .select()
    .from(paperKbSyncItems)
    .where(eq(paperKbSyncItems.paperId, paperId))
    .orderBy(desc(paperKbSyncItems.updatedAt));
}

export async function getPaperKbSyncItemByEntity(
  paperId: number,
  entityType: Exclude<PaperKbEntityTypeValue, "part">,
  entityId: number,
  lang: PaperKbLangValue
) {
  const result = await db
    .select()
    .from(paperKbSyncItems)
    .where(
      and(
        eq(paperKbSyncItems.paperId, paperId),
        eq(paperKbSyncItems.entityType, entityType),
        eq(paperKbSyncItems.entityId, entityId),
        eq(paperKbSyncItems.lang, lang)
      )
    )
    .limit(1);
  return result[0] || null;
}

export async function getPaperKbSyncItemByPart(
  paperId: number,
  partKey: string,
  lang: PaperKbLangValue
) {
  const result = await db
    .select()
    .from(paperKbSyncItems)
    .where(
      and(
        eq(paperKbSyncItems.paperId, paperId),
        eq(paperKbSyncItems.entityType, "part"),
        eq(paperKbSyncItems.partKey, partKey),
        eq(paperKbSyncItems.lang, lang)
      )
    )
    .limit(1);
  return result[0] || null;
}

export async function createPaperKbSyncItem(
  data: Omit<InsertPaperKbSyncItem, "id" | "createdAt" | "updatedAt">
) {
  const result = await db
    .insert(paperKbSyncItems)
    .values(data)
    .returning();
  return result[0];
}

export async function updatePaperKbSyncItem(
  id: number,
  data: Partial<
    Pick<
      InsertPaperKbSyncItem,
      "gcsUri" | "contentHash" | "ragFileName" | "status" | "retryCount" | "lastError"
    >
  >
) {
  await db
    .update(paperKbSyncItems)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(paperKbSyncItems.id, id));
}

export async function deletePaperKbSyncItem(id: number) {
  await db.delete(paperKbSyncItems).where(eq(paperKbSyncItems.id, id));
}

export async function listPaperKbSyncItemsByStatus(
  paperId: number,
  statuses: PaperKbSyncStatusValue[],
  limit: number = 200
) {
  if (statuses.length === 0) return [];
  return db
    .select()
    .from(paperKbSyncItems)
    .where(
      and(
        eq(paperKbSyncItems.paperId, paperId),
        inArray(paperKbSyncItems.status, statuses)
      )
    )
    .orderBy(desc(paperKbSyncItems.updatedAt))
    .limit(limit);
}

export async function upsertPaperKbSyncItemForEntity(input: {
  paperId: number;
  entityType: Exclude<PaperKbEntityTypeValue, "part">;
  entityId: number;
  lang: PaperKbLangValue;
  status?: PaperKbSyncStatusValue;
}) {
  const existing = await getPaperKbSyncItemByEntity(
    input.paperId,
    input.entityType,
    input.entityId,
    input.lang
  );

  if (!existing) {
    return createPaperKbSyncItem({
      paperId: input.paperId,
      entityType: input.entityType,
      entityId: input.entityId,
      partKey: null,
      lang: input.lang,
      status: input.status || "pending",
    });
  }

  await updatePaperKbSyncItem(existing.id, {
    status: input.status || "pending",
    lastError: null,
  });
  return (await getPaperKbSyncItemByEntity(
    input.paperId,
    input.entityType,
    input.entityId,
    input.lang
  ))!;
}

export async function upsertPaperKbSyncItemForPart(input: {
  paperId: number;
  partKey: string;
  lang: PaperKbLangValue;
  status?: PaperKbSyncStatusValue;
}) {
  const existing = await getPaperKbSyncItemByPart(
    input.paperId,
    input.partKey,
    input.lang
  );
  if (!existing) {
    return createPaperKbSyncItem({
      paperId: input.paperId,
      entityType: "part",
      entityId: null,
      partKey: input.partKey,
      lang: input.lang,
      status: input.status || "pending",
    });
  }

  await updatePaperKbSyncItem(existing.id, {
    status: input.status || "pending",
    lastError: null,
  });
  return (await getPaperKbSyncItemByPart(
    input.paperId,
    input.partKey,
    input.lang
  ))!;
}

export async function markPaperKbEntityDeletePending(
  paperId: number,
  entityType: Exclude<PaperKbEntityTypeValue, "part">,
  entityId: number
) {
  await db
    .update(paperKbSyncItems)
    .set({ status: "delete_pending", updatedAt: new Date() })
    .where(
      and(
        eq(paperKbSyncItems.paperId, paperId),
        eq(paperKbSyncItems.entityType, entityType),
        eq(paperKbSyncItems.entityId, entityId)
      )
    );
}

export async function getPaperKbSyncStatusSummary(paperId: number) {
  const rows = await db
    .select({
      status: paperKbSyncItems.status,
      count: sql<number>`COUNT(*)`,
    })
    .from(paperKbSyncItems)
    .where(eq(paperKbSyncItems.paperId, paperId))
    .groupBy(paperKbSyncItems.status);

  const summary: Record<PaperKbSyncStatusValue, number> = {
    pending: 0,
    syncing: 0,
    synced: 0,
    error: 0,
    delete_pending: 0,
  };

  for (const row of rows) {
    summary[row.status] = Number(row.count) || 0;
  }

  const state: "idle" | "syncing" | "error" =
    summary.syncing > 0 || summary.pending > 0 || summary.delete_pending > 0
      ? "syncing"
      : summary.error > 0
        ? "error"
        : "idle";

  return { state, summary };
}

let ensurePaperKbSyncLocksPromise: Promise<void> | null = null;

async function ensurePaperKbSyncLocksTable(): Promise<void> {
  if (!ensurePaperKbSyncLocksPromise) {
    ensurePaperKbSyncLocksPromise = (async () => {
      const check = await db.execute(
        sql`SELECT to_regclass('paper_kb_sync_locks') AS table_name`
      );
      const first = check[0] as { table_name?: unknown } | undefined;
      if (first?.table_name) {
        return;
      }

      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS paper_kb_sync_locks (
            paper_id INTEGER PRIMARY KEY REFERENCES papers(id) ON DELETE CASCADE,
            lock_token VARCHAR(64) NOT NULL,
            locked_until TIMESTAMP NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT NOW()
          )
        `);
      } catch (error) {
        if (!isPgUniqueViolation(error)) {
          throw error;
        }
      }
    })().catch((error) => {
      ensurePaperKbSyncLocksPromise = null;
      throw error;
    });
  }
  await ensurePaperKbSyncLocksPromise;
}

export async function tryAcquirePaperKbLock(
  paperId: number,
  leaseSeconds: number = PAPER_KB_LOCK_LEASE_SECONDS
): Promise<string | null> {
  await ensurePaperKbSyncLocksTable();
  const safeLeaseSeconds = Math.max(1, Math.floor(leaseSeconds));
  const lockToken = randomUUID();

  const rows = await db
    .insert(paperKbSyncLocks)
    .values({
      paperId,
      lockToken,
      lockedUntil: sql`NOW() + (${safeLeaseSeconds}::integer * INTERVAL '1 second')`,
      updatedAt: sql`NOW()`,
    })
    .onConflictDoUpdate({
      target: paperKbSyncLocks.paperId,
      set: {
        lockToken,
        lockedUntil: sql`NOW() + (${safeLeaseSeconds}::integer * INTERVAL '1 second')`,
        updatedAt: sql`NOW()`,
      },
      setWhere: sql`${paperKbSyncLocks.lockedUntil} <= NOW()`,
    })
    .returning({ lockToken: paperKbSyncLocks.lockToken });

  return rows[0]?.lockToken ?? null;
}

export async function renewPaperKbLock(
  paperId: number,
  lockToken: string,
  leaseSeconds: number = PAPER_KB_LOCK_LEASE_SECONDS
): Promise<boolean> {
  await ensurePaperKbSyncLocksTable();
  const safeLeaseSeconds = Math.max(1, Math.floor(leaseSeconds));

  const rows = await db
    .update(paperKbSyncLocks)
    .set({
      lockedUntil: sql`NOW() + (${safeLeaseSeconds}::integer * INTERVAL '1 second')`,
      updatedAt: sql`NOW()`,
    })
    .where(
      and(
        eq(paperKbSyncLocks.paperId, paperId),
        eq(paperKbSyncLocks.lockToken, lockToken)
      )
    )
    .returning({ paperId: paperKbSyncLocks.paperId });

  return rows.length > 0;
}

export async function releasePaperKbLock(
  paperId: number,
  lockToken?: string
): Promise<void> {
  await ensurePaperKbSyncLocksTable();

  if (lockToken) {
    await db
      .delete(paperKbSyncLocks)
      .where(
        and(
          eq(paperKbSyncLocks.paperId, paperId),
          eq(paperKbSyncLocks.lockToken, lockToken)
        )
      );
    return;
  }

  await db
    .delete(paperKbSyncLocks)
    .where(eq(paperKbSyncLocks.paperId, paperId));
}

// ============ Utility ============

export async function getNotesByIds(noteIds: number[]) {
  if (noteIds.length === 0) return [];
  return db.select().from(notes).where(inArray(notes.id, noteIds));
}

export async function getPaperNotesByIds(noteIds: number[]) {
  if (noteIds.length === 0) return [];
  return db.select().from(paperNotes).where(inArray(paperNotes.id, noteIds));
}
