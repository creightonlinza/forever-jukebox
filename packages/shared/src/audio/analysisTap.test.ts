import { describe, expect, it } from "vitest";
import {
  acquireAnalyser,
  reattachAnalysisSource,
  registerAnalysisSource,
} from "./analysisTap";

class FakeNode {
  readonly outputs = new Set<unknown>();
  connect(target: unknown) {
    this.outputs.add(target);
  }
  disconnect(target?: unknown) {
    if (target === undefined) {
      this.outputs.clear();
      return;
    }
    if (!this.outputs.delete(target)) {
      throw new Error("not connected");
    }
  }
}

class FakeAnalyser extends FakeNode {
  fftSize = 0;
}

function createContext() {
  const created: FakeAnalyser[] = [];
  const context = {
    createAnalyser: () => {
      const analyser = new FakeAnalyser();
      created.push(analyser);
      return analyser;
    },
  } as unknown as BaseAudioContext;
  return { context, created };
}

const asNode = (node: FakeNode) => node as unknown as AudioNode;

describe("analysisTap", () => {
  it("returns null when the context has no createAnalyser", () => {
    const context = {} as BaseAudioContext;
    const node = new FakeNode();
    registerAnalysisSource(context, asNode(node));
    expect(acquireAnalyser(context)).toBeNull();
    expect(node.outputs.size).toBe(0);
  });

  it("connects sources registered before and after acquire", () => {
    const { context, created } = createContext();
    const before = new FakeNode();
    const after = new FakeNode();
    registerAnalysisSource(context, asNode(before));
    expect(before.outputs.size).toBe(0);
    const lease = acquireAnalyser(context);
    expect(lease?.analyser).toBe(created[0]);
    expect(created[0].fftSize).toBe(2048);
    expect(before.outputs.has(created[0])).toBe(true);
    registerAnalysisSource(context, asNode(after));
    expect(after.outputs.has(created[0])).toBe(true);
    expect(created[0].outputs.size).toBe(0);
  });

  it("shares one analyser and disconnects all sources on the last release", () => {
    const { context, created } = createContext();
    const node = new FakeNode();
    const destination = {};
    node.connect(destination);
    registerAnalysisSource(context, asNode(node));
    const first = acquireAnalyser(context);
    const second = acquireAnalyser(context);
    expect(created).toHaveLength(1);
    expect(second?.analyser).toBe(first?.analyser);
    first?.release();
    first?.release();
    expect(node.outputs.has(created[0])).toBe(true);
    second?.release();
    expect(node.outputs.has(created[0])).toBe(false);
    expect(node.outputs.has(destination)).toBe(true);
    const third = acquireAnalyser(context);
    expect(created).toHaveLength(2);
    expect(third?.analyser).toBe(created[1]);
    expect(node.outputs.has(created[1])).toBe(true);
  });

  it("is idempotent per node and unregister disconnects only the analyser", () => {
    const { context, created } = createContext();
    const node = new FakeNode();
    const destination = {};
    node.connect(destination);
    const unregister = registerAnalysisSource(context, asNode(node));
    registerAnalysisSource(context, asNode(node));
    const lease = acquireAnalyser(context);
    expect(node.outputs.size).toBe(2);
    unregister();
    unregister();
    expect(node.outputs.has(created[0])).toBe(false);
    expect(node.outputs.has(destination)).toBe(true);
    lease?.release();
    expect(node.outputs.has(destination)).toBe(true);
  });

  it("reattaches a registered node after a full disconnect", () => {
    const { context, created } = createContext();
    const node = new FakeNode();
    const stranger = new FakeNode();
    registerAnalysisSource(context, asNode(node));
    const lease = acquireAnalyser(context);
    node.disconnect();
    reattachAnalysisSource(context, asNode(node));
    reattachAnalysisSource(context, asNode(stranger));
    expect(node.outputs.has(created[0])).toBe(true);
    expect(stranger.outputs.size).toBe(0);
    lease?.release();
    reattachAnalysisSource(context, asNode(node));
    expect(node.outputs.size).toBe(0);
  });
});
