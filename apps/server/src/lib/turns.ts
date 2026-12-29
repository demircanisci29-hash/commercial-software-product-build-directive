/** Lets a few things happen at once and makes the others wait, first come, first served. */
export class Turns {
  readonly #atOnce: number;
  readonly #longestQueue: number;
  readonly #queue: (() => void)[] = [];
  #running = 0;

  constructor(atOnce: number, longestQueue: number) {
    this.#atOnce = atOnce;
    this.#longestQueue = longestQueue;
  }

  /** Runs `work` when it is its turn. When too many are waiting already, it throws what `refuse` makes. */
  async take<T>(work: () => Promise<T>, refuse: () => Error): Promise<T> {
    if (this.#running < this.#atOnce) this.#running += 1;
    else if (this.#queue.length < this.#longestQueue) await new Promise<void>((resolve) => this.#queue.push(resolve));
    else throw refuse();
    try {
      return await work();
    } finally {
      const next = this.#queue.shift();
      // The place goes straight to the next one, so nobody can slip in between.
      if (next) next();
      else this.#running -= 1;
    }
  }
}
