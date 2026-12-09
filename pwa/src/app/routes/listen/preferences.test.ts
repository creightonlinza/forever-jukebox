import { beforeEach, describe, expect, it } from "vitest";
import {
  resolveStoredSpectrumEnabled,
  resolveStoredUpcomingJumpHighlight,
  resolveStoredVolume,
  storeSpectrumEnabled,
  storeUpcomingJumpHighlight,
  storeVolume,
} from "./preferences";

describe("volume preference", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to full volume when storage is empty", () => {
    expect(resolveStoredVolume()).toBe(100);
  });

  it("persists and reads the volume, including mute", () => {
    storeVolume(42);
    expect(localStorage.getItem("fj-volume")).toBe("42");
    expect(resolveStoredVolume()).toBe(42);
    storeVolume(0);
    expect(resolveStoredVolume()).toBe(0);
  });
});

describe("spectrum preference", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to off and shares the web storage key", () => {
    expect(resolveStoredSpectrumEnabled()).toBe(false);
    storeSpectrumEnabled(true);
    expect(localStorage.getItem("fj-audio-visualizer-enabled")).toBe("1");
    expect(resolveStoredSpectrumEnabled()).toBe(true);
  });
});

describe("upcoming jump highlight preference", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to on when storage is empty", () => {
    expect(resolveStoredUpcomingJumpHighlight()).toBe(true);
  });

  it("turns off only for a stored 0", () => {
    storeUpcomingJumpHighlight(false);
    expect(localStorage.getItem("fj-highlight-upcoming-jump")).toBe("0");
    expect(resolveStoredUpcomingJumpHighlight()).toBe(false);
    storeUpcomingJumpHighlight(true);
    expect(localStorage.getItem("fj-highlight-upcoming-jump")).toBe("1");
    expect(resolveStoredUpcomingJumpHighlight()).toBe(true);
    localStorage.setItem("fj-highlight-upcoming-jump", "false");
    expect(resolveStoredUpcomingJumpHighlight()).toBe(true);
  });
});
