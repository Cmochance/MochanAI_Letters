"use client";

import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { useState } from "react";
import { createTRPCClient, trpc } from "@/lib/trpc";

const LOGIN_NOTICE = "请登陆后使用";
const AUTH_PATHS = ["/login", "/register"];

function isAuthPathname(pathname: string) {
  return AUTH_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  );
}

function isUnauthorizedError(error: unknown): boolean {
  if (error instanceof TRPCClientError) {
    return (
      error.data?.code === "UNAUTHORIZED" || error.data?.httpStatus === 401
    );
  }
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { code?: unknown; httpStatus?: unknown } })
      .data;
    return data?.code === "UNAUTHORIZED" || data?.httpStatus === 401;
  }
  return false;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => {
    let isHandlingUnauthorized = false;
    let client: QueryClient | null = null;

    const handleGlobalError = (error: unknown) => {
      if (!isUnauthorizedError(error)) {
        console.error("[trpc] Request failed:", error);
        return;
      }

      if (typeof window === "undefined") {
        return;
      }

      const { pathname, search, origin } = window.location;
      if (isAuthPathname(pathname) || isHandlingUnauthorized) {
        return;
      }

      isHandlingUnauthorized = true;
      client?.clear();

      void (async () => {
        try {
          const { createClient } = await import("@/lib/supabase/client");
          const supabase = createClient();
          await supabase.auth.signOut({ scope: "local" });
        } catch (signOutError) {
          console.warn(
            "[auth] Failed to clear local session after 401:",
            signOutError
          );
        } finally {
          const loginUrl = new URL("/login", origin);
          const nextPath = `${pathname}${search}`;
          if (
            nextPath.startsWith("/") &&
            !nextPath.startsWith("//") &&
            !nextPath.startsWith("/\\")
          ) {
            loginUrl.searchParams.set("next", nextPath);
          }
          loginUrl.searchParams.set("notice", LOGIN_NOTICE);
          window.location.replace(loginUrl.toString());
        }
      })();
    };

    client = new QueryClient({
      queryCache: new QueryCache({
        onError: handleGlobalError,
      }),
      mutationCache: new MutationCache({
        onError: handleGlobalError,
      }),
      defaultOptions: {
        queries: {
          staleTime: 60 * 1000, // 1 minute
          refetchOnWindowFocus: false,
          retry: (failureCount, error) => {
            if (isUnauthorizedError(error)) {
              return false;
            }
            return failureCount < 1;
          },
        },
      },
    });

    return client;
  });

  const [trpcClient] = useState(() => createTRPCClient());

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>
  );
}
