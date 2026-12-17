import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MetamodelDocSchema, lintMetamodel, compileMetamodel } from "./index";

const pluginsRoot = join(import.meta.dir, "../../../plugins");

function pluginDirs(): string[] {
  return readdirSync(pluginsRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
}

describe("bundled metamodel plugins", () => {
  for (const dir of pluginDirs()) {
    test(`${dir}: manifest parses and its metamodel lints + compiles`, () => {
      const manifest = JSON.parse(readFileSync(join(pluginsRoot, dir, "manifest.json"), "utf8"));
      expect(manifest.apiVersion).toBe(1);
      // Plugins may contribute layouts/steps without metamodels
      const metamodels = manifest.contributes.metamodels ?? [];
      if (metamodels.length === 0) return;

      for (const mm of metamodels) {
        const raw = JSON.parse(readFileSync(join(pluginsRoot, dir, mm.file), "utf8"));
        const parsed = MetamodelDocSchema.safeParse(raw);
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        // Element purposes are displayed in the editor's Insert hover popup.
        for (const element of parsed.data.elementTypes) {
          expect(element.description.trim()).not.toBe("");
        }
        const lint = [...lintMetamodel(parsed.data)].filter((d) => d.severity === "error");
        expect(lint).toEqual([]);
        const compiled = compileMetamodel(parsed.data);
        expect(compiled.ok).toBe(true);
        // every concrete element type must be reachable in at least one triple,
        // so the palette is never dead weight
        if (compiled.ok) {
          const concrete = compiled.value.elementTypes.filter((t) => !t.abstract);
          for (const t of concrete) {
            const participates =
              t.outgoing.size > 0 || t.incoming.size > 0;
            expect(participates).toBe(true);
          }
        }
      }
    });
  }
});
