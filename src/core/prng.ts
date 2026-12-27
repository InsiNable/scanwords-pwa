/**
 * Fast, deterministic seeded PRNG (Mulberry32 with SplitMix-style seeding)
 * so identical numeric seeds always produce identical scanwords.
 */
export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    // Mix both high and low bits of JS numbers cleanly into a non-zero 32-bit state
    const hi = Math.floor(seed / 0x100000000) | 0;
    const lo = seed | 0;
    let s = (lo ^ Math.imul(hi ^ 0x9e3779b9, 0x85ebca6b)) >>> 0;
    s = Math.imul(s ^ (s >>> 16), 0x7feb352d) >>> 0;
    s = Math.imul(s ^ (s >>> 15), 0x846ca68b) >>> 0;
    this.state = (s ^ (s >>> 16)) >>> 0;
  }

  /** Returns a uniform uint32 in [0, 2^32). */
  nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Returns a uniform float in [0, 1). */
  nextFloat(): number {
    return this.nextUint32() / 4294967296;
  }

  /** Returns a uniform integer in [0, bound). */
  nextInt(bound: number): number {
    if (bound <= 1) return 0;
    return this.nextUint32() % bound;
  }

  /** Returns a uniform integer in [minInclusive, maxInclusive]. */
  nextRange(minInclusive: number, maxInclusive: number): number {
    if (maxInclusive <= minInclusive) return minInclusive;
    return minInclusive + this.nextInt(maxInclusive - minInclusive + 1);
  }

  /** Derives an independent child seed. */
  nextSeed(): number {
    const a = this.nextUint32();
    const b = this.nextUint32();
    return a * 0x100000000 + b;
  }

  /** In-place Fisher-Yates shuffle. */
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }
}
