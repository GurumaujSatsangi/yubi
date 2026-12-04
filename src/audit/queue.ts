/**
 * Minimal in-process job queue: FIFO, fixed concurrency, bounded length (backpressure),
 * de-duplicated by job id so the same call is never processed twice at the same time.
 * Durability comes from SQLite, not from the queue: on startup every call with
 * status 'queued' is enqueued again, so a crash loses no work.
 */
export class JobQueue {
  private pending: string[] = [];
  private known = new Set<string>(); // queued or running
  private running = 0;
  private idleWaiters: (() => void)[] = [];

  constructor(
    private worker: (id: string) => Promise<void>,
    private concurrency = 4,
    readonly maxLength = 50_000,
  ) {}

  get size() { return this.pending.length; }
  get active() { return this.running; }
  hasRoom(n: number) { return this.pending.length + n <= this.maxLength; }

  /** Returns false if the id is already queued/running. */
  enqueue(id: string): boolean {
    if (this.known.has(id)) return false;
    this.known.add(id);
    this.pending.push(id);
    this.pump();
    return true;
  }

  /** Resolves when nothing is queued or running (used by tests, the CLI and benchmarks). */
  onIdle(): Promise<void> {
    if (this.running === 0 && this.pending.length === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private pump() {
    while (this.running < this.concurrency && this.pending.length > 0) {
      const id = this.pending.shift()!;
      this.running++;
      // worker is expected to record its own failures; this catch is the last line of defence
      this.worker(id)
        .catch(() => {})
        .finally(() => {
          this.running--;
          this.known.delete(id);
          this.pump();
          if (this.running === 0 && this.pending.length === 0) this.idleWaiters.splice(0).forEach((r) => r());
        });
    }
  }
}
