export const qualify = (pluginId: string, kind: string, localId: string) =>
  `${pluginId}/${kind}/${localId}`;

export function parseQualified(q: string): { pluginId: string; kind: string; localId: string } | undefined {
  const [pluginId, kind, localId, ...rest] = q.split("/");
  return pluginId && kind && localId && rest.length === 0 ? { pluginId, kind, localId } : undefined;
}

