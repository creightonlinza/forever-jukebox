import { getCurrentTrackId, useAppStore } from "./store";
import { urlForTrack } from "./tabs";

// In-app feedback posts straight to the instance's Google Form. Other clients
// may post to the same form, so the version field carries the platform.
type FeedbackForm = {
  endpoint: string;
  entry: { feedback: string; appVersion: string; device: string; host: string };
};

// Config value: "<form id>,<feedback>,<app version>,<device>,<host>", where
// the last four are the numeric entry IDs of the form's fields.
export function parseFeedbackForm(
  value: string | null | undefined,
): FeedbackForm | null {
  const parts = (value ?? "").split(",").map((part) => part.trim());
  const [formId, ...entries] = parts;
  if (
    parts.length !== 5 ||
    !/^[\w-]+$/.test(formId) ||
    !entries.every((id) => /^\d+$/.test(id))
  ) {
    return null;
  }
  const [feedback, appVersion, device, host] = entries.map(
    (id) => `entry.${id}`,
  );
  return {
    endpoint: `https://docs.google.com/forms/d/e/${formId}/formResponse`,
    entry: { feedback, appVersion, device, host },
  };
}

const TIMEOUT_MS = 30_000;

function deviceSummary(): string {
  const parts: string[] = [];
  if (typeof navigator !== "undefined") {
    parts.push(navigator.userAgent);
  }
  if (typeof screen !== "undefined") {
    parts.push(`${screen.width}×${screen.height}`);
  }
  if (typeof navigator !== "undefined" && navigator.language) {
    parts.push(navigator.language);
  }
  return parts.join(" | ");
}

// The app is self-hosted by others too, so reports arrive from deployments
// whose code may have drifted; the origin identifies which one sent this.
// With a track in context the value is its listen URL, tuning included.
function hostSummary(): string {
  if (typeof location === "undefined") {
    return "";
  }
  const trackId = getCurrentTrackId();
  if (!trackId) {
    return location.origin;
  }
  const { tuningParams, playMode } = useAppStore.getState();
  return urlForTrack(trackId, location.origin, tuningParams, playMode);
}

// Google Forms sends no CORS headers, so the response is opaque: a resolved
// fetch means the request reached Google, not that the row was recorded.
// Genuine network failure (offline, DNS, timeout) still rejects.
export async function submitFeedback(text: string): Promise<boolean> {
  const form = parseFeedbackForm(
    useAppStore.getState().appConfig?.feedback_form,
  );
  if (!form) {
    return false;
  }
  const body = new URLSearchParams({
    [form.entry.feedback]: text,
    [form.entry.appVersion]: `Web ${__APP_VERSION__}`,
    [form.entry.device]: deviceSummary(),
    [form.entry.host]: hostSummary(),
  });

  // AbortSignal.timeout is unavailable on the legacy targets the bundle
  // supports; the AbortController polyfill covers this path.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Content-Type is left to URLSearchParams: a hand-set header is not
    // CORS-safelisted and would be rejected under no-cors.
    await fetch(form.endpoint, {
      method: "POST",
      mode: "no-cors",
      body,
      // The dialog closes on Send, so the tab may be closed while the request
      // is still in flight; the body is far below the keepalive size limit.
      keepalive: true,
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
