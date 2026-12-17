import { openProjectStore, type ProjectStore } from "./opfs";
import { ProjectDocSchema, type ProjectDoc } from "./project";

/**
 * Storage backends are plugins: anything that can list/load/save/remove
 * project documents. First-party backends (OPFS, localStorage, HTTP/S3-style
 * REST endpoint) ship here; third-party storage plugins implement the same
 * interface and register through a manifest `contributes.storage` entry.
 */

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
}

export interface StorageBackend {
  id: string;
  name: string;
  /** "builtin" backends ship with the app; plugin backends get their plugin id. */
  source: string;
  /** Compatible with the editor's ProjectStore interface. */
  readonly persistent: boolean;
  list(): Promise<ProjectSummary[]>;
  load(id: string): Promise<ProjectDoc | null>;
  save(doc: ProjectDoc): Promise<void>;
  remove(id: string): Promise<void>;
}

/** OPFS — the default browser-private store. */
export function opfsBackend(): StorageBackend {
  let store: Promise<ProjectStore> | null = null;
  const get = () => (store ??= openProjectStore());
  return {
    id: "opfs",
    name: "Browser OPFS",
    source: "builtin",
    persistent: true,
    list: async () => (await get()).list(),
    load: async (id) => (await get()).load(id),
    save: async (doc) => {
      await (await get()).save(doc);
    },
    remove: async (id) => {
      await (await get()).remove(id);
    },
  };
}

/** localStorage — fallback/persistent across OPFS eviction. */
export function localStorageBackend(): StorageBackend {
  const key = (id: string) => `lazhar:project:${id}`;
  const indexKey = "lazhar:projects";
  const readIndex = (): ProjectSummary[] => {
    try {
      return JSON.parse(localStorage.getItem(indexKey) ?? "[]") as ProjectSummary[];
    } catch {
      return [];
    }
  };
  const writeIndex = (list: ProjectSummary[]) => {
    try {
      localStorage.setItem(indexKey, JSON.stringify(list));
    } catch {
      /* full */
    }
  };
  return {
    id: "local",
    name: "localStorage",
    source: "builtin",
    persistent: true,
    list: async () => readIndex().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    load: async (id) => {
      try {
        const raw = localStorage.getItem(key(id));
        return raw ? ProjectDocSchema.parse(JSON.parse(raw)) : null;
      } catch {
        return null;
      }
    },
    save: async (doc) => {
      try {
        localStorage.setItem(key(doc.id), JSON.stringify(doc));
        const list = readIndex().filter((p) => p.id !== doc.id);
        list.push({ id: doc.id, name: doc.name, updatedAt: doc.updatedAt });
        writeIndex(list);
      } catch {
        throw new Error("localStorage is full or unavailable");
      }
    },
    remove: async (id) => {
      try {
        localStorage.removeItem(key(id));
      } catch {
        /* ignore */
      }
      writeIndex(readIndex().filter((p) => p.id !== id));
    },
  };
}

/**
 * Authentication for the HTTP backend.
 *
 * - `bearer`: sent as `Authorization: Bearer <token>` on every request
 *   (typical for API-gateway fronts of S3).
 * - `headers`: extra static headers (e.g. an `x-api-key`).
 * - Presigned URLs need no field here: paste a presigned base URL (query
 *   signature included) as the endpoint — the signature travels with the URL.
 */
export interface HttpAuth {
  bearer?: string;
  headers?: Record<string, string>;
}

/** Merge auth into a request's headers. Returns a fresh object. */
export function authHeaders(auth: HttpAuth | undefined, extra?: Record<string, string>): Record<string, string> {
  return { ...auth?.headers, ...(auth?.bearer ? { authorization: `Bearer ${auth.bearer}` } : {}), ...extra };
}

/**
 * HTTP backend for S3-style/REST endpoints: expects
 *   GET    {base}/projects          -> ProjectSummary[]
 *   GET    {base}/projects/{id}     -> ProjectDoc
 *   PUT    {base}/projects/{id}     -> body ProjectDoc
 *   DELETE {base}/projects/{id}
 * An S3-compatible endpoint works behind a thin REST gateway (or a presigned
 * URL per object); any static host that accepts PUT works.
 */
export function httpBackend(baseUrl: string, name = "HTTP endpoint", auth?: HttpAuth): StorageBackend {
  const base = baseUrl.replace(/\/+$/, "");
  return {
    id: `http:${base}`,
    name,
    source: "builtin",
    persistent: true,
    list: async () => {
      const res = await fetch(`${base}/projects`, { headers: authHeaders(auth) });
      if (!res.ok) throw new Error(`GET ${base}/projects -> ${res.status}`);
      return (await res.json()) as ProjectSummary[];
    },
    load: async (id) => {
      const res = await fetch(`${base}/projects/${encodeURIComponent(id)}`, { headers: authHeaders(auth) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GET project ${id} -> ${res.status}`);
      return ProjectDocSchema.parse(await res.json());
    },
    save: async (doc) => {
      const res = await fetch(`${base}/projects/${encodeURIComponent(doc.id)}`, {
        method: "PUT",
        headers: authHeaders(auth, { "content-type": "application/json" }),
        body: JSON.stringify(doc),
      });
      if (!res.ok) throw new Error(`PUT project ${doc.id} -> ${res.status}`);
    },
    remove: async (id) => {
      const res = await fetch(`${base}/projects/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: authHeaders(auth),
      });
      if (!res.ok && res.status !== 404) throw new Error(`DELETE project ${id} -> ${res.status}`);
    },
  };
}
