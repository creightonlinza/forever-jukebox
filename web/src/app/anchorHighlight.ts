const anchorHighlightStorageKey = "fj-highlight-anchor-branch";

export function resolveStoredAnchorHighlight(): boolean {
  const stored = localStorage.getItem(anchorHighlightStorageKey);
  return stored === "1" || stored === "true";
}

export function storeAnchorHighlight(enabled: boolean) {
  localStorage.setItem(anchorHighlightStorageKey, enabled ? "1" : "0");
}

const upcomingJumpHighlightStorageKey = "fj-highlight-upcoming-jump";

// On by default; only a stored "0" turns it off.
export function resolveStoredUpcomingJumpHighlight(): boolean {
  return localStorage.getItem(upcomingJumpHighlightStorageKey) !== "0";
}

export function storeUpcomingJumpHighlight(enabled: boolean) {
  localStorage.setItem(upcomingJumpHighlightStorageKey, enabled ? "1" : "0");
}
