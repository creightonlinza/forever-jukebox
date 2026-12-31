import { readWithProgress } from "@forever-jukebox/shared/net/readWithProgress";
import type { TrackMeta } from "@forever-jukebox/shared/types";
import { getDeleteToken, removeDeleteToken, saveDeleteToken } from "./delete-tokens";
import type { FavoriteTrack } from "./favorites";
import { maxFavorites } from "./favorites";

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null;
}

type AnalysisBase = {
  source_id?: string;
  source_provider?: string;
  created_at?: string;
};

export type AnalysisInProgress = AnalysisBase & {
  status: "downloading" | "queued" | "processing";
  id: string;
  progress?: number;
  message?: string;
};

export type AnalysisResult = Record<string, unknown> & {
  track?: TrackMeta;
};

export type AnalysisComplete = AnalysisBase & {
  status: "complete";
  id: string;
  result: AnalysisResult;
  track?: TrackMeta;
};

export type AnalysisFailed = AnalysisBase & {
  status: "failed";
  id?: string;
  error?: string;
  error_code?: string;
};

export type AnalysisResponse =
  | AnalysisInProgress
  | AnalysisComplete
  | AnalysisFailed;

export type SpotifySearchItem = {
  id?: string;
  name?: string;
  artist?: string;
  duration?: number;
  image?: string | null;
  job_id?: string | null;
  source_provider?: string | null;
};

export type YoutubeSearchItem = {
  id?: string;
  title?: string;
  duration?: number;
};

export type TopSongItem = {
  id?: string;
  title?: string;
  artist?: string;
  source_id?: string;
  source_provider?: string;
};

export type TrackReportReason = "wrong_track" | "bad_audio" | "other";

export type ReportedTrackItem = {
  id: string;
  title?: string | null;
  artist?: string | null;
  source_provider?: string | null;
  reason: string;
  reported_at: string;
};

export type AppConfig = {
  allow_user_upload: boolean;
  allow_user_url: boolean;
  allow_favorites_sync?: boolean;
  allow_track_reports?: boolean;
  max_upload_size?: number | null;
  allowed_upload_exts?: string[] | null;
  max_track_length?: number | null;
  max_favorites?: number | null;
  hosted_by_name?: string | null;
  hosted_by_url?: string | null;
  feedback_form?: string | null;
};

export type FavoritesSyncResponse = {
  code?: string;
  count?: number;
  favorites?: FavoriteTrack[];
};

export type FavoritesSyncPayload = {
  favorites?: FavoriteTrack[];
};

async function fetchJson(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    try {
      const payload = await response.json();
      const extracted = extractApiError(payload);
      if (extracted) {
        message = extracted.message;
        code = extracted.code;
      }
    } catch {
      // Ignore non-JSON error payloads.
    }
    const error = new Error(message);
    const extended = error as Error & { status?: number; code?: string };
    extended.status = response.status;
    extended.code = code;
    throw error;
  }
  return response.json();
}

function extractApiError(data: unknown): { message: string; code?: string } | null {
  if (!isRecord(data)) {
    return null;
  }
  const detail = data.detail;
  if (typeof detail === "string") {
    return { message: detail };
  }
  if (isRecord(detail)) {
    const message = typeof detail.message === "string" ? detail.message : null;
    const code = typeof detail.error_code === "string" ? detail.error_code : undefined;
    if (message) {
      return { message, code };
    }
  }
  return null;
}

function rememberDeleteToken(data: unknown) {
  if (isRecord(data) && typeof data.id === "string" && typeof data.delete_token === "string") {
    saveDeleteToken(data.id, data.delete_token);
  }
}

function parseAnalysisResponse(data: unknown): AnalysisResponse | null {
  if (!isRecord(data)) {
    return null;
  }
  const status = typeof data.status === "string" ? data.status : null;
  const id = typeof data.id === "string" ? data.id : undefined;
  let sourceId: string | undefined;
  if (typeof data.source_id === "string") {
    sourceId = data.source_id;
  } else if (typeof data.youtube_id === "string") {
    sourceId = data.youtube_id;
  }
  const sourceProvider =
    typeof data.source_provider === "string" ? data.source_provider : undefined;
  const createdAt =
    typeof data.created_at === "string" ? data.created_at : undefined;
  const progress = typeof data.progress === "number" ? data.progress : undefined;
  const message = typeof data.message === "string" ? data.message : undefined;
  if (status === "downloading" || status === "queued" || status === "processing") {
    if (!id) {
      return null;
    }
    return {
      status,
      id,
      progress,
      message,
      source_id: sourceId,
      source_provider: sourceProvider,
      created_at: createdAt,
    };
  }
  if (status === "failed") {
    return {
      status,
      id,
      source_id: sourceId,
      source_provider: sourceProvider,
      created_at: createdAt,
      error: typeof data.error === "string" ? data.error : undefined,
      error_code: typeof data.error_code === "string" ? data.error_code : undefined,
    };
  }
  if (status === "complete") {
    if (!id || data.result === undefined) {
      return null;
    }
    return {
      status,
      id,
      result: data.result as AnalysisResult,
      source_id: sourceId,
      source_provider: sourceProvider,
      created_at: createdAt,
      track: isRecord(data.track) ? (data.track as TrackMeta) : undefined,
    };
  }
  if (id && data.result !== undefined) {
    return {
      status: "complete",
      id,
      result: data.result as AnalysisResult,
      source_id: sourceId,
      source_provider: sourceProvider,
      created_at: createdAt,
      track: isRecord(data.track) ? (data.track as TrackMeta) : undefined,
    };
  }
  return null;
}

// The API's 404 detail for a job id it has no row for.
const JOB_NOT_FOUND_DETAIL = "Job not found";

// Null only when the API says the job does not exist; any other 404 (a proxy or a
// missing route) throws like other failed requests.
export async function fetchAnalysis(jobId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/analysis/${encodeURIComponent(jobId)}`, {
    signal,
  });
  if (response.status === 404) {
    const data: unknown = await response.json().catch(() => null);
    if (extractApiError(data)?.message === JOB_NOT_FOUND_DETAIL) {
      return null;
    }
  }
  if (!response.ok) {
    const error = new Error(`Request failed (${response.status})`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  const data = await response.json();
  return parseAnalysisResponse(data);
}

export async function retryJob(jobId: string) {
  const data = await fetchJson(`/api/jobs/${encodeURIComponent(jobId)}/retry`, {
    method: "POST",
  });
  return parseAnalysisResponse(data);
}

export async function fetchAudio(
  jobId: string,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
) {
  const response = await fetch(`/api/audio/${encodeURIComponent(jobId)}`, {
    // The server can replace a job's audio, so a cached copy must be revalidated.
    cache: "no-cache",
    signal,
  });
  if (!response.ok) {
    const error = new Error(`Audio download failed (${response.status})`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  return readWithProgress(response, onProgress);
}

export async function startYoutubeAnalysis(payload: {
  youtube_id: string;
  title?: string;
  artist?: string;
}) {
  const data = await fetchJson("/api/analysis/youtube", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  rememberDeleteToken(data);
  return parseAnalysisResponse(data);
}

export async function startUrlAnalysis(payload: {
  url: string;
  title?: string;
  artist?: string;
}) {
  const data = await fetchJson("/api/analysis/url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  rememberDeleteToken(data);
  return parseAnalysisResponse(data);
}

export async function uploadAudio(file: File) {
  const body = new FormData();
  body.append("file", file);
  const data = await fetchJson("/api/upload", { method: "POST", body });
  rememberDeleteToken(data);
  return parseAnalysisResponse(data);
}

export async function searchSpotify(query: string) {
  const data = await fetchJson(
    `/api/search/spotify?q=${encodeURIComponent(query)}`
  );
  return Array.isArray(data?.items) ? (data.items as SpotifySearchItem[]) : [];
}

export async function searchYoutube(query: string, duration: number) {
  const data = await fetchJson(
    `/api/search/youtube?q=${encodeURIComponent(
      query
    )}&target_duration=${encodeURIComponent(duration)}`
  );
  return Array.isArray(data?.items) ? (data.items as YoutubeSearchItem[]) : [];
}

export async function fetchTopSongs(limit: number) {
  const data = await fetchJson(`/api/top?limit=${encodeURIComponent(limit)}`);
  return Array.isArray(data?.items) ? (data.items as TopSongItem[]) : [];
}

export async function fetchTrendingSongs() {
  const data = await fetchJson("/api/trending?limit=25");
  return Array.isArray(data?.items) ? (data.items as TopSongItem[]) : [];
}

export async function fetchRecentSongs(limit: number) {
  const data = await fetchJson(`/api/recent?limit=${encodeURIComponent(limit)}`);
  return Array.isArray(data?.items) ? (data.items as TopSongItem[]) : [];
}

export async function fetchAppConfig(): Promise<AppConfig> {
  const data = await fetchJson("/api/app-config");
  return data as AppConfig;
}

export async function recordPlay(jobId: string) {
  const response = await fetch(`/api/plays/${encodeURIComponent(jobId)}`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(`Play count failed (${response.status})`);
  }
}

export async function deleteJob(jobId: string, adminKey?: string | null) {
  const options: RequestInit = { method: "DELETE" };
  const headers: Record<string, string> = {};
  if (adminKey) {
    headers["X-Admin-Key"] = adminKey;
  }
  const deleteToken = getDeleteToken(jobId);
  if (deleteToken) {
    headers["X-Delete-Token"] = deleteToken;
  }
  if (Object.keys(headers).length > 0) {
    options.headers = headers;
  }
  const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, options);
  if (!response.ok) {
    const error = new Error(`Delete failed (${response.status})`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  removeDeleteToken(jobId);
}

export async function reportTrack(jobId: string, reason: TrackReportReason) {
  await fetchJson(`/api/reports/${encodeURIComponent(jobId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
}

export async function fetchReportedTracks(adminKey: string) {
  const data = await fetchJson("/api/reports", {
    headers: { "X-Admin-Key": adminKey },
  });
  return Array.isArray(data?.items) ? (data.items as ReportedTrackItem[]) : [];
}

export async function dismissTrackReport(jobId: string, adminKey: string) {
  await fetchJson(`/api/reports/${encodeURIComponent(jobId)}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
}

export async function fetchJobBySource(
  sourceProvider: string,
  sourceId: string,
): Promise<AnalysisResponse | null> {
  const response = await fetch(
    `/api/jobs/by-source/${encodeURIComponent(sourceProvider)}/${encodeURIComponent(sourceId)}`
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Lookup failed (${response.status})`);
  }
  const data = await response.json();
  return parseAnalysisResponse(data);
}

export async function fetchJobByTrack(
  title: string,
  artist: string
): Promise<AnalysisResponse | null> {
  const params = new URLSearchParams({ title, artist });
  const response = await fetch(`/api/jobs/by-track?${params.toString()}`);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Lookup failed (${response.status})`);
  }
  const data = await response.json();
  return parseAnalysisResponse(data);
}

export async function createFavoritesSync(favorites: FavoriteTrack[]) {
  const payload = { favorites: favorites.slice(0, maxFavorites()) };
  const data = await fetchJson("/api/favorites/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return data as FavoritesSyncResponse;
}

export async function updateFavoritesSync(code: string, favorites: FavoriteTrack[]) {
  const payload = { favorites: favorites.slice(0, maxFavorites()) };
  const data = await fetchJson(
    `/api/favorites/sync/${encodeURIComponent(code)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return data as FavoritesSyncResponse;
}

export async function fetchFavoritesSync(code: string) {
  const data = await fetchJson(
    `/api/favorites/sync/${encodeURIComponent(code)}`
  );
  const payload = data as FavoritesSyncPayload;
  return Array.isArray(payload.favorites)
    ? (payload.favorites as FavoriteTrack[])
    : [];
}
