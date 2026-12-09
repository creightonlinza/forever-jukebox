// Passive analysis tap shared by every audio producer on one AudioContext.
// Sources connect to the analyser only while a consumer holds it; the analyser has no output.

const ANALYSER_FFT_SIZE = 2048;

type TapState = {
  sources: Set<AudioNode>;
  analyser: AnalyserNode | null;
  holders: number;
};

type AnalyserLease = {
  analyser: AnalyserNode;
  release(): void;
};

const taps = new WeakMap<BaseAudioContext, TapState>();

function getTap(context: BaseAudioContext): TapState {
  let tap = taps.get(context);
  if (!tap) {
    tap = { sources: new Set(), analyser: null, holders: 0 };
    taps.set(context, tap);
  }
  return tap;
}

function safeConnect(node: AudioNode, analyser: AnalyserNode) {
  try {
    node.connect(analyser);
  } catch {
    // no-op
  }
}

function safeDisconnect(node: AudioNode, analyser: AnalyserNode) {
  try {
    node.disconnect(analyser);
  } catch {
    // no-op
  }
}

// Records a producer output node; returns a function that unregisters and disconnects it.
export function registerAnalysisSource(
  context: BaseAudioContext,
  node: AudioNode,
): () => void {
  const tap = getTap(context);
  if (!tap.sources.has(node)) {
    tap.sources.add(node);
    if (tap.analyser) {
      safeConnect(node, tap.analyser);
    }
  }
  return () => {
    if (!tap.sources.delete(node)) {
      return;
    }
    if (tap.analyser) {
      safeDisconnect(node, tap.analyser);
    }
  };
}

// Restores the analyser connection of a registered node after a full node.disconnect().
export function reattachAnalysisSource(
  context: BaseAudioContext,
  node: AudioNode,
) {
  const tap = taps.get(context);
  if (tap?.analyser && tap.sources.has(node)) {
    safeConnect(node, tap.analyser);
  }
}

// Reference-counted analyser; null when the context cannot create one.
export function acquireAnalyser(context: BaseAudioContext): AnalyserLease | null {
  if (typeof context.createAnalyser !== "function") {
    return null;
  }
  const tap = getTap(context);
  if (!tap.analyser) {
    const analyser = context.createAnalyser();
    analyser.fftSize = ANALYSER_FFT_SIZE;
    tap.analyser = analyser;
    tap.sources.forEach((node) => safeConnect(node, analyser));
  }
  const analyser = tap.analyser;
  tap.holders += 1;
  let released = false;
  return {
    analyser,
    release() {
      if (released) {
        return;
      }
      released = true;
      tap.holders -= 1;
      if (tap.holders > 0 || tap.analyser !== analyser) {
        return;
      }
      tap.sources.forEach((node) => safeDisconnect(node, analyser));
      tap.analyser = null;
    },
  };
}
