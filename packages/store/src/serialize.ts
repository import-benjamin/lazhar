import { ProjectDocSchema, type ProjectDoc } from "./project";

/** Serialize for export: a .lazhar.json Blob the user can save/share. */
export function exportProject(doc: ProjectDoc): Blob {
  return new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
}

export function exportFilename(doc: ProjectDoc): string {
  return `${doc.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "project"}.lazhar.json`;
}

export type ImportResult = { ok: true; doc: ProjectDoc } | { ok: false; errors: string[] };

/** Parse + validate an imported project file, reporting readable errors. */
export async function importProject(file: File): Promise<ImportResult> {
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch (e) {
    return { ok: false, errors: [`${file.name}: not valid JSON — ${e instanceof Error ? e.message : e}`] };
  }
  const parsed = ProjectDocSchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues
        .slice(0, 5)
        .map((i) => `${file.name}: ${i.path.join(".") || "(root)"} — ${i.message}`),
    };
  }
  return { ok: true, doc: parsed.data };
}
