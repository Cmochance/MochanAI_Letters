import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * 计算中英文字数
 */
export function countWords(text: string): number {
  // 统计中文字符
  const chineseChars = text.match(/[\u4e00-\u9fa5]/g) || [];
  // 统计英文单词
  const englishWords = text.match(/[a-zA-Z]+/g) || [];
  return chineseChars.length + englishWords.length;
}

/**
 * 格式化日期
 */
export function formatDate(date: Date | string): string {
  const d = new Date(date);
  return d.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * 格式化相对时间
 */
export function formatRelativeTime(date: Date | string): string {
  const d = new Date(date);
  const now = new Date();
  const diff = now.getTime() - d.getTime();

  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (hours < 24) return `${hours} 小时前`;
  if (days < 7) return `${days} 天前`;
  return formatDate(d);
}

/**
 * 截断文本
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + "...";
}

/**
 * 校验并返回安全的 http/https 外链，防止 javascript:/data: 等不安全协议注入
 */
export function getSafeHttpUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

const AUTH_PATHS = ["/login", "/register"];

export function isAuthPath(pathname: string): boolean {
  const normalized = pathname.toLowerCase();
  return AUTH_PATHS.some(
    (path) => normalized === path || normalized.startsWith(`${path}/`)
  );
}

/**
 * 校验并规范化站内重定向路径，防止开放重定向或跳回认证页
 */
export function sanitizeNextPath(
  rawNext: string | null | undefined,
  fallback = "/novels",
  baseUrlInput?: string
): string {
  if (
    !rawNext ||
    !rawNext.startsWith("/") ||
    rawNext.startsWith("//") ||
    rawNext.startsWith("/\\")
  ) {
    return fallback;
  }

  try {
    const baseOrigin =
      baseUrlInput ??
      (typeof window !== "undefined" ? window.location.origin : "http://localhost");
    const baseUrl = new URL(baseOrigin);
    const nextUrl = new URL(rawNext, baseUrl);
    if (
      nextUrl.origin !== baseUrl.origin ||
      !nextUrl.pathname.startsWith("/") ||
      nextUrl.pathname.startsWith("//") ||
      nextUrl.pathname.startsWith("/\\") ||
      isAuthPath(nextUrl.pathname)
    ) {
      return fallback;
    }
    return `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
  } catch {
    return fallback;
  }
}
