import { ProjectDocSchema, touchProject, type ProjectDoc } from "./project";

/**
 * Project persistence. Primary backing is the Origin Private File System
 * (OPFS) under `projects/<id>.json`; environments without OPFS fall back to an
 * in-memory map so the whole API keeps working (tests, sandboxed iframes).
 */

interface DirLike {
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirLike>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileLike>;
  removeEntry(name: string): Promise<void>;
  values(): AsyncIterable<{ kind: string; name: string }>;
}
interface FileLike {
  createWritable(): Promise<WritableLike>;
  getFile(): Promise<File>;
}
interface WritableLike {
  write(data: string | Uint8Array): Promise<void>;
  close(): Promise<void>;
}

async function opfsRoot(): Promise<DirLike | null> {
  const nav = navigator as unknown as { storage?: { getDirectory?: () => Promise<DirLike> } };
  if (!nav.storage?.getDirectory) return null;
  try {
    return await nav.storage.getDirectory();
  } catch {
    return null;
  }
}

const memory = new Map<string, string>();
let usingOpfs: boolean | null = null;

async function dir(): Promise<DirLike | null> {
  const root = await opfsRoot();
  if (!root) return null;
  try {
    return await root.getDirectoryHandle("projects", { create: true });
  } catch {
    return null;
  }
}

export interface ProjectStore {
  /** True when backed by OPFS, false when in memory. */
  readonly persistent: boolean;
  save(doc: ProjectDoc): Promise<void>;
  load(id: string): Promise<ProjectDoc | null>;
  list(): Promise<{ id: string; name: string; updatedAt: string }[]>;
  remove(id: string): Promise<void>;
}

export async function openProjectStore(): Promise<ProjectStore> {
  const d = await dir();
  usingOpfs = d !== null;

  const write = async (id: string, json: string) => {
    if (d) {
      const fh = await d.getFileHandle(`${id}.json`, { create: true });
      const w = await fh.createWritable();
      await w.write(json);
      await w.close();
    } else {
      memory.set(id, json);
    }
  };
  const read = async (id: string): Promise<string | null> => {
    if (d) {
      try {
        const fh = await d.getFileHandle(`${id}.json`);
        return await (await fh.getFile()).text();
      } catch {
        return null;
      }
    }
    return memory.get(id) ?? null;
  };

  return {
    get persistent() {
      return usingOpfs === true;
    },

    async save(doc: ProjectDoc) {
      await write(doc.id, JSON.stringify(touchProject(doc), null, 2));
    },

    async load(id: string) {
      const json = await read(id);
      if (!json) return null;
      const parsed = ProjectDocSchema.safeParse(JSON.parse(json));
      return parsed.success ? parsed.data : null;
    },

    async list() {
      if (d) {
        const out: { id: string; name: string; updatedAt: string }[] = [];
        try {
          for await (const entry of d.values()) {
            if (entry.kind !== "file" || !entry.name.endsWith(".json")) continue;
            const fh = await d.getFileHandle(entry.name);
            const parsed = ProjectDocSchema.safeParse(JSON.parse(await (await fh.getFile()).text()));
            if (parsed.success) {
              out.push({ id: parsed.data.id, name: parsed.data.name, updatedAt: parsed.data.updatedAt });
            }
          }
        } catch {
          /* unreadable entries are skipped */
        }
        return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      }
      return [...memory.values()]
        .map((j) => ProjectDocSchema.safeParse(JSON.parse(j)))
        .filter((p): p is Extract<typeof p, { success: true }> => p.success)
        .map((p) => ({ id: p.data.id, name: p.data.name, updatedAt: p.data.updatedAt }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async remove(id: string) {
      if (d) {
        try {
          await d.removeEntry(`${id}.json`);
        } catch {
          /* already gone */
        }
      } else {
        memory.delete(id);
      }
    },
  };
}
