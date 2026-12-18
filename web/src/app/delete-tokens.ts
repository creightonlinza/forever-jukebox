// Proof of job ownership returned when this browser created the job.
export const DELETE_TOKENS_STORAGE_KEY = "fj-delete-tokens";
// Outlives the server's delete window, which can start at completion.
const DELETE_TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type StoredDeleteToken = { token: string; savedAt: number };

function readLiveTokens(now = Date.now()): Record<string, StoredDeleteToken> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(localStorage.getItem(DELETE_TOKENS_STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object") {
    return {};
  }
  const live: Record<string, StoredDeleteToken> = {};
  for (const [jobId, entry] of Object.entries(parsed as Record<string, unknown>)) {
    const candidate = entry as Partial<StoredDeleteToken> | null;
    if (
      typeof candidate?.token === "string" &&
      typeof candidate.savedAt === "number" &&
      now - candidate.savedAt <= DELETE_TOKEN_MAX_AGE_MS
    ) {
      live[jobId] = { token: candidate.token, savedAt: candidate.savedAt };
    }
  }
  return live;
}

function writeTokens(tokens: Record<string, StoredDeleteToken>) {
  try {
    localStorage.setItem(DELETE_TOKENS_STORAGE_KEY, JSON.stringify(tokens));
  } catch {
    // Storage full or blocked: the job stays deletable by an admin only.
  }
}

export function saveDeleteToken(jobId: string, token: string) {
  writeTokens({ ...readLiveTokens(), [jobId]: { token, savedAt: Date.now() } });
}

export function getDeleteToken(jobId: string): string | null {
  return readLiveTokens()[jobId]?.token ?? null;
}

export function removeDeleteToken(jobId: string) {
  const tokens = readLiveTokens();
  delete tokens[jobId];
  writeTokens(tokens);
}
