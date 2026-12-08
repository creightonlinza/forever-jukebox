import { beforeEach, describe, expect, it } from "vitest";
import {
  resolveStoredAnchorHighlight,
  resolveStoredUpcomingJumpHighlight,
  storeAnchorHighlight,
  storeUpcomingJumpHighlight,
} from "./anchorHighlight";

function setLocalStorage() {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  } as Storage;
  return store;
}

describe("anchor highlight preference", () => {
  beforeEach(() => {
    setLocalStorage();
  });

  it("defaults to disabled when storage is empty", () => {
    expect(resolveStoredAnchorHighlight()).toBe(false);
  });

  it("persists and reads enabled state", () => {
    storeAnchorHighlight(true);
    expect(localStorage.getItem("fj-highlight-anchor-branch")).toBe("1");
    expect(resolveStoredAnchorHighlight()).toBe(true);
  });

  it("supports older true values", () => {
    localStorage.setItem("fj-highlight-anchor-branch", "true");
    expect(resolveStoredAnchorHighlight()).toBe(true);
  });
});

describe("upcoming jump highlight preference", () => {
  beforeEach(() => {
    setLocalStorage();
  });

  it("defaults to enabled when storage is empty", () => {
    expect(resolveStoredUpcomingJumpHighlight()).toBe(true);
  });

  it("is disabled when 0 is stored", () => {
    localStorage.setItem("fj-highlight-upcoming-jump", "0");
    expect(resolveStoredUpcomingJumpHighlight()).toBe(false);
  });

  it("persists and reads both states", () => {
    storeUpcomingJumpHighlight(false);
    expect(localStorage.getItem("fj-highlight-upcoming-jump")).toBe("0");
    expect(resolveStoredUpcomingJumpHighlight()).toBe(false);
    storeUpcomingJumpHighlight(true);
    expect(localStorage.getItem("fj-highlight-upcoming-jump")).toBe("1");
    expect(resolveStoredUpcomingJumpHighlight()).toBe(true);
  });
});
