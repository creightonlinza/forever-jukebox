import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore, type AppStoreState } from "../store";
import { getBarProgress, markCanonBeat } from "./bar-progress";

const { player, wubmachine } = vi.hoisted(() => ({
  player: { getCurrentTime: vi.fn() },
  wubmachine: { getPosition: vi.fn() },
}));
vi.mock("../runtime", () => ({ getAppContext: () => ({ player, wubmachine }) }));

// A 2 s bar of four beats, then one 10 s bar the analysis never split.
const short = { start: 0, duration: 2 };
const long = { start: 2, duration: 10 };
const beats = [
  ...[0, 0.5, 1, 1.5].map((start) => ({ start, duration: 0.5, parent: short })),
  { start: 2, duration: 10, parent: long },
];

const initial = useAppStore.getState();
beforeEach(() =>
  useAppStore.setState({ vizData: { beats, edges: [] } as unknown as AppStoreState["vizData"] }),
);
afterEach(() => {
  useAppStore.setState(initial, true);
  vi.useRealTimers();
});

it("reads the jukebox bar from the track position", () => {
  player.getCurrentTime.mockReturnValue(1.5);
  expect(getBarProgress()).toBe(0.75);
});

it("counts beats before the first bar back from its downbeat", () => {
  const pickup = { start: 0, duration: 0.5 };
  const bar = { start: 0.5, duration: 2 };
  useAppStore.setState({
    vizData: { beats: [pickup, { ...bar, parent: bar }], edges: [] } as unknown as AppStoreState["vizData"],
  });
  player.getCurrentTime.mockReturnValue(0.25);
  expect(getBarProgress()).toBe(0.875);
});

it("splits a bar over 8 s into equal shorter ones", () => {
  player.getCurrentTime.mockReturnValue(2 + 10 / 4);
  expect(getBarProgress()).toBeCloseTo(0.5);
});

it("reads the Autocanonizer bar from the time since its last beat", () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  useAppStore.setState({ playMode: "autocanonizer", lastBeatIndex: 2 });
  vi.advanceTimersByTime(3000);
  markCanonBeat();
  vi.advanceTimersByTime(250);
  expect(getBarProgress()).toBeCloseTo(0.625);
});

it("reads the remix bar at 140 BPM", () => {
  useAppStore.setState({ playMode: "wubmachine" });
  wubmachine.getPosition.mockReturnValue((240 / 140) * 1.25);
  expect(getBarProgress()).toBeCloseTo(0.25);
});

it("has no progress without bar data", () => {
  useAppStore.setState({ vizData: null });
  expect(getBarProgress()).toBeNull();
});
