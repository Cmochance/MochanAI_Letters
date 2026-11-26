import { createTRPCReact, httpBatchLink } from "@trpc/react-query";
import superjson from "superjson";

// Type-only import from server - this will be resolved at build time
// The actual types come from letters-backend/src/routers/index.ts
type AppRouter = import("../../../letters-backend/src/routers/index.js").AppRouter;

export const trpc = createTRPCReact<AppRouter>();

let hasWarnedMissingSsrApiUrl = false;

function normalizeBaseUrl(url: string) {
  return url.replace(/\/+$/, "");
}

function getBaseUrl() {
  if (typeof window !== "undefined") {
    // Browser should use configured API origin or relative path
    const browserApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim();
    return browserApiUrl ? normalizeBaseUrl(browserApiUrl) : "";
  }

  // SSR should use explicit server/public API URL, then Vercel URL, then local backend
  const ssrApiUrl =
    process.env.INTERNAL_API_URL?.trim() ||
    process.env.API_URL?.trim() ||
    process.env.NEXT_PUBLIC_API_URL?.trim();
  if (ssrApiUrl) {
    return normalizeBaseUrl(ssrApiUrl);
  }

  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    return normalizeBaseUrl(
      vercelUrl.startsWith("http://") || vercelUrl.startsWith("https://")
        ? vercelUrl
        : `https://${vercelUrl}`
    );
  }

  if (process.env.NODE_ENV === "production" && !hasWarnedMissingSsrApiUrl) {
    hasWarnedMissingSsrApiUrl = true;
    console.warn(
      "[trpc] Neither API_URL nor NEXT_PUBLIC_API_URL is configured for SSR; falling back to http://localhost:30080"
    );
  }

  return "http://localhost:30080";
}

export function createTRPCClient() {
  return trpc.createClient({
    links: [
      httpBatchLink({
        url: `${getBaseUrl()}/api/trpc`,
        transformer: superjson,
        async headers() {
          // Get auth token from Supabase session
          if (typeof window !== "undefined") {
            try {
              const { createClient } = await import("@/lib/supabase/client");
              const supabase = createClient();
              const {
                data: { session },
                error,
              } = await supabase.auth.getSession();
              if (error) {
                console.warn(
                  "[trpc] Failed to load Supabase session:",
                  error.message
                );
                return {};
              }
              if (session?.access_token) {
                return {
                  Authorization: `Bearer ${session.access_token}`,
                };
              }
            } catch (error) {
              console.warn("[trpc] Failed to attach auth header:", error);
            }
          }
          return {};
        },
        fetch(url, options) {
          return fetch(url, {
            ...options,
            credentials: "include",
          });
        },
      }),
    ],
  });
}
