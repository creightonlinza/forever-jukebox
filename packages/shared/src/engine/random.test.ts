import { describe, expect, it } from "vitest";
import { createPeekableRng, createRng } from "./random";

describe("createRng", () => {
  it("matches the seed-1337 golden sequence for seeded mode", () => {
    const rng = createRng("seeded", 1337);
    const actual = Array.from({ length: 5 }, () => rng());
    const expected = [
      0.1844118325971067,
      0.18998925131745636,
      0.8104719922412187,
      0.6437488221563399,
      0.430774615611881,
    ];

    expect(actual).toEqual(expected);
  });

  it("uses the same deterministic algorithm as seeded mode", () => {
    const seeded = createRng("seeded", 1337);
    const deterministic = createRng("deterministic", 1337);

    const seededValues = Array.from({ length: 8 }, () => seeded());
    const deterministicValues = Array.from({ length: 8 }, () => deterministic());

    expect(deterministicValues).toEqual(seededValues);
  });
});

describe("createPeekableRng", () => {
  it("returns the wrapped sequence from next() whatever was peeked", () => {
    const expected = Array.from({ length: 40 }, createRng("seeded", 99));
    const peekable = createPeekableRng(createRng("seeded", 99));
    const actual: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      if (i % 3 === 0) {
        peekable.peek(i % 7);
      }
      actual.push(peekable.next());
    }

    expect(actual).toEqual(expected);
  });

  it("peeks the value next() returns at that offset", () => {
    const expected = Array.from({ length: 6 }, createRng("seeded", 5));
    const peekable = createPeekableRng(createRng("seeded", 5));

    expect(peekable.peek(3)).toBe(expected[3]);
    expect(peekable.peek(0)).toBe(expected[0]);
    expect(peekable.next()).toBe(expected[0]);
    expect(peekable.peek(0)).toBe(expected[1]);
    expect(peekable.peek(4)).toBe(expected[5]);
    expect(Array.from({ length: 5 }, peekable.next)).toEqual(expected.slice(1));
  });

  it("draws nothing from the wrapped rng until asked", () => {
    let draws = 0;
    const peekable = createPeekableRng(() => {
      draws += 1;
      return draws;
    });

    expect(draws).toBe(0);
    expect(peekable.peek(2)).toBe(3);
    expect(draws).toBe(3);
    expect(peekable.next()).toBe(1);
    expect(draws).toBe(3);
  });
});
