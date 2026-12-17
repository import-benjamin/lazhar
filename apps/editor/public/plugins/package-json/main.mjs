/**
 * package.json dependency explorer — workflow step module.
 * Fetches package.json files from CDNs (unpkg/jsdelivr) in the browser
 * and builds a dependency graph. Used by MCP/automation to populate
 * models from npm dependency data.
 */

const CDN_BASES = {
  unpkg: (name, version) => `https://unpkg.com/${name}${version ? `@${version}` : ""}/package.json`,
  jsdelivr: (name, version) => `https://cdn.jsdelivr.net/npm/${name}${version ? `@${version}` : ""}/package.json`,
};

async function fetchPackage(name, version, cdn) {
  const base = CDN_BASES[cdn] ?? CDN_BASES.unpkg;
  const url = base(name, version);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ${url}: HTTP ${res.status}`);
  return res.json();
}

async function resolveGraph(name, version, cdn, maxDepth, depth = 0, seen = new Set()) {
  const key = `${name}@${version ?? "latest"}`;
  if (seen.has(key) || depth > maxDepth) {
    return { name, version: version ?? "latest", dependencies: [], deduped: seen.has(key) };
  }
  seen.add(key);
  const pkg = await fetchPackage(name, version, cdn);
  const deps = pkg.dependencies ?? {};
  const children = [];
  for (const [depName, depRange] of Object.entries(deps)) {
    // strip semver range to get a concrete version — use the range as-is for the fetch
    const child = await resolveGraph(depName, depRange, cdn, maxDepth, depth + 1, seen).catch(() => ({
      name: depName, version: depRange, dependencies: [], error: true,
    }));
    children.push(child);
  }
  return { name: pkg.name ?? name, version: pkg.version ?? version ?? "latest", dependencies: children };
}

export const steps = {
  "fetch-package": {
    async run(inputs) {
      const name = String(inputs.name);
      const version = inputs.version ? String(inputs.version) : undefined;
      const cdn = inputs.cdn ? String(inputs.cdn) : "unpkg";
      const pkg = await fetchPackage(name, version, cdn);
      return { pkg };
    },
  },
  "resolve-deps": {
    async run(inputs) {
      const rootPkg = inputs.rootPkg;
      if (!rootPkg || typeof rootPkg !== "object") throw new Error("rootPkg must be a package.json object");
      const maxDepth = typeof inputs.maxDepth === "number" ? inputs.maxDepth : 2;
      const name = rootPkg.name ?? "unknown";
      const version = rootPkg.version ?? "0.0.0";
      const graph = await resolveGraph(name, version, "unpkg", maxDepth);
      return { graph };
    },
  },
  "package-to-json": {
    run(inputs) {
      return { raw: JSON.stringify(inputs.pkg, null, 2) };
    },
  },
};

export const importers = {
  "package-json": {
    async import(input) {
      const file = input.file;
      const text = typeof file.data === "string" ? file.data : new TextDecoder().decode(file.data);
      const pkg = JSON.parse(text);
      // produce a minimal model doc representing the package + its deps
      const elements = [{ id: "pkg-root", typeId: "package", name: pkg.name ?? "unknown", properties: { version: pkg.version ?? "0.0.0" } }];
      const rels = [];
      const deps = pkg.dependencies ?? {};
      let i = 0;
      for (const [depName, depRange] of Object.entries(deps)) {
        const id = `dep-${i++}`;
        elements.push({ id, typeId: "dependency", name: depName, properties: { range: depRange } });
        rels.push({ id: `rel-${id}`, typeId: "depends-on", source: "pkg-root", target: id });
      }
      return {
        model: { metamodelId: "lazhar.package-json/package-json", elements, relationships: rels },
        diagnostics: [],
      };
    },
  },
};
