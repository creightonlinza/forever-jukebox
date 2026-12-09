import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import { useListenHotkeys } from "./useListenHotkeys";

type Props = Parameters<typeof useListenHotkeys>[0];

function renderHotkeys(isActive: boolean) {
  const props = {
    isActive,
    playMode: "jukebox",
    selectedEdge: null,
    isRunning: false,
    isPaused: false,
    isTuningOpen: false,
    isInfoOpen: false,
    isExportOpen: false,
    engineRef: { current: null },
    bringItHomeModeRef: { current: false },
    setBringItHomeMode: vi.fn(),
    showShortcutToast: vi.fn(),
    t: vi.fn((key: string) => key),
    openTuningModalTab: vi.fn(),
    togglePlayback: vi.fn(),
    selectAdjacentBranch: vi.fn(),
    deleteSelectedBranch: vi.fn(),
    toggleSelectedAnchorBranch: vi.fn(() => false),
    customAnchor: { isEditing: () => false },
  } as unknown as Props;
  renderHook(() => useListenHotkeys(props));
  return props;
}

function pointerClick(button: HTMLElement) {
  button.focus();
  fireEvent.click(button, { detail: 1 });
}

describe("useListenHotkeys pointer focus", () => {
  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
  });

  it("hands focus back after a pointer click so Space toggles playback", () => {
    const props = renderHotkeys(true);
    const button = document.body.appendChild(document.createElement("button"));
    pointerClick(button);
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { code: "Space" });
    expect(props.togglePlayback).toHaveBeenCalledOnce();
  });

  it("keeps focus on a keyboard-activated button", () => {
    renderHotkeys(true);
    const button = document.body.appendChild(document.createElement("button"));
    button.focus();
    fireEvent.click(button, { detail: 0 });
    expect(document.activeElement).toBe(button);
  });

  it("leaves focus alone while the route is inactive", () => {
    renderHotkeys(false);
    const button = document.body.appendChild(document.createElement("button"));
    pointerClick(button);
    expect(document.activeElement).toBe(button);
  });
});
