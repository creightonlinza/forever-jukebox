// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { getCurrentJobId, useAppStore } from "./store";

describe("app store", () => {
  it("exposes the Phase 3 slice fields with bootstrap defaults", () => {
    const s = useAppStore.getState();
    expect(s.activeTabId).toBe("top");
    expect(s.playMode).toBe("jukebox");
    expect(s.topSongsTab).toBe("top");
    expect(s.searchTab).toBe("search");
    expect(s.isRunning).toBe(false);
    expect(s.sleepTimer).toEqual({
      configuredDurationMs: null,
      endTimeMs: null,
      remainingMs: 0,
    });
    expect(s.deletedEdgeIds).toEqual([]);
    expect(s.favorites).toEqual([]);
    expect(s.appConfig).toBeNull();
  });

  it("reads always reflect the latest snapshot", () => {
    useAppStore.setState({ lastJobId: "a3f3c0dc73c6476c9db95c227f9206f2" });
    expect(useAppStore.getState().lastJobId).toBe(
      "a3f3c0dc73c6476c9db95c227f9206f2",
    );
    useAppStore.setState({ lastJobId: null });
    expect(useAppStore.getState().lastJobId).toBeNull();
  });

  it("keeps source ids out of the play tab URL", () => {
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    useAppStore.setState({ lastTrackId: "yt-id", lastJobId: null, tuningParams: null });
    expect(getCurrentJobId()).toBeNull();
    useAppStore.getState().navigateToTabWithState("play");
    expect(useAppStore.getState().navigationRequest?.to.split("?")[0]).toBe("/listen");

    useAppStore.setState({ lastJobId: jobId });
    expect(getCurrentJobId()).toBe(jobId);
    useAppStore.getState().navigateToTabWithState("play");
    expect(useAppStore.getState().navigationRequest?.to.split("?")[0]).toBe(`/listen/${jobId}`);
  });

  it("serializes the stored tuning, never the current URL's", () => {
    window.history.replaceState(null, "", "/listen/a3f3c0dc73c6476c9db95c227f9206f2?thresh=55");
    useAppStore.setState({ tuningParams: null });
    useAppStore.getState().navigateToTabWithState("play");
    expect(useAppStore.getState().navigationRequest?.to).not.toContain("thresh");
    window.history.replaceState(null, "", "/");
  });
});
