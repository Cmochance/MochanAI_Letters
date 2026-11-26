"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { trpc } from "@/lib/trpc";
import { countWords } from "@/lib/utils";
import { ArrowLeft, Save, Sparkles } from "lucide-react";
import { useDebouncedCallback } from "@/hooks/use-debounce";

type SectionUpdatePayload = {
  title?: string;
  content?: string;
  contentEn?: string;
};

export default function PaperSectionDetailPage() {
  const params = useParams();
  const sectionId = Number(params.id);

  const [title, setTitle] = useState("");
  const [activeLang, setActiveLang] = useState<"zh" | "en">("zh");
  const [contentZh, setContentZh] = useState("");
  const [contentEn, setContentEn] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const syncedSectionIdRef = useRef<number | null>(null);
  const fieldRevisionsRef = useRef({ title: 0, content: 0, contentEn: 0 });
  const savedRevisionsRef = useRef({ title: 0, content: 0, contentEn: 0 });
  const pendingPayloadRef = useRef<SectionUpdatePayload>({});

  const utils = trpc.useUtils();
  const { data: section, isLoading } = trpc.paperSections.get.useQuery(
    { id: sectionId },
    { enabled: Number.isFinite(sectionId) && sectionId > 0 }
  );

  const updateSection = trpc.paperSections.update.useMutation({
    onSuccess: () => {
      setLastSaved(new Date());
      setIsSaving(false);
      utils.paperSections.get.invalidate({ id: sectionId });
      if (section?.paperId) {
        utils.paperSections.list.invalidate({ paperId: section.paperId });
      } else {
        utils.paperSections.list.invalidate();
      }
      utils.papers.list.invalidate();
    },
    onError: () => {
      setIsSaving(false);
    },
  });

  const submitSectionUpdate = useCallback(
    (payload: SectionUpdatePayload) => {
      if (!section || section.id !== sectionId) return;
      const targetSectionId = section.id;
      const snapshot = {
        title: payload.title !== undefined ? fieldRevisionsRef.current.title : null,
        content: payload.content !== undefined ? fieldRevisionsRef.current.content : null,
        contentEn:
          payload.contentEn !== undefined ? fieldRevisionsRef.current.contentEn : null,
      };
      setIsSaving(true);
      updateSection.mutate(
        {
          id: targetSectionId,
          ...payload,
        },
        {
          onSuccess: () => {
            if (syncedSectionIdRef.current !== targetSectionId) return;
            if (snapshot.title !== null) {
              savedRevisionsRef.current.title = Math.max(
                savedRevisionsRef.current.title,
                snapshot.title
              );
            }
            if (snapshot.content !== null) {
              savedRevisionsRef.current.content = Math.max(
                savedRevisionsRef.current.content,
                snapshot.content
              );
            }
            if (snapshot.contentEn !== null) {
              savedRevisionsRef.current.contentEn = Math.max(
                savedRevisionsRef.current.contentEn,
                snapshot.contentEn
              );
            }
          },
        }
      );
    },
    [section, sectionId, updateSection]
  );

  const flushPendingSave = useCallback(() => {
    const payload = pendingPayloadRef.current;
    if (Object.keys(payload).length === 0) return;
    pendingPayloadRef.current = {};
    submitSectionUpdate(payload);
  }, [submitSectionUpdate]);

  const debouncedSave = useDebouncedCallback(flushPendingSave, 1800);

  const scheduleSectionSave = useCallback(
    (payload: SectionUpdatePayload) => {
      pendingPayloadRef.current = {
        ...pendingPayloadRef.current,
        ...payload,
      };
      debouncedSave();
    },
    [debouncedSave]
  );

  useEffect(() => {
    debouncedSave.cancel();
    pendingPayloadRef.current = {};
    return () => {
      debouncedSave.cancel();
      pendingPayloadRef.current = {};
    };
  }, [sectionId, debouncedSave]);

  useEffect(() => {
    if (!section) return;
    const isSectionSwitched = syncedSectionIdRef.current !== section.id;
    if (isSectionSwitched) {
      debouncedSave.cancel();
      pendingPayloadRef.current = {};
      syncedSectionIdRef.current = section.id;
      fieldRevisionsRef.current = { title: 0, content: 0, contentEn: 0 };
      savedRevisionsRef.current = { title: 0, content: 0, contentEn: 0 };
      setTitle(section.title);
      setContentZh(section.content);
      setContentEn(section.contentEn || "");
      return;
    }

    if (fieldRevisionsRef.current.title === savedRevisionsRef.current.title) {
      setTitle(section.title);
    }
    if (fieldRevisionsRef.current.content === savedRevisionsRef.current.content) {
      setContentZh(section.content);
    }
    if (fieldRevisionsRef.current.contentEn === savedRevisionsRef.current.contentEn) {
      setContentEn(section.contentEn || "");
    }
  }, [section, debouncedSave]);

  const handleTitleChange = (newTitle: string) => {
    fieldRevisionsRef.current.title += 1;
    setTitle(newTitle);
    scheduleSectionSave({ title: newTitle });
  };

  const handleContentChange = (newContent: string) => {
    if (activeLang === "zh") {
      fieldRevisionsRef.current.content += 1;
      setContentZh(newContent);
      scheduleSectionSave({ content: newContent });
      return;
    }
    fieldRevisionsRef.current.contentEn += 1;
    setContentEn(newContent);
    scheduleSectionSave({ contentEn: newContent });
  };

  const handleManualSave = () => {
    debouncedSave.cancel();
    pendingPayloadRef.current = {};
    submitSectionUpdate({
      title,
      content: contentZh,
      contentEn,
    });
  };

  const wordCount = countWords(activeLang === "zh" ? contentZh : contentEn);

  if (isLoading) {
    return (
      <div className="content-container">
        <div className="flex items-center justify-center py-20">
          <div className="text-muted">加载中...</div>
        </div>
      </div>
    );
  }

  if (!section) {
    return (
      <div className="content-container">
        <div className="text-center py-20">
          <p className="text-muted">小节不存在</p>
          <Link href="/papers" className="btn-primary mt-4 inline-block">
            返回论文列表
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="sticky top-16 z-40 bg-surface/80 backdrop-blur-md border-b border-border">
        <div className="max-w-4xl mx-auto px-4 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link
                href={`/papers/${section.paperId}`}
                className="p-2 rounded-lg hover:bg-muted/10 transition-colors"
              >
                <ArrowLeft className="w-5 h-5 text-muted" />
              </Link>
              <div>
                <span className="tag text-xs">第 {section.sectionNumber} 节</span>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm text-muted">{wordCount.toLocaleString()} 字</span>
              {lastSaved && (
                <span className="text-xs text-muted">
                  已保存于 {lastSaved.toLocaleTimeString()}
                </span>
              )}
              <button
                onClick={handleManualSave}
                disabled={isSaving}
                className="btn-secondary flex items-center gap-2 text-sm py-2"
              >
                <Save className="w-4 h-4" />
                {isSaving ? "保存中..." : "保存"}
              </button>
              <Link
                href={`/paper-ai-expand?paperId=${section.paperId}&sectionId=${sectionId}`}
                className="btn-primary flex items-center gap-2 text-sm py-2"
              >
                <Sparkles className="w-4 h-4" />
                AI 扩写
              </Link>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-8">
        {section.figureUrl && (
          <div className="mb-8">
            <img
              src={section.figureUrl}
              alt={section.title}
              className="w-full rounded-xl border border-border bg-surface/40"
            />
            {(section.figureCaptionZh || section.figureCaptionEn) && (
              <p className="text-sm text-muted mt-3 text-center italic whitespace-pre-wrap">
                {activeLang === "zh"
                  ? section.figureCaptionZh || ""
                  : section.figureCaptionEn || ""}
              </p>
            )}
          </div>
        )}

        <input
          type="text"
          value={title}
          onChange={(e) => handleTitleChange(e.target.value)}
          className="w-full text-2xl font-serif font-bold text-foreground bg-transparent border-none outline-none mb-6 placeholder:text-muted/50"
          placeholder="小节标题"
        />

        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setActiveLang("zh")}
            className={`px-3 py-1 rounded-lg text-sm border transition-colors ${
              activeLang === "zh"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted hover:text-foreground hover:border-primary/40"
            }`}
          >
            中文
          </button>
          <button
            onClick={() => setActiveLang("en")}
            className={`px-3 py-1 rounded-lg text-sm border transition-colors ${
              activeLang === "en"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted hover:text-foreground hover:border-primary/40"
            }`}
          >
            English
          </button>
        </div>

        <textarea
          value={activeLang === "zh" ? contentZh : contentEn}
          onChange={(e) => handleContentChange(e.target.value)}
          className="w-full min-h-[60vh] text-lg leading-relaxed text-foreground bg-transparent border-none outline-none resize-none placeholder:text-muted/50 font-serif"
          placeholder="开始写作学术内容..."
        />
      </div>
    </div>
  );
}
