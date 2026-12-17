import { z } from "zod";

/**
 * Project format v1: a Lazhar project is a plain JSON document holding one or
 * more models (each against a metamodel id) plus their view state. It is the
 * unit of load/save/export — an enterprise architecture workspace, not just a
 * single diagram.
 */

export const ElementSchema = z.object({
  id: z.string().min(1),
  typeId: z.string().min(1),
  name: z.string(),
  properties: z.record(z.string(), z.unknown()),
});

export const RelationshipSchema = z.object({
  id: z.string().min(1),
  typeId: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  properties: z.record(z.string(), z.unknown()),
});

/** Permissive passthrough of @repo/core's ModelDoc (validated upstream too). */
export const ModelDocSchema = z.object({
  metamodelId: z.string().min(1),
  elements: z.array(ElementSchema),
  relationships: z.array(RelationshipSchema),
});

export const ModelEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** Metamodel doc id the model conforms to. */
  metamodelId: z.string().min(1),
  /** Display fallback when that metamodel plugin is not installed. */
  metamodelLabel: z.string(),
  model: ModelDocSchema,
  view: z.object({
    positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })),
    viewport: z.object({ x: z.number(), y: z.number(), scale: z.number() }),
  }),
});

export const ProjectDocSchema = z.object({
  formatVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  activeModelId: z.string().nullable(),
  models: z.array(ModelEntrySchema),
});

export type ProjectModelDoc = z.infer<typeof ModelDocSchema>;
export type ProjectModelEntry = z.infer<typeof ModelEntrySchema>;
export type ProjectDoc = z.infer<typeof ProjectDocSchema>;

let idCounter = 0;
/** Project ids: "p-<base36 time>-<counter>" — unique enough, human-sortable. */
export function newProjectId(): string {
  idCounter += 1;
  return `p-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createProjectDoc(name = "Untitled project"): ProjectDoc {
  const now = new Date().toISOString();
  return {
    formatVersion: 1,
    id: newProjectId(),
    name,
    createdAt: now,
    updatedAt: now,
    activeModelId: null,
    models: [],
  };
}

/** First free "model-<n>" id within a project. */
export function newModelEntry(
  project: ProjectDoc,
  metamodelId: string,
  metamodelLabel: string,
  name?: string
): ProjectModelEntry {
  let i = 1;
  while (project.models.some((m) => m.id === `model-${i}`)) i++;
  const entry: ProjectModelEntry = {
    id: `model-${i}`,
    name: name ?? `Model ${i}`,
    metamodelId,
    metamodelLabel,
    model: { metamodelId, elements: [], relationships: [] },
    view: { positions: {}, viewport: { x: 0, y: 0, scale: 1 } },
  };
  project.models.push(entry);
  return entry;
}

/** Bump updatedAt; call before every persist. */
export function touchProject(project: ProjectDoc): ProjectDoc {
  project.updatedAt = new Date().toISOString();
  return project;
}
