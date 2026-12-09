import { beforeEach, describe, expect, it } from "vitest";
import {
  resolveStoredSpectrumEnabled,
  resolveStoredVolume,
  storeSpectrumEnabled,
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
