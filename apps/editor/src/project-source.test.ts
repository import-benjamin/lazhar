import { describe, expect, test } from "bun:test";
import {
  displayProjectSource,
  isMcpProjectSource,
  localFileSource,
  mcpProjectSource,
  storageProjectOutput,
  storageProjectSource,
} from "./project-source";

describe("project source identity", () => {
  test("identifies a local filesystem import by filename", () => {
    const source = localFileSource("team.lazhar.json");
    expect(source).toMatchObject({ kind: "filesystem", label: "Local file", icon: "folder-open" });
    expect(source.detail).toContain("Local filesystem");
    expect(source.detail).toContain("team.lazhar.json");
    expect(isMcpProjectSource(source)).toBe(false);
  });

  test("identifies an S3 project by endpoint name and URL", () => {
    const source = storageProjectSource(
      { id: "http:https://s3.example.com/lazhar", name: "Team bucket", kind: "http" },
      "https://s3.example.com/lazhar"
    );
    expect(source).toMatchObject({ kind: "storage", label: "S3 · Team bucket", icon: "cloud" });
    expect(source.detail).toContain("Team bucket");
    expect(source.detail).toContain("https://s3.example.com/lazhar");
    expect(isMcpProjectSource(source)).toBe(false);
  });

  test("uses the real backend id for an independent S3 output", () => {
    const output = storageProjectOutput(
      { id: "http:https://s3.example.com/lazhar", name: "Team bucket" },
      { id: "http-s3", name: "Team bucket", kind: "http", baseUrl: "https://s3.example.com/lazhar" }
    );
    expect(output).toMatchObject({
      id: "http:https://s3.example.com/lazhar",
      kind: "storage",
      label: "S3 · Team bucket",
      icon: "cloud",
    });
  });

  test("identifies only MCP websocket projects as live-sync sources", () => {
    const source = mcpProjectSource("mcp-bridge", "ws://127.0.0.1:9977");
    expect(source).toMatchObject({ kind: "sync", label: "MCP WebSocket", icon: "plug-zap" });
    expect(source.detail).toContain("ws://127.0.0.1:9977");
    expect(isMcpProjectSource(source)).toBe(true);
    expect(isMcpProjectSource(null)).toBe(false);
    expect(displayProjectSource(source, "live").label).toBe("MCP live");
    expect(displayProjectSource(source, "unreachable").label).toBe("MCP WebSocket");
    expect(displayProjectSource(source, "unreachable").detail).toContain("unreachable");
  });

  test("keeps browser storage distinct from filesystem and S3 sources", () => {
    const source = storageProjectSource({ id: "opfs", name: "Browser OPFS", kind: "opfs" });
    expect(source).toMatchObject({ kind: "storage", label: "Browser OPFS", icon: "database" });
    expect(source.detail).toContain("Browser storage");
    expect(displayProjectSource(source, "live")).toBe(source);
  });
});
