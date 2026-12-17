import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { MetamodelDocSchema, compileMetamodel } from "../../../packages/core/src/index.ts";
import { EditorState } from "./state";

function networkState(): EditorState {
  const raw = JSON.parse(
    readFileSync(new URL("../../../plugins/network-lite/metamodels/network-lite.json", import.meta.url), "utf8")
  );
  const parsed = MetamodelDocSchema.parse(raw);
  const compiled = compileMetamodel(parsed);
  if (!compiled.ok) throw new Error(compiled.diagnostics[0]?.message);
  const state = new EditorState();
  state.metamodels.set("network-lite", {
    key: "network-lite",
    pluginId: "lazhar.network-lite",
    docId: parsed.id,
    label: parsed.name,
    compiled: compiled.value,
  });
  state.newModel("network-lite");
  return state;
}

describe("EditorState required properties", () => {
  test("inserts an incomplete element and completes required fields one at a time", () => {
    const state = networkState();

    expect(state.apply({ type: "addElement", id: "rule", typeId: "FirewallRule", name: "Rule" })).toBe(true);
    expect(state.session?.element("rule")).toBeDefined();
    expect(state.errors().filter((diagnostic) => diagnostic.code === "model.missing-required-property")).toHaveLength(
      2
    );

    expect(state.apply({ type: "setProperty", elementId: "rule", propertyId: "chain", value: "INPUT" })).toBe(true);
    expect(state.errors().filter((diagnostic) => diagnostic.code === "model.missing-required-property")).toHaveLength(
      1
    );

    expect(state.apply({ type: "setProperty", elementId: "rule", propertyId: "action", value: "ACCEPT" })).toBe(true);
    expect(state.errors()).toEqual([]);

    // Lenient editing: invalid values are kept and surface as error
    // diagnostics (canvas highlight + diagnostics panel), not refused.
    expect(state.apply({ type: "setProperty", elementId: "rule", propertyId: "action", value: "INVALID" })).toBe(true);
    expect(state.session?.propertyOf("rule", "action")).toBe("INVALID");
    expect(state.errors().some((d) => d.code === "model.bad-property-value")).toBe(true);
  });

  test("deletes an incomplete interface while other elements are incomplete", () => {
    const state = networkState();
    state.apply({ type: "addElement", id: "rule", typeId: "FirewallRule", name: "Rule" });
    expect(state.apply({ type: "addElement", id: "lan", typeId: "Interface", name: "LAN" })).toBe(true);
    expect(state.errors().some((diagnostic) => diagnostic.code === "model.missing-required-property")).toBe(true);

    expect(state.apply({ type: "removeElement", id: "lan" })).toBe(true);
    expect(state.session?.element("lan")).toBeUndefined();
    expect(state.session?.element("rule")).toBeDefined();
    expect(state.errors().some((diagnostic) => diagnostic.code === "model.missing-required-property")).toBe(true);
  });

  test("creates and removes relationships involving incomplete elements", () => {
    const state = networkState();
    state.apply({ type: "addElement", id: "web", typeId: "Host", name: "Web" });
    state.apply({ type: "addElement", id: "lan", typeId: "Interface", name: "LAN" });

    expect(state.apply({ type: "connect", id: "web-lan", typeId: "connects", source: "web", target: "lan" })).toBe(
      true
    );
    expect(state.session?.relationship("web-lan")).toBeDefined();
    expect(state.apply({ type: "connect", id: "bad", typeId: "contains", source: "web", target: "lan" })).toBe(false);
    expect(state.session?.relationship("bad")).toBeUndefined();

    expect(state.apply({ type: "disconnect", id: "web-lan" })).toBe(true);
    expect(state.session?.relationship("web-lan")).toBeUndefined();
  });

  test("connects an interface to a subnet with missing addresses", () => {
    const state = networkState();
    state.apply({ type: "addElement", id: "lan", typeId: "Interface", name: "LAN" });
    state.apply({ type: "addElement", id: "subnet", typeId: "Subnet", name: "LAN subnet" });

    state.setTool("connect");
    state.startConnect("connects");
    expect(state.clickElementForConnect("lan")).toBe(false);
    expect(state.clickElementForConnect("subnet")).toBe(true);
    expect(state.session?.relationship("rel-1")).toBeDefined();
  });

  test("redoes incomplete-element edits without losing validation", () => {
    const state = networkState();
    state.apply({ type: "addElement", id: "rule", typeId: "FirewallRule", name: "Rule" });
    state.apply({ type: "setProperty", elementId: "rule", propertyId: "chain", value: "INPUT" });
    state.apply({ type: "setProperty", elementId: "rule", propertyId: "action", value: "ACCEPT" });

    state.undo();
    expect(state.errors().some((diagnostic) => diagnostic.code === "model.missing-required-property")).toBe(true);
    state.redo();
    expect(state.session?.propertyOf("rule", "action")).toBe("ACCEPT");
    expect(state.errors()).toEqual([]);
  });

  test("unloads a plugin and closes its active model", () => {
    const state = networkState();
    state.loadedPluginIds.add("lazhar.network-lite");

    state.unloadPlugin("lazhar.network-lite");

    expect(state.loadedPluginIds.has("lazhar.network-lite")).toBe(false);
    expect(state.metamodels.has("network-lite")).toBe(false);
    expect(state.active).toBeNull();
    expect(state.session).toBeNull();
  });
});
