import type { ApiError } from "@pos/types";
import {
  DemoApiError,
  buildDemoProductsCsv,
  handleDemoFetch,
  resetDemoData,
} from "./demo-store.js";

export { buildDemoProductsCsv, resetDemoData };

export function isDemoMode(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === "true";
}

export function getApiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL ?? "/api";
}

export function downloadDemoProductsCsv(filename = "products.csv"): void {
  const csv = buildDemoProductsCsv();
  if (typeof window === "undefined") return;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

let onUnauthorizedHandler: (() => void) | null = null;

export function setOnUnauthorized(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

function handleUnauthorized(): void {
  if (onUnauthorizedHandler) {
    onUnauthorizedHandler();
    return;
  }
  if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    window.location.assign("/login");
  }
}

let inFlightRefresh: Promise<boolean> | null = null;

async function tryRefreshSession(): Promise<boolean> {
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = fetch(`${getApiUrl()}/auth/refresh`, {
    method: "POST",
    credentials: "include",
  })
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      inFlightRefresh = null;
    });

  return inFlightRefresh;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const isAuthEndpoint =
    path.startsWith("/auth/login") ||
    path.startsWith("/auth/refresh") ||
    path.startsWith("/auth/logout");

  if (isDemoMode()) {
    try {
      return await handleDemoFetch<T>(path, options);
    } catch (err) {
      if (err instanceof DemoApiError) {
        if (err.status === 401 && !isAuthEndpoint) {
          handleUnauthorized();
        }
        throw new ApiClientError(err.message, err.status, err.details);
      }
      throw err;
    }
  }

  const headers: Record<string, string> = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers as Record<string, string>),
  };

  const execute = () =>
    fetch(`${getApiUrl()}${path}`, {
      ...options,
      credentials: "include",
      headers,
    });

  let response = await execute();

  if (response.status === 401 && !isAuthEndpoint) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      response = await execute();
    }
    if (response.status === 401) {
      handleUnauthorized();
    }
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ApiError;
    throw new ApiClientError(body.error ?? "Request failed", response.status, body.details);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function logout(allSessions = false): Promise<void> {
  await apiFetch<void>("/auth/logout", {
    method: "POST",
    body: JSON.stringify({ allSessions }),
  });
}
