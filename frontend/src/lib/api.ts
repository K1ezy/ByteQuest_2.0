"use client";

import { reachableServiceUrl } from "@/lib/network";

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
const apiBaseUrl = configuredApiUrl ? reachableServiceUrl(configuredApiUrl) : undefined;

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: unknown;
  public readonly retryAfterSeconds?: number;

  constructor(message: string, status: number, code?: string, details?: unknown, retryAfterSeconds?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function formatApiErrorDetail(detail: unknown): string | null {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (!Array.isArray(detail)) return null;

  const messages = detail
    .map((item) => {
      if (typeof item !== "object" || item === null) return null;
      const error = item as { loc?: unknown; msg?: unknown };
      const location = Array.isArray(error.loc)
        ? error.loc.filter((part): part is string | number => typeof part === "string" || typeof part === "number")
        : [];
      const field = location.filter((part) => part !== "body" && part !== "query").join(".");
      const message = typeof error.msg === "string" ? error.msg : "Invalid value.";
      return field ? `${field}: ${message}` : message;
    })
    .filter((message): message is string => Boolean(message));

  return messages.length ? messages.slice(0, 3).join(" ") : null;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return (await authenticatedResponse(path, init)).json().catch(() => null) as Promise<T>;
}

export async function downloadApiPdf(path: string): Promise<Blob> {
  const response = await authenticatedResponse(path, { headers: { Accept: "application/pdf" } });
  if (response.headers.get("Content-Type")?.split(";")[0] !== "application/pdf") {
    throw new Error("The lesson PDF could not be downloaded.");
  }
  return response.blob();
}

async function authenticatedResponse(path: string, init: RequestInit): Promise<Response> {
  if (!apiBaseUrl) throw new Error("Set NEXT_PUBLIC_API_URL in frontend/.env.local.");

  // Imported on demand: a static import pulls @supabase/supabase-js into every route's shared bundle.
  const { getSupabase } = await import("@/lib/supabase");
  const { data, error } = await getSupabase().auth.getSession();
  if (error) {
    if (error.name === "AuthSessionMissingError" || error.status === 401 || error.code === "refresh_token_not_found") {
      throw new ApiError("Your session has expired. Sign in again to continue.", 401, "authentication_required");
    }
    throw new Error(error.message);
  }
  const token = data.session?.access_token;
  if (!token) throw new ApiError("Your session has expired. Sign in again to continue.", 401, "authentication_required");

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers,
      cache: "no-store",
    });
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    throw new ApiError(
      "The ByteQuest API is unavailable. Start the local backend and try again.",
      0,
      "network_error",
      cause
    );
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const payload = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
    const detail = payload && "detail" in payload ? payload.detail : null;
    let detailMsg: string | null = null;
    let errorCode: string | undefined;

    if (typeof detail === "string") {
      detailMsg = detail;
    } else if (Array.isArray(detail)) {
      detailMsg = formatApiErrorDetail(detail);
    } else if (typeof detail === "object" && detail !== null) {
      if ("message" in detail && typeof (detail as { message?: unknown }).message === "string") {
        detailMsg = (detail as { message: string }).message;
      }
      if ("code" in detail && typeof (detail as { code?: unknown }).code === "string") {
        errorCode = (detail as { code: string }).code;
      }
    }

    if (!detailMsg && payload && "error" in payload && typeof payload.error === "string") {
      detailMsg = payload.error;
    }
    if (!errorCode && payload && "code" in payload && typeof payload.code === "string") {
      errorCode = payload.code;
    }

    const retryHeader = response.headers.get("Retry-After");
    const retryValue = retryHeader === null ? NaN : Number(retryHeader);
    const retryAfterSeconds = Number.isFinite(retryValue) && retryValue > 0 ? Math.ceil(retryValue) : undefined;
    const message = detailMsg ?? (response.status === 429 && retryAfterSeconds
      ? `Limit reached. Try again in ${retryAfterSeconds} seconds.`
      : `Request failed (${response.status}).`);
    throw new ApiError(message, response.status, errorCode, body, retryAfterSeconds);
  }
  return response;
}

export async function checkUsernameAvailability(username: string): Promise<boolean> {
  if (!apiBaseUrl) throw new Error("Set NEXT_PUBLIC_API_URL in frontend/.env.local.");
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}/profile/username-availability?username=${encodeURIComponent(username)}`, {
      cache: "no-store",
    });
  } catch {
    throw new Error("ByteQuest could not check the username. Please try again.");
  }
  if (!response.ok) throw new Error("ByteQuest could not check the username. Please try again.");
  const body = await response.json() as { available: boolean };
  return body.available;
}

/** True when no account holds this School ID yet; the signup trigger re-checks. */
export async function checkSchoolIdAvailability(schoolId: string): Promise<boolean> {
  if (!apiBaseUrl) throw new Error("Set NEXT_PUBLIC_API_URL in frontend/.env.local.");
  let response: Response;
  try {
    // POST keeps the School ID out of URLs and server logs.
    response = await fetch(`${apiBaseUrl}/profile/school-id-availability`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ school_id: schoolId }),
    });
  } catch {
    throw new Error("ByteQuest could not check your School ID. Please try again.");
  }
  if (response.status === 429) throw new Error("Too many sign-up checks right now. Wait a minute, then try again.");
  if (!response.ok) throw new Error("ByteQuest could not check your School ID. Please try again.");
  const body = await response.json() as { available: boolean };
  return body.available;
}

export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function getAuthErrorMessage(error: unknown): string {
  const message = getErrorMessage(error);
  if (/failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(message)) {
    return "ByteQuest could not reach local Supabase authentication. Make sure Docker Desktop is running, run `supabase start` from the project folder, then refresh and try again.";
  }
  return message;
}
