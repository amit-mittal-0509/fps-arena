/** Small seeded generator (mulberry32). All simulation randomness goes through it so matches are repeatable. */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0; }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  int(n: number): number { return Math.floor(this.next() * n); }
  pick<T>(list: readonly T[]): T {
    if (!list.length) throw new Error('Rng.pick: empty list');
    return list[this.int(list.length)] as T;
  }
  /** Roughly normal, mean 0, about 1 standard deviation, bounded to +-3. */
  gauss(): number { return (this.next() + this.next() + this.next() - 1.5) * 2; }
}
