const enabledStorageKey = "fj-audio-visualizer-enabled";

export function resolveStoredAudioVisualizerEnabled(): boolean {
  try {
    return localStorage.getItem(enabledStorageKey) === "1";
  } catch {
    return false;
  }
}

export function storeAudioVisualizerEnabled(enabled: boolean) {
  try {
    localStorage.setItem(enabledStorageKey, enabled ? "1" : "0");
  } catch {
    // The setting still applies for this session without storage.
  }
}
