import { createSignal } from "solid-js";
import { render } from "@solidjs/web";
import {
  CanvasToolbar,
  EditorAppbar,
  EditorSidebar,
  type ShellContext,
  type ShellProjectSnapshot,
  type ShellSnapshot,
} from "../shell";
import type { EditorTool } from "../state";

export type ToolbarCtx = ShellContext;
export type ToolbarSnapshot = ShellSnapshot;
export type ProjectSnapshot = ShellProjectSnapshot;

const INITIAL_SNAPSHOT: ShellSnapshot = {
  project: null,
  modelName: "Untitled model",
  metamodels: [],
  activeKey: null,
  activeMetamodelId: null,
  undoDepth: 0,
  redoDepth: 0,
  hasSession: false,
  hasSpec: false,
  railTab: "layers",
  unreadNotifications: 0,
  outputTargets: [],
  viewPlugins: [{ id: "canvas", name: "Canvas", icon: "layout-dashboard" }],
  activeViewId: "canvas",
  knownProjects: [],
  sources: [],
  outputs: [],
  activeSource: null,
  projectSource: null,
  projectOutput: null,
  bridgeStatus: "off",
};

const [snapshot, setSnapshot] = createSignal<ShellSnapshot>(INITIAL_SNAPSHOT);
const [toolId, setToolId] = createSignal<EditorTool>("move");

export function syncToolbar(s: ToolbarSnapshot, tool: EditorTool): void {
  setSnapshot(s);
  setToolId(tool);
}

/** Mount the navigation sidebar, breadcrumb appbar, and canvas toolbar. */
export function mountEditorChrome(
  els: { sidebar: HTMLElement; appbar: HTMLElement; canvasToolbar: HTMLElement },
  ctx: ToolbarCtx
): void {
  render(() => <EditorSidebar ctx={ctx} snapshot={snapshot()} />, els.sidebar);
  render(() => <EditorAppbar ctx={ctx} snapshot={snapshot()} />, els.appbar);
  render(() => <CanvasToolbar ctx={ctx} snapshot={snapshot()} tool={toolId()} />, els.canvasToolbar);
}
