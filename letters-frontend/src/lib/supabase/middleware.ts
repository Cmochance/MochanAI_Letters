import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { isAuthPath, sanitizeNextPath } from "@/lib/utils";

const LOGIN_NOTICE = "请登陆后使用";

const PROTECTED_PREFIXES = [
  "/novels",
  "/chapters",
  "/notes",
  "/settings",
  "/ai-",
  "/export",
  "/papers",
  "/paper-sections",
  "/paper-ai",
  "/paper-export",
];

function isProtectedPath(pathname: string) {
  return PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function resolvePostAuthRedirect(request: NextRequest) {
  const url = request.nextUrl.clone();
  const safeNext = sanitizeNextPath(
    request.nextUrl.searchParams.get("next"),
    "/novels",
    request.url
  );
  const nextUrl = new URL(safeNext, request.url);
  url.pathname = nextUrl.pathname;
  url.search = nextUrl.search;
  return url;
}

function redirectWithCookies(
  url: NextRequest["nextUrl"] | URL,
  supabaseResponse: NextResponse
) {
  const redirectResponse = NextResponse.redirect(url);
  supabaseResponse.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie);
  });
  return redirectResponse;
}

function buildLoginRedirect(
  request: NextRequest,
  supabaseResponse: NextResponse
) {
  const url = request.nextUrl.clone();
  const nextPath = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("next", nextPath);
  url.searchParams.set("notice", LOGIN_NOTICE);
  return redirectWithCookies(url, supabaseResponse);
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });
  const { pathname } = request.nextUrl;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    if (isProtectedPath(pathname)) {
      return buildLoginRedirect(request, supabaseResponse);
    }
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  let user: User | null = null;
  try {
    const {
      data: { user: verifiedUser },
    } = await supabase.auth.getUser();
    user = verifiedUser;
  } catch (error) {
    console.error("[proxy] Failed to verify Supabase session:", error);
  }

  if (isProtectedPath(pathname) && !user) {
    return buildLoginRedirect(request, supabaseResponse);
  }

  if (isAuthPath(pathname) && user) {
    const targetUrl = resolvePostAuthRedirect(request);
    return redirectWithCookies(targetUrl, supabaseResponse);
  }

  return supabaseResponse;
}
