export type RandomMode = "random" | "seeded" | "deterministic";

const DEFAULT_SEED = 123456789;
const MIX_CONSTANT = 0x6d2b79f5;
const MASK_32 = 0xffffffff;
const UINT32_RANGE = 4294967296;

export function createRng(mode: RandomMode, seed?: number): () => number {
  if (mode === "random") {
    return Math.random;
  }
  let t = seed ?? DEFAULT_SEED;
  return function rng() {
    t += MIX_CONSTANT;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return (((x ^ (x >>> 14)) >>> 0) % (MASK_32 + 1)) / UINT32_RANGE;
  };
}

// Lets callers read upcoming draws without consuming them; next() yields the wrapped sequence unchanged.
export function createPeekableRng(rng: () => number): {
  next: () => number;
  peek: (offset: number) => number;
} {
  const buffer: number[] = [];
  return {
    next: () => (buffer.length > 0 ? (buffer.shift() as number) : rng()),
    peek: (offset: number) => {
      while (buffer.length <= offset) {
        buffer.push(rng());
      }
      return buffer[offset];
    },
  };
}
