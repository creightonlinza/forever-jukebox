import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseFeedbackForm, submitFeedback } from "./feedback";
import { useAppStore } from "./store";

const FORM = "form-ID_1,11,22,33,44";
const HOST_ENTRY = "entry.44";
const ORIGIN = "https://jukebox.example";

function lastCall() {
  const [url, init] = (fetch as any).mock.calls[0] as [string, RequestInit];
  return { url, init, body: String(init.body) };
}

describe("submitFeedback", () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null));
    vi.stubGlobal("location", { origin: ORIGIN });
    useAppStore.setState({
      appConfig: {
        allow_user_upload: false,
        allow_user_url: false,
        feedback_form: FORM,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useAppStore.setState({
      appConfig: null,
      lastTrackId: null,
      lastJobId: null,
      tuningParams: null,
      playMode: "jukebox",
    });
  });

  it("posts the four form fields to the form response endpoint", async () => {
    await submitFeedback("Playback stalls on track change");
    const { url, init, body } = lastCall();

    expect(url).toBe(
      "https://docs.google.com/forms/d/e/form-ID_1/formResponse",
    );
    expect(init.method).toBe("POST");
    const params = new URLSearchParams(body);
    expect(params.get("entry.11")).toBe("Playback stalls on track change");
    expect(params.get("entry.22")).toMatch(/^Web /);
    expect(params.get("entry.33")).not.toBeNull();
    expect(params.get("entry.44")).not.toBeNull();
  });

  it("sends nothing and reports failure when no form is configured", async () => {
    useAppStore.setState({ appConfig: null });
    await expect(submitFeedback("hi")).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends the origin as host when no track is in context", async () => {
    await submitFeedback("hi");
    const params = new URLSearchParams(lastCall().body);
    expect(params.get(HOST_ENTRY)).toBe(ORIGIN);
  });

  it("sends the listen URL with tuning as host when a track is in context", async () => {
    useAppStore.setState({ lastTrackId: "a3f3c0dc73c6476c9db95c227f9206f2", tuningParams: "thresh=40&d=1,2" });
    await submitFeedback("hi");
    const params = new URLSearchParams(lastCall().body);
    expect(params.get(HOST_ENTRY)).toBe(
      `${ORIGIN}/listen/a3f3c0dc73c6476c9db95c227f9206f2?thresh=40&d=1,2`,
    );
  });

  it("sends the origin as host while the track has no job yet", async () => {
    useAppStore.setState({ lastTrackId: "dQw4w9WgXcQ", lastJobId: null });
    await submitFeedback("hi");
    const params = new URLSearchParams(lastCall().body);
    expect(params.get(HOST_ENTRY)).toBe(ORIGIN);
  });

  it("sends the play mode in place of tuning outside jukebox mode", async () => {
    useAppStore.setState({
      lastTrackId: "a3f3c0dc73c6476c9db95c227f9206f2",
      tuningParams: "thresh=40",
      playMode: "autocanonizer",
    });
    await submitFeedback("hi");
    const params = new URLSearchParams(lastCall().body);
    expect(params.get(HOST_ENTRY)).toBe(
      `${ORIGIN}/listen/a3f3c0dc73c6476c9db95c227f9206f2?mode=autocanonizer`,
    );
  });

  it("encodes spaces as + rather than %20", async () => {
    await submitFeedback("two words");
    expect(lastCall().body).toContain("entry.11=two+words");
  });

  it("uses no-cors and leaves the content type to URLSearchParams", async () => {
    await submitFeedback("hi");
    const { init } = lastCall();
    expect(init.mode).toBe("no-cors");
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeInstanceOf(URLSearchParams);
  });

  it("survives a page unload while the request is in flight", async () => {
    await submitFeedback("hi");
    expect(lastCall().init.keepalive).toBe(true);
  });

  it("reports success when the opaque request resolves", async () => {
    await expect(submitFeedback("hi")).resolves.toBe(true);
  });

  it("reports failure when the request rejects", async () => {
    (fetch as any).mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(submitFeedback("hi")).resolves.toBe(false);
  });

  it("aborts and reports failure once the timeout elapses", async () => {
    vi.useFakeTimers();
    (fetch as any).mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );

    const pending = submitFeedback("hi");
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(pending).resolves.toBe(false);
  });
});

describe("parseFeedbackForm", () => {
  it("rejects unset and malformed values", () => {
    for (const value of [
      undefined,
      null,
      "",
      "form,1,2,3",
      "form,1,2,3,4,5",
      "form,1,2,3,x",
      "fo/rm,1,2,3,4",
      ",1,2,3,4",
    ]) {
      expect(parseFeedbackForm(value)).toBeNull();
    }
  });

  it("trims whitespace around each part", () => {
    expect(parseFeedbackForm(" form , 1, 2 ,3,4 ")?.entry).toEqual({
      feedback: "entry.1",
      appVersion: "entry.2",
      device: "entry.3",
      host: "entry.4",
    });
  });
});
