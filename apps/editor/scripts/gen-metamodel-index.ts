/**
 * Generates `public/plugins/metamodels.json`: the lazy metamodel index the app
 * fetches at boot. Contains only id/name/version/url — the metamodel JSON
 * itself is fetched when the user selects it. Run via predev/prebuild.
 */
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const pluginsDir = path.resolve(import.meta.dir, "../../../plugins");
const outFile = path.resolve(import.meta.dir, "../public/plugins/metamodels.json");

interface MetamodelRef { key: string; pluginId: string; name: string; version: string; url: string }

const refs: MetamodelRef[] = [];
for (const dir of (await readdir(pluginsDir)).sort()) {
  try {
    const manifest = JSON.parse(await readFile(path.join(pluginsDir, dir, "manifest.json"), "utf8")) as {
      id?: string; contributes?: { metamodels?: { id: string; file: string }[] };
    };
    for (const mm of manifest.contributes?.metamodels ?? []) {
      const file = mm.file.replace(/^\.\//, "");
      const doc = JSON.parse(await readFile(path.join(pluginsDir, dir, file), "utf8")) as { id?: string; name?: string; version?: string };
      refs.push({
        key: mm.id,
        pluginId: manifest.id ?? dir,
        name: doc.name ?? mm.id,
        version: doc.version ?? "0",
        url: `/plugins/${dir}/${file}`,
      });
    }
  } catch { /* skip non-plugin dirs */ }
}

await mkdir(path.dirname(outFile), { recursive: true });
await writeFile(outFile, JSON.stringify(refs, null, 2) + "\n", "utf8");
console.log(`metamodels.json: ${refs.length} entries -> ${path.relative(process.cwd(), outFile)}`);
