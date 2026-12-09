// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  resolveStoredAudioVisualizerEnabled,
  storeAudioVisualizerEnabled,
} from "./audio-visualizer-settings";

describe("audio visualizer settings", () => {
  afterEach(() => localStorage.clear());

  it("defaults to off and round-trips through storage", () => {
    expect(resolveStoredAudioVisualizerEnabled()).toBe(false);
    storeAudioVisualizerEnabled(true);
    expect(resolveStoredAudioVisualizerEnabled()).toBe(true);
    storeAudioVisualizerEnabled(false);
    expect(resolveStoredAudioVisualizerEnabled()).toBe(false);
  });
});
