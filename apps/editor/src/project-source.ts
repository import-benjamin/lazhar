export interface ProjectSource {
  id: string;
  kind: "filesystem" | "storage" | "sync";
  label: string;
  detail: string;
  icon: string;
}

interface StorageSourceEntry {
  id: string;
  name: string;
  kind: string;
  baseUrl?: string;
}

export function localFileSource(fileName: string): ProjectSource {
  return {
    id: "filesystem:local",
    kind: "filesystem",
    label: "Local file",
    detail: `Local filesystem · ${fileName}`,
    icon: "folder-open",
  };
}

export function storageProjectSource(entry: StorageSourceEntry, baseUrl = entry.baseUrl): ProjectSource {
  const isS3 = entry.kind === "http";
  return {
    id: `src:${entry.id}`,
    kind: "storage",
    label: isS3 ? `S3 · ${entry.name}` : entry.name,
    detail: isS3 ? `S3 endpoint · ${entry.name}${baseUrl ? ` · ${baseUrl}` : ""}` : `${entry.name} · Browser storage`,
    icon: isS3 ? "cloud" : entry.kind === "local" ? "hard-drive" : "database",
  };
}

export function storageProjectOutput(
  backend: { id: string; name: string },
  entry?: StorageSourceEntry,
  baseUrl = entry?.baseUrl
): ProjectSource {
  if (!entry) return { id: backend.id, kind: "storage", label: backend.name, detail: backend.name, icon: "database" };
  return { ...storageProjectSource(entry, baseUrl), id: backend.id };
}

export function mcpProjectSource(id: string, url: string): ProjectSource {
  return {
    id: `sync:${id}`,
    kind: "sync",
    label: "MCP WebSocket",
    detail: `MCP WebSocket · ${url}`,
    icon: "plug-zap",
  };
}

export function displayProjectSource(source: ProjectSource, bridgeStatus: string): ProjectSource {
  if (source.kind !== "sync") return source;
  return {
    ...source,
    label: bridgeStatus === "live" ? "MCP live" : "MCP WebSocket",
    detail: `${source.detail} · ${bridgeStatus}`,
  };
}

export function isMcpProjectSource(source: ProjectSource | null): boolean {
  return source?.kind === "sync";
}
