"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { trpc } from "@/lib/trpc";
import { countWords } from "@/lib/utils";
import {
  ArrowLeft,
  Sparkles,
  Copy,
  Check,
  FileText,
  RefreshCw,
  History,
  ChevronDown,
} from "lucide-react";

function AIExpandPageContent() {
  const searchParams = useSearchParams();
  const novelId = Number(searchParams.get("novelId"));
  const chapterId = Number(searchParams.get("chapterId"));
  const initialPlanDocumentId = Number(searchParams.get("planDocumentId"));
  const initialVersion = Number(searchParams.get("version"));
  const initialOutline = searchParams.get("outline") || "";

  const [outline, setOutline] = useState(initialOutline);
  const [targetWords, setTargetWords] = useState(4000);
  const [expandedContent, setExpandedContent] = useState("");
  const [copied, setCopied] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [expandError, setExpandError] = useState<string | null>(null);
  const [fallbackMode, setFallbackMode] = useState(false);
  const [resolvedPlanDocumentId, setResolvedPlanDocumentId] = useState<number | null>(
    Number.isFinite(initialPlanDocumentId) && initialPlanDocumentId > 0
      ? initialPlanDocumentId
      : null
  );
  const [resolvedVersion, setResolvedVersion] = useState<number | null>(
    Number.isFinite(initialVersion) && initialVersion > 0 ? initialVersion : null
  );
  const contentRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (saveNoticeTimerRef.current) clearTimeout(saveNoticeTimerRef.current);
    };
  }, []);

  const hasPlanDocumentId = Boolean(resolvedPlanDocumentId);
  const hasVersion = Boolean(resolvedVersion);
  const hasChapterId = Number.isFinite(chapterId) && chapterId > 0;
  const chapterQuery = trpc.chapters.get.useQuery(
    { id: chapterId },
    { enabled: hasChapterId }
  );

  const planQuery = trpc.plans.getVersion.useQuery(
    {
      planDocumentId: resolvedPlanDocumentId || -1,
      version: hasVersion ? resolvedVersion || undefined : undefined,
    },
    {
      enabled: hasPlanDocumentId && !initialOutline && !outline,
    }
  );

  const latestChapterPlanQuery = trpc.plans.getLatest.useQuery(
    {
      workspaceType: "novel",
      workspaceId: novelId,
      sectionNumber: chapterQuery.data?.chapterNumber || 1,
      chapterId: hasChapterId ? chapterId : undefined,
    },
    {
      enabled:
        Number.isFinite(novelId) &&
        novelId > 0 &&
        hasChapterId &&
        Boolean(chapterQuery.data) &&
        !initialOutline &&
        !hasPlanDocumentId,
    }
  );

  useEffect(() => {
    if (!planQuery.data || outline) return;
    const text = `${planQuery.data.theme}\n\n${planQuery.data.framework}\n\n${planQuery.data.conflicts}\n\n${planQuery.data.interactions}`;
    setOutline(text);
    setResolvedPlanDocumentId(planQuery.data.planDocumentId);
    setResolvedVersion(planQuery.data.version);
  }, [planQuery.data, outline]);

  useEffect(() => {
    if (!latestChapterPlanQuery.data || outline) return;
    const text = `${latestChapterPlanQuery.data.theme}\n\n${latestChapterPlanQuery.data.framework}\n\n${latestChapterPlanQuery.data.conflicts}\n\n${latestChapterPlanQuery.data.interactions}`;
    setOutline(text);
    setResolvedPlanDocumentId(latestChapterPlanQuery.data.planDocumentId);
    setResolvedVersion(latestChapterPlanQuery.data.version);
  }, [latestChapterPlanQuery.data, outline]);

  const expandContentAsync = trpc.ai.expandContentAsync.useMutation({
    onSuccess: (data) => {
      setExpandError(null);
      setExpandedContent("");
      setJobId(data.jobId);
    },
  });
  const expandContentSync = trpc.ai.expandContent.useMutation({
    onSuccess: (data) => {
      setExpandError(null);
      setExpandedContent(data.content);
      setJobId(null);
    },
  });

  const saveChapter = trpc.chapters.update.useMutation({
    onSuccess: () => {
      return;
    },
  });
  const generateChapterTitle = trpc.ai.generateChapterTitle.useMutation();

  const activeJobId = selectedJobId ?? jobId;

  const expandJobQuery = trpc.ai.getExpandJob.useQuery(
    { jobId: activeJobId || -1 },
    {
      enabled: Boolean(activeJobId),
      refetchInterval(query) {
        const status = query.state.data?.status;
        if (status === "pending" || status === "running") {
          return 2000;
        }
        return false;
      },
    }
  );

  const expandJobsQuery = trpc.ai.listExpandJobs.useQuery(
    {
      novelId,
      chapterId: hasChapterId ? chapterId : undefined,
      limit: 10,
    },
    {
      enabled: Number.isFinite(novelId) && novelId > 0,
      refetchInterval(query) {
        const hasRunning = (query.state.data || []).some(
          (job) => job.status === "pending" || job.status === "running"
        );
        return hasRunning ? 5000 : false;
      },
    }
  );

  useEffect(() => {
    if (!expandJobQuery.data) return;
    if (expandJobQuery.data.status === "succeeded") {
      setExpandedContent(expandJobQuery.data.resultContent || "");
    }
  }, [expandJobQuery.data]);

  const handleExpand = async () => {
    if (!novelId || !outline.trim()) return;
    setExpandError(null);

    const payload = {
      novelId,
      chapterId: hasChapterId ? chapterId : undefined,
      outline,
      targetWords,
      planDocumentId: hasPlanDocumentId ? resolvedPlanDocumentId || undefined : undefined,
      version: hasVersion ? resolvedVersion || undefined : undefined,
    };

    if (fallbackMode) {
      try {
        await expandContentSync.mutateAsync(payload);
      } catch (syncError) {
        console.error("Sync expand failed", syncError);
        setExpandError(
          syncError instanceof Error ? syncError.message : "同步扩写失败，请重试"
        );
      }
      return;
    }

    try {
      const data = await expandContentAsync.mutateAsync(payload);
      setSelectedJobId(data.jobId);
    } catch (error) {
      console.error("Async expand failed, fallback to sync expand", error);
      setFallbackMode(true);
      try {
        await expandContentSync.mutateAsync(payload);
      } catch (syncError) {
        console.error("Sync fallback expand failed", syncError);
        setExpandError(
          syncError instanceof Error ? syncError.message : "同步扩写失败，请重试"
        );
      }
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(expandedContent);
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const handleScrollDown = () => {
    if (!contentRef.current) return;
    contentRef.current.scrollTo({
      top: contentRef.current.scrollHeight,
      behavior: "smooth",
    });
  };

  const handleSaveToChapter = async () => {
    if (!hasChapterId || !expandedContent.trim()) return;
    if (!confirm("确定要用扩写结果覆盖当前章节内容吗？")) return;
    setSaveError(null);
    try {
      const titleResult = await generateChapterTitle.mutateAsync({
        novelId,
        chapterId,
        content: expandedContent,
        outline: outline.trim() ? outline : undefined,
      });

      await saveChapter.mutateAsync({
        id: chapterId,
        title: titleResult.title,
        content: expandedContent,
      });

      setSaveNotice(`已保存章节，自动命名为：${titleResult.title}`);
      if (saveNoticeTimerRef.current) clearTimeout(saveNoticeTimerRef.current);
      saveNoticeTimerRef.current = setTimeout(() => setSaveNotice(null), 2500);
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存失败，请重试";
      setSaveError(message);
    }
  };

  const statusLabel = useMemo(() => {
    const status = expandJobQuery.data?.status;
    if (!status) return "";
    if (status === "pending") return "排队中";
    if (status === "running") return "生成中";
    if (status === "succeeded") return "已完成";
    if (status === "failed") return "失败";
    if (status === "canceled") return "已取消";
    return status;
  }, [expandJobQuery.data?.status]);

  if (!novelId) {
    return (
      <div className="content-container">
        <div className="text-center py-20">
          <p className="text-muted">请从小说详情页进入</p>
          <Link href="/novels" className="btn-primary mt-4 inline-block">
            返回小说列表
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="content-container">
      <div className="flex items-center gap-4 mb-8">
        <Link
          href={hasChapterId ? `/chapters/${chapterId}` : `/novels/${novelId}`}
          className="p-2 rounded-lg hover:bg-muted/10 transition-colors"
        >
          <ArrowLeft className="w-5 h-5 text-muted" />
        </Link>
        <div>
          <h1 className="page-title mb-0">AI 内容扩写</h1>
          <p className="text-muted text-sm">异步任务模式，支持轮询状态与失败重试</p>
        </div>
      </div>

      <div className="card mb-6">
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-2">章节大纲</label>
            <textarea
              value={outline}
              onChange={(e) => setOutline(e.target.value)}
              className="textarea min-h-[200px]"
              placeholder="请输入章节大纲，包括主题、情节框架、冲突点等..."
            />
          </div>
          <div className="flex items-end gap-4">
            <div className="w-48">
              <label className="block text-sm font-medium mb-2">目标字数</label>
              <input
                type="number"
                value={targetWords}
                onChange={(e) => setTargetWords(Number(e.target.value))}
                className="input"
                min={1000}
                max={12000}
                step={500}
              />
            </div>
            <Link
              href={
                hasChapterId
                  ? `/ai-outline?novelId=${novelId}&chapterId=${chapterId}`
                  : `/ai-outline?novelId=${novelId}`
              }
              className="btn-secondary flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              AI 规划
            </Link>
            <button
              onClick={() => {
                handleExpand().catch(console.error);
              }}
              disabled={
                expandContentAsync.isPending ||
                expandContentSync.isPending ||
                !outline.trim()
              }
              className="btn-primary flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              {expandContentAsync.isPending || expandContentSync.isPending
                ? "提交中..."
                : fallbackMode
                  ? "开始同步扩写"
                  : "开始异步扩写"}
            </button>
          </div>
        </div>
      </div>

      {planQuery.isLoading && (
        <div className="card mb-6 text-muted">正在读取已保存规划...</div>
      )}
      {latestChapterPlanQuery.isLoading && (
        <div className="card mb-6 text-muted">正在读取本章节规划...</div>
      )}
      {hasChapterId && chapterQuery.data && !outline && (
        <div className="card mb-6 bg-warning/10 border-warning/20 text-sm text-foreground">
          当前章节还没有可用规划。可先点击上方 `AI 规划` 生成并保存，再回来扩写。
        </div>
      )}

      {expandContentAsync.isError && (
        <div className="card bg-error/10 border-error/20 mb-6">
          <p className="text-error">提交失败：{expandContentAsync.error.message}</p>
        </div>
      )}

      {fallbackMode && (
        <div className="card mb-6 bg-warning/10 border-warning/20">
          <p className="text-foreground text-sm">
            异步任务接口异常，已自动回退为同步扩写模式。建议检查后端是否已执行最新数据库迁移。
          </p>
        </div>
      )}

      {expandError && (
        <div className="card bg-error/10 border-error/20 mb-6">
          <p className="text-error">同步扩写失败：{expandError}</p>
        </div>
      )}

      {expandJobQuery.data && (
        <div className="card mb-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {(expandJobQuery.data.status === "pending" ||
                expandJobQuery.data.status === "running") && (
                <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              )}
              <span className="text-muted">任务状态：{statusLabel}</span>
            </div>
            <span className="text-xs text-muted">任务 ID: {expandJobQuery.data.id}</span>
          </div>

          {expandJobQuery.data.status === "failed" && (
            <div className="mt-3 p-3 rounded-lg bg-error/10 border border-error/20 text-error text-sm">
              扩写失败：{expandJobQuery.data.errorMessage || "未知错误"}
            </div>
          )}
        </div>
      )}

      {expandedContent && (
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <FileText className="w-5 h-5 text-primary" />
              <span className="font-medium">扩写结果</span>
              <span className="tag">{countWords(expandedContent).toLocaleString()} 字</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleScrollDown}
                className="btn-secondary flex items-center gap-2 text-sm py-2"
              >
                <ChevronDown className="w-4 h-4" />
                下滚
              </button>
              <button
                onClick={handleCopy}
                className="btn-secondary flex items-center gap-2 text-sm py-2"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4 text-success" />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    复制内容
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  handleSaveToChapter().catch(console.error);
                }}
                disabled={
                  !hasChapterId ||
                  saveChapter.isPending ||
                  generateChapterTitle.isPending
                }
                className="btn-primary flex items-center gap-2 text-sm py-2 disabled:opacity-50"
              >
                {generateChapterTitle.isPending
                  ? "命名中..."
                  : saveChapter.isPending
                    ? "保存中..."
                    : "保存为当前章节"}
              </button>
            </div>
          </div>

          {saveNotice && (
            <div className="mb-4 p-3 rounded-lg bg-success/10 border border-success/20 text-success text-sm">
              {saveNotice}
            </div>
          )}
          {saveError && (
            <div className="mb-4 p-3 rounded-lg bg-error/10 border border-error/20 text-error text-sm">
              {saveError}
            </div>
          )}

          <div
            ref={contentRef}
            className="prose prose-lg max-w-none max-h-[360px] overflow-y-auto rounded-lg border border-border bg-surface/40 p-4"
          >
            <div className="whitespace-pre-wrap leading-relaxed text-foreground font-serif">
              {expandedContent}
            </div>
          </div>

          <div className="mt-6 flex gap-3">
            <button
              onClick={() => {
                handleExpand().catch(console.error);
              }}
              className="btn-secondary flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              {fallbackMode ? "重新同步生成" : "重新提交任务"}
            </button>
          </div>
          {!hasChapterId && (
            <div className="mt-3 text-xs text-muted">
              需从章节详情页进入，才能保存为当前章节。
            </div>
          )}
        </div>
      )}

      <div className="card mt-8">
        <div className="flex items-center gap-2 mb-4">
          <History className="w-4 h-4 text-muted" />
          <span className="text-sm text-muted">扩写任务记录</span>
        </div>
        {expandJobsQuery.isLoading && (
          <div className="text-muted text-sm">加载任务中...</div>
        )}
        {expandJobsQuery.data && expandJobsQuery.data.length === 0 && (
          <div className="text-muted text-sm">暂无任务记录</div>
        )}
        {expandJobsQuery.data && expandJobsQuery.data.length > 0 && (
          <div className="space-y-2">
            {expandJobsQuery.data.map((job) => (
              <button
                key={job.id}
                onClick={() => setSelectedJobId(job.id)}
                className={`w-full text-left p-3 rounded-lg border transition-colors ${
                  activeJobId === job.id
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/40"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm text-foreground">任务 #{job.id}</span>
                  <span className="text-xs text-muted">
                    {job.status === "pending"
                      ? "排队中"
                      : job.status === "running"
                        ? "生成中"
                        : job.status === "succeeded"
                          ? "已完成"
                          : job.status === "failed"
                            ? "失败"
                            : "已取消"}
                  </span>
                </div>
                <div className="text-xs text-muted mt-1">
                  创建时间：{new Date(job.createdAt).toLocaleString()}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AIExpandPage() {
  return (
    <Suspense
      fallback={
        <div className="content-container">
          <div className="flex items-center justify-center py-20">
            <div className="text-muted">加载中...</div>
          </div>
        </div>
      }
    >
      <AIExpandPageContent />
    </Suspense>
  );
}
