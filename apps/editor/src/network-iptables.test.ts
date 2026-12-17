import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  MetamodelDocSchema,
  ModelSession,
  compileMetamodel,
  toSnapshot,
  type ModelDoc,
  type ModelOp,
} from "../../../packages/core/src/index.ts";
import { exporters, importers, steps } from "../../../plugins/network-iptables/network-iptables.js";
import { ManifestSchema, analyzeManifest } from "../../../packages/plugin-api/src/index.ts";
import { verifyExports } from "../../../packages/runtime/src/verify.ts";
import { shapeOf } from "../../../packages/runtime/src/types.ts";

const raw = JSON.parse(
  readFileSync(new URL("../../../plugins/network-lite/metamodels/network-lite.json", import.meta.url), "utf8")
);
const parsed = MetamodelDocSchema.safeParse(raw);
if (!parsed.success) throw new Error("network-lite metamodel does not parse");
const compiled = compileMetamodel(parsed.data);
if (!compiled.ok) throw new Error(compiled.diagnostics[0]?.message);
const metamodel = toSnapshot(compiled.value);

function networkModel(): ModelDoc {
  const session = new ModelSession({ metamodel: compiled.value });
  const apply = (op: ModelOp) => {
    const result = session.apply(op, "diagnose");
    if (!result.ok) throw new Error(result.diagnostics[0]?.message);
  };
  const element = (id: string, typeId: string, name: string, properties: Record<string, unknown> = {}) => {
    apply({ type: "addElement", id, typeId, name });
    for (const [propertyId, value] of Object.entries(properties)) {
      apply({ type: "setProperty", elementId: id, propertyId, value });
    }
  };
  const connect = (id: string, typeId: string, source: string, target: string) => {
    apply({ type: "connect", id, typeId, source, target });
  };

  element("net", "Network", "Corporate");
  element("lan", "Interface", "LAN", { address: "192.168.1.1/24" });
  element("lan-subnet", "Subnet", "LAN subnet", { cidr: "192.168.1.0/24" });
  element("web", "Host", "Web server", { address: "192.168.1.10" });
  element("input-chain", "FirewallChain", "INPUT", { table: "filter", policy: "ACCEPT" });
  element("https-rule", "FirewallRule", "Allow HTTPS", {
    table: "filter",
    chain: "INPUT",
    action: "ACCEPT",
    protocol: "tcp",
    destinationPort: "443",
    comment: "Allow HTTPS",
  });

  connect("contains-lan", "contains", "net", "lan");
  connect("contains-subnet", "contains", "net", "lan-subnet");
  connect("contains-web", "contains", "net", "web");
  connect("contains-chain", "contains", "net", "input-chain");
  connect("contains-rule", "contains", "net", "https-rule");
  connect("includes-rule", "includes", "input-chain", "https-rule");
  connect("destination-subnet", "matchesDestination", "https-rule", "lan-subnet");
  connect("web-lan", "connects", "web", "lan");
  connect("lan-subnet-route", "routesTo", "lan", "lan-subnet");

  const diagnostics = session.validate();
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    throw new Error(diagnostics.map((diagnostic) => diagnostic.message).join(" "));
  }
  return session.toDocument();
}

function routerAndFlowModel(): ModelDoc {
  return {
    metamodelId: metamodel.id,
    elements: [
      { id: "r1", typeId: "Router", name: "R1", properties: { asn: 65000 } },
      {
        id: "eth0",
        typeId: "Interface",
        name: "GigabitEthernet0/0",
        properties: { address: "192.168.1.1/24", mtu: 1500 },
      },
      { id: "lan", typeId: "Subnet", name: "LAN", properties: { cidr: "192.168.1.0/24" } },
      {
        id: "https-flow",
        typeId: "Flow",
        name: "HTTPS flow",
        properties: { action: "ALLOW", protocol: "tcp", destinationPort: "443" },
      },
    ],
    relationships: [
      { id: "has-eth0", typeId: "hasInterface", source: "r1", target: "eth0", properties: {} },
      { id: "route-lan", typeId: "routesTo", source: "eth0", target: "lan", properties: {} },
      { id: "flow-source", typeId: "matchesSource", source: "https-flow", target: "lan", properties: {} },
      { id: "flow-destination", typeId: "matchesDestination", source: "https-flow", target: "lan", properties: {} },
    ],
  };
}

describe("network-lite iptables plugin", () => {
  test("extracts deterministic rules from properties and relationships", async () => {
    const model = networkModel();
    const result = await steps["extract-iptables"].run({ model, metamodel });

    expect(result.diagnostics).toEqual([]);
    expect(result.rules).toHaveLength(1);
    expect(result.rules[0]).toMatchObject({
      id: "https-rule",
      table: "filter",
      chain: "INPUT",
      action: "ACCEPT",
      protocol: "tcp",
      destination: "192.168.1.0/24",
      destinationPort: "443",
    });
    expect(result.rules[0].command).toBe(
      "iptables -t filter -A INPUT -d 192.168.1.0/24 -p tcp -m tcp --dport 443 -m comment --comment 'Allow HTTPS' -j ACCEPT"
    );
    expect(result.script).toBe(result.rules[0].command + "\n");

    const second = await steps["extract-iptables"].run({ model, metamodel });
    expect(second.script).toBe(result.script);
  });

  test("exports the extracted rules as a text file", async () => {
    const model = networkModel();
    const result = await exporters.iptables.export({ model, views: [], metamodel });

    expect(result.diagnostics).toEqual([]);
    expect(result.files).toHaveLength(1);
    expect(result.files[0]).toMatchObject({ name: "iptables.rules", mediaType: "text/plain" });
    expect(result.files[0].data).toContain("iptables -t filter -A INPUT");
    expect(result.files[0].data).toContain("--dport 443");
  });

  test("imports a network-lite ModelDoc JSON file", async () => {
    const model = networkModel();
    const result = await importers["network-lite-json"].import({
      file: { name: "network.json", mediaType: "application/json", data: JSON.stringify(model) },
      metamodel,
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.model).toEqual(model);
  });

  test("reports malformed JSON without throwing", async () => {
    const result = await importers["network-lite-json"].import({
      file: { name: "broken.json", mediaType: "application/json", data: "not json" },
      metamodel,
    });

    expect(result.model.elements).toEqual([]);
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "network-iptables.invalid-json")).toBe(true);
  });

  test("exports flow-matrix entries as iptables rules", async () => {
    const result = await steps["extract-iptables"].run({ model: routerAndFlowModel(), metamodel });

    expect(result.diagnostics).toEqual([]);
    expect(result.rules).toHaveLength(1);
    expect(result.rules[0]).toMatchObject({ id: "https-flow", chain: "INPUT", action: "ACCEPT" });
    expect(result.rules[0].command).toContain("-p tcp -m tcp --dport 443 -j ACCEPT");
  });

  test("exports router interfaces and OSPF routes", async () => {
    const model = routerAndFlowModel();
    const result = await steps["extract-router-config"].run({ model, metamodel });

    expect(result.diagnostics).toEqual([]);
    expect(result.configuration).toContain("hostname R1");
    expect(result.configuration).toContain("interface GigabitEthernet0/0");
    expect(result.configuration).toContain("ip address 192.168.1.1 255.255.255.0");
    expect(result.configuration).toContain("mtu 1500");
    expect(result.configuration).toContain("router ospf 65000");
    expect(result.configuration).toContain("network 192.168.1.0 0.0.0.255 area 0");

    const exported = await exporters["router-config"].export({ model, views: [], metamodel });
    expect(exported.files[0]).toMatchObject({ name: "router.conf", mediaType: "text/plain" });
    expect(exported.files[0].data).toBe(result.configuration);
  });

  test("has a valid manifest and exported handlers", () => {
    const manifest = ManifestSchema.parse(
      JSON.parse(readFileSync(new URL("../../../plugins/network-iptables/manifest.json", import.meta.url), "utf8"))
    );
    const analysis = analyzeManifest(manifest);
    const diagnostics = [...analysis.diagnostics, ...verifyExports(manifest, shapeOf({ importers, exporters, steps }))];

    expect(analysis.requiredTier).toBe("sandboxed");
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });
});
