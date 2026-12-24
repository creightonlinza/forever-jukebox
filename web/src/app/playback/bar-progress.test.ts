import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore, type AppStoreState } from "../store";
import { getBarProgress } from "./bar-progress";

const { player, wubmachine } = vi.hoisted(() => ({
  player: { getCurrentTime: vi.fn() },
  wubmachine: { getPosition: vi.fn() },
}));
vi.mock("../runtime", () => ({ getAppContext: () => ({ player, wubmachine }) }));

const initial = useAppStore.getState();
beforeEach(() => {
  const bar = { start: 0, duration: 2 };
  useAppStore.setState({
    vizData: { beats: [{ ...bar, parent: bar }], edges: [] } as unknown as AppStoreState["vizData"],
  });
});
afterEach(() => useAppStore.setState(initial, true));

it("reads the jukebox bar from the player", () => {
  player.getCurrentTime.mockReturnValue(1.5);
  expect(getBarProgress()).toBe(0.75);
});

it("reads the remix bar from the Wub Machine", () => {
  useAppStore.setState({ playMode: "wubmachine" });
  wubmachine.getPosition.mockReturnValue((240 / 140) * 1.25);
  expect(getBarProgress()).toBeCloseTo(0.25);
});

it("has no progress without bar data", () => {
  useAppStore.setState({ vizData: null });
  expect(getBarProgress()).toBeNull();
});
