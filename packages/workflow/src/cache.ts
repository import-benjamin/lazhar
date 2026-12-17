export interface CacheEntry {
  outputs: Record<string, unknown>;
  /** content hash per output port, so downstream keys never re-hash a cached value */
  hashes: Record<string, string>;
}

export interface WorkflowCache {
  get(key: string): CacheEntry | undefined | Promise<CacheEntry | undefined>;
  set(key: string, entry: CacheEntry): void | Promise<void>;
}

export class MemoryCache implements WorkflowCache {
  private m = new Map<string, CacheEntry>();
  constructor(private readonly maxEntries = 256) {}
  get(key: string) {
    const e = this.m.get(key);
    if (e) { this.m.delete(key); this.m.set(key, e); }       // refresh recency
    return e;
  }
  set(key: string, e: CacheEntry) {
    this.m.delete(key); this.m.set(key, e);
    if (this.m.size > this.maxEntries) this.m.delete(this.m.keys().next().value!);
  }
}

