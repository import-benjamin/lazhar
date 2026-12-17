export interface Disposable { dispose(): void }

export class DuplicateContributionError extends Error {
  constructor(readonly qid: string) { super(`Duplicate contribution "${qid}"`); }
}

export class Registry<T> {
  private items = new Map<string, T>();
  private listeners = new Set<() => void>();

  register(qid: string, item: T): Disposable {
    if (this.items.has(qid)) throw new DuplicateContributionError(qid);
    this.items.set(qid, item);
    this.emit();
    return {
      dispose: () => {
        if (this.items.get(qid) === item) { this.items.delete(qid); this.emit(); }
      },
    };
  }
  get(qid: string): T | undefined { return this.items.get(qid); }
  list(): readonly T[] { return [...this.items.values()]; }
  onChange(cb: () => void): Disposable {
    this.listeners.add(cb);
    return { dispose: () => void this.listeners.delete(cb) };
  }
  private emit() { for (const l of this.listeners) l(); }
}

