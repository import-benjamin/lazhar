import { For, Show, createSignal } from "solid-js";
import {
  AppbarDropdown,
  Button,
  Icon,
  NotificationBell,
  SidebarRail,
  Toolbar,
  ToolbarDivider,
  ToolButton,
  type DropdownItem,
  type SidebarRailItem,
} from "@repo/ui";
import type { EditorTool } from "./state";
import type { ProjectSource } from "./project-source";
import type { RailTab } from "./panels/rail";
import { paneCollapsed } from "./splits";

export interface ShellProjectSnapshot {
  id: string;
  name: string;
  models: { id: string; name: string; metamodelLabel: string }[];
  activeEntryId: string | null;
}

export interface ShellSnapshot {
  project: ShellProjectSnapshot | null;
  modelName: string;
  metamodels: { key: string; label: string; pluginId: string; typeCount: number; relationCount: number }[];
  activeKey: string | null;
  activeMetamodelId: string | null;
  undoDepth: number;
  redoDepth: number;
  hasSession: boolean;
  hasSpec: boolean;
  railTab: RailTab;
  unreadNotifications: number;
  /** Registered output/storage plugins (S3, OPFS, local, …) for the export menu. */
  outputTargets: { id: string; name: string; description?: string }[];
  /** Available view plugins for the current model (canvas, json-editor, …). */
  viewPlugins: { id: string; name: string; icon: string }[];
  /** Currently active view id. */
  activeViewId: string;
  /** Known projects from the active store (for the project breadcrumb dropdown). */
  knownProjects: { id: string; name: string; updatedAt: string }[];
  /** Selectable sources in the first breadcrumb segment (storage backends + MCP bridge). */
  sources: { id: string; name: string; kind: "storage" | "sync"; icon: string; selected: boolean; meta?: string }[];
  outputs: { id: string; name: string; kind: "storage" | "sync"; icon: string; selected: boolean; meta?: string }[];
  activeSource: ProjectSource | null;
  projectSource: ProjectSource | null;
  projectOutput: ProjectSource | null;
  /** Live-bridge status ("off" | "connecting" | "live" | "unreachable") — chip shows only when a ws is open. */
  bridgeStatus: string;
}

export interface ShellContext {
  exportProject(): void;
  switchToModel(id: string): void;
  deleteModel?(id: string): void;
  newModelFromMetamodel(key: string): void;
  /** Switch project by id (from the project dropdown). */
  switchProject?(id: string): void;
  /** Create a new project (from the project dropdown CTA). */
  newProject?(): void;
  /** Set the active view plugin (canvas, json-editor, …). */
  setView(viewId: string): void;
  openMetamodelPicker(): void;
  loadMetamodel(): void;
  renameProject(name: string): void;
  renameModel(name: string): void;
  undo(): void;
  redo(): void;
  newModel(): void;
  runHandoff(): void;
  downloadSpec(): void;
  downloadNetworkExport(kind: "iptables" | "router-config"): void;
  downloadCanvas(): void;
  openWorkflows(): void;
  toggleSettings(): void;
  toggleNotifications(): void;
  /** Save the current project to an output/storage target (S3, OPFS, local…). */
  saveToTarget(targetId: string): void;
  /** Select a source from the first breadcrumb segment (storage backend id or "sync:<id>"). */
  selectSource(id: string): void;
  selectOutput(id: string): void;
  /** Open a .lazhar.json project file from disk. */
  openFile(): void;
  /** Create and use a new HTTP/S3 endpoint (URL + optional auth). */
  addEndpoint(): void;
  /** Delete a project (and its models) from the active non-live source. */
  deleteProject(id: string): void;
  setTool(tool: EditorTool): void;
  setRailTab(tab: RailTab): void;
  toggleInspector(): void;
}

interface ShellProps {
  ctx: ShellContext;
  snapshot: ShellSnapshot;
}

function canCreateModel(snapshot: ShellSnapshot): boolean {
  return Boolean(snapshot.activeKey || snapshot.project);
}

const NAV_ITEMS = [
  { id: "layers", label: "Layers", icon: "shapes" },
  { id: "insert", label: "Insert", icon: "plus", badge: "" },
  { id: "inspector", label: "Inspector", icon: "panel-right" },
  { id: "workflows", label: "Workflows", icon: "workflow" },
  { id: "settings", label: "Settings", icon: "settings" },
] as const satisfies readonly SidebarRailItem[];

function navigate(ctx: ShellContext, id: string): void {
  switch (id) {
    case "layers":
    case "insert":
      ctx.setRailTab(id);
      break;
    case "inspector":
      ctx.toggleInspector();
      break;
    case "workflows":
      ctx.openWorkflows();
      break;
    case "settings":
      ctx.toggleSettings();
      break;
  }
}

function BrandMark(props: { compact?: boolean }) {
  return (
    <div class="sidebar-brand" aria-label="Lazhar">
      <svg width="24" height="24" viewBox="0 0 64 64" aria-hidden="true" class="shrink-0">
        <circle cx="32" cy="32" r="23" fill="none" stroke="var(--color-zinc-600)" stroke-width="2.5" />
        <path
          d="M32 18.5 44 38.5 20 38.5Z"
          fill="none"
          stroke="var(--color-zinc-400)"
          stroke-width="2.2"
          stroke-linejoin="round"
          opacity="0.9"
        />
        <circle cx="32" cy="18.5" r="4.6" fill="var(--color-zinc-100)" />
        <circle cx="44" cy="38.5" r="4.6" fill="var(--color-zinc-100)" />
        <circle cx="20" cy="38.5" r="4.6" fill="var(--color-zinc-100)" />
        <circle cx="47.5" cy="24" r="3.6" fill="var(--color-black)" stroke="var(--color-zinc-100)" stroke-width="2" />
      </svg>
      <Show when={!props.compact}>
        <span class="sidebar-brand__copy">
          <span class="sidebar-brand__name">Lazhar</span>
          <span class="sidebar-brand__tag">modeling</span>
        </span>
      </Show>
    </div>
  );
}

export function EditorSidebar(props: ShellProps) {
  return (
    <SidebarRail
      class="editor-sidebar"
      header={<BrandMark />}
      collapsedHeader={<BrandMark compact />}
      items={NAV_ITEMS}
      activeId={paneCollapsed("--rail-w") ? null : props.snapshot.railTab}
      activeIds={paneCollapsed("--inspector-w") ? [] : ["inspector"]}
      defaultCollapsed={false}
      collapsible
      label="Editor navigation"
      onSelect={(id) => navigate(props.ctx, id)}
    />
  );
}

interface BreadcrumbItem {
  id: string;
  label: string;
  meta?: string;
  selected?: boolean;
  icon?: string;
}

interface BreadcrumbDropdownProps {
  label: string;
  icon?: string;
  /** Leading context inside the segment button (e.g. the active source). */
  prefix?: ProjectSource;
  output?: ProjectSource;
  items: BreadcrumbItem[];
  /** Optional labeled sections (rendered instead of the flat `items` list when provided). */
  sections?: { label: string; items: BreadcrumbItem[] }[];
  /** Called when an item is clicked. */
  onSelect?: (id: string) => void;
  /** Per-item trailing action (e.g. delete a project). */
  itemAction?: { icon: string; title: string; danger?: boolean; onAction: (id: string) => void };
  /** CTAs shown in the dropdown footer (separated action list below the items). */
  actions?: { label: string; icon: string; danger?: boolean; disabled?: boolean; onClick: () => void }[];
  /** Rename support: when true, a "Rename" CTA is prepended to the dropdown footer. */
  renamable?: boolean;
  onRename?: (name: string) => void;
  /** Section label above the list (e.g. "Projects"); becomes "N results" while searching. */
  menuLabel?: string;
  /** Placeholder / aria-label of the menu search box. */
  searchPlaceholder?: string;
  disabled?: boolean;
}

/** Breadcrumb segment that morphs into a dropdown on click (project / model / view). */
function BreadcrumbDropdown(props: BreadcrumbDropdownProps) {
  const [open, setOpen] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  const [query, setQuery] = createSignal("");
  let root: HTMLDivElement | undefined;
  let input: HTMLInputElement | undefined;
  let searchInput: HTMLInputElement | undefined;

  const onDocPointerDown = (e: PointerEvent) => {
    if (root && e.target instanceof Node && !root.contains(e.target)) closeMenu();
  };
  const closeMenu = () => {
    setOpen(false);
    document.removeEventListener("pointerdown", onDocPointerDown);
  };
  const toggle = () => {
    if (props.disabled) return;
    const next = !open();
    if (next) {
      setQuery("");
      document.addEventListener("pointerdown", onDocPointerDown);
      queueMicrotask(() => searchInput?.focus());
    } else {
      document.removeEventListener("pointerdown", onDocPointerDown);
    }
    setOpen(next);
  };
  /** Items after applying the search query (matches label or meta). */
  const matches = (i: BreadcrumbItem) => {
    const q = query().trim().toLowerCase();
    if (!q) return true;
    return i.label.toLowerCase().includes(q) || (i.meta ?? "").toLowerCase().includes(q);
  };
  const filtered = () => (props.sections ? props.sections.flatMap((s) => s.items) : props.items).filter(matches);
  const sections = () =>
    (props.sections ?? [{ label: props.menuLabel ?? "", items: props.items }]).map((s) => ({
      ...s,
      items: s.items.filter(matches),
    }));
  const onSearchKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
    } else if (e.key === "Enter") {
      const first = filtered()[0];
      if (first) {
        e.preventDefault();
        closeMenu();
        props.onSelect?.(first.id);
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      (root?.querySelector(".breadcrumb-menu__item-main") as HTMLElement | null)?.focus();
    }
  };
  const onItemKeyDown = (e: KeyboardEvent) => {
    const items = Array.from(root?.querySelectorAll(".breadcrumb-menu__item-main") ?? []) as HTMLElement[];
    const idx = items.indexOf(e.currentTarget as HTMLElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[idx + 1]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (idx <= 0) searchInput?.focus();
      else items[idx - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
    }
  };
  const startRename = () => {
    setOpen(false);
    setDraft(props.label);
    setEditing(true);
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  };
  const commitRename = () => {
    if (!editing()) return;
    props.onRename?.(draft());
    setEditing(false);
  };
  /** Footer CTAs: rename (when renamable) first, then the caller's actions. */
  const footerActions = () => [
    ...(props.renamable ? [{ label: "Rename", icon: "pencil", onClick: startRename }] : []),
    ...(props.actions ?? []),
  ];

  return (
    <div
      class="editor-breadcrumb__model-group"
      ref={(el) => {
        root = el;
      }}
    >
      <Show
        when={!editing()}
        fallback={
          <input
            ref={(el) => {
              input = el;
            }}
            class="editor-breadcrumb__model-input"
            value={draft()}
            aria-label={`Rename ${props.label}`}
            onInput={(e) => setDraft(e.currentTarget.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitRename();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setEditing(false);
              }
            }}
          />
        }
      >
        <button
          type="button"
          class={`editor-breadcrumb__model ${props.output ? "editor-breadcrumb__model--io" : ""} ${open() ? "breadcrumb-model--open" : ""}`}
          aria-haspopup="menu"
          aria-expanded={open() ? "true" : "false"}
          aria-label={`${props.label}${props.prefix ? ` — input ${props.prefix.detail}` : ""}${props.output ? ` — output ${props.output.detail}` : ""}`}
          disabled={props.disabled}
          onClick={toggle}
        >
          <Show when={props.icon}>
            <Icon name={props.icon!} size={13} class="breadcrumb-seg-icon" />
          </Show>
          <Show when={props.prefix}>
            <span class="breadcrumb-seg-prefix" data-kind={props.prefix!.kind} title={`Input: ${props.prefix!.detail}`}>
              <Icon name={props.prefix!.icon} size={11} />
              <span class="breadcrumb-seg-prefix-label">{props.prefix!.label}</span>
            </span>
          </Show>
          <Show when={props.output}>
            <Show when={props.prefix}>
              <span class="breadcrumb-seg-io-arrow">→</span>
            </Show>
            <span
              class="breadcrumb-seg-prefix breadcrumb-seg-prefix--output"
              data-kind={props.output!.kind}
              title={`Output: ${props.output!.detail}`}
            >
              <Icon name={props.output!.icon} size={11} />
              <span class="breadcrumb-seg-prefix-label">{props.output!.label}</span>
            </span>
          </Show>
          <Show when={props.prefix || props.output}>
            <span class="breadcrumb-seg-divider">·</span>
          </Show>
          <span class="breadcrumb-seg-label">{props.label}</span>
          <Icon name="chevron-down" size={12} class={`breadcrumb-chevron ${open() ? "open" : ""}`} />
        </button>
        <Show when={open()}>
          <div class="breadcrumb-menu" role="menu">
            <div class="breadcrumb-menu__search">
              <Icon name="search" size={13} class="breadcrumb-menu__search-icon" />
              <input
                ref={(el) => {
                  searchInput = el;
                }}
                type="text"
                class="breadcrumb-menu__search-input"
                placeholder={props.searchPlaceholder ?? "Search…"}
                aria-label={props.searchPlaceholder ?? "Search"}
                value={query()}
                onInput={(e) => setQuery(e.currentTarget.value)}
                onKeyDown={onSearchKeyDown}
              />
              <Show when={query().length > 0}>
                <button
                  type="button"
                  class="breadcrumb-menu__search-clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    searchInput?.focus();
                  }}
                >
                  <Icon name="x" size={12} />
                </button>
              </Show>
            </div>
            <Show when={query().trim().length > 0 || (props.menuLabel && !props.sections)}>
              <div class="breadcrumb-menu__label">
                {query().trim().length > 0
                  ? `${filtered().length} result${filtered().length === 1 ? "" : "s"}`
                  : props.menuLabel}
              </div>
            </Show>
            <div class="breadcrumb-menu__list">
              <For each={sections()}>
                {(sec) => (
                  <Show when={sec.items.length > 0}>
                    <Show when={sec.label && props.sections}>
                      <div class="breadcrumb-menu__label">{sec.label}</div>
                    </Show>
                    <For each={sec.items}>
                      {(item) => (
                        <div class={`breadcrumb-menu__item ${item.selected ? "selected" : ""}`} role="menuitem">
                          <button
                            type="button"
                            class="breadcrumb-menu__item-main"
                            onClick={() => {
                              closeMenu();
                              props.onSelect?.(item.id);
                            }}
                            onKeyDown={onItemKeyDown}
                          >
                            <Icon name={item.icon ?? "file"} size={13} class="breadcrumb-menu__item-icon" />
                            <span class="breadcrumb-menu__item-name">{item.label}</span>
                            <Show when={item.meta}>
                              <span class="breadcrumb-menu__item-meta">{item.meta}</span>
                            </Show>
                            <Show when={item.selected}>
                              <Icon name="check" size={13} class="breadcrumb-menu__check" />
                            </Show>
                          </button>
                          <Show when={props.itemAction}>
                            <button
                              type="button"
                              class={`breadcrumb-menu__item-action ${props.itemAction!.danger ? "breadcrumb-menu__item-action--danger" : ""}`}
                              title={props.itemAction!.title}
                              aria-label={`${props.itemAction!.title} ${item.label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                closeMenu();
                                props.itemAction!.onAction(item.id);
                              }}
                            >
                              <Icon name={props.itemAction!.icon} size={12} />
                            </button>
                          </Show>
                        </div>
                      )}
                    </For>
                  </Show>
                )}
              </For>
              <Show when={filtered().length === 0}>
                <div class="breadcrumb-menu__empty">
                  <span class="breadcrumb-menu__empty-icon">
                    <Icon name="search" size={15} />
                  </span>
                  <Show
                    when={query().trim().length > 0}
                    fallback={
                      <>
                        <span class="breadcrumb-menu__empty-title">
                          No {props.menuLabel?.toLowerCase() ?? "items"} yet
                        </span>
                        <span class="breadcrumb-menu__empty-sub">Use the actions below to create one.</span>
                      </>
                    }
                  >
                    <span class="breadcrumb-menu__empty-title">No matches for “{query().trim()}”</span>
                    <span class="breadcrumb-menu__empty-sub">Try a different name.</span>
                  </Show>
                </div>
              </Show>
            </div>
            <Show when={footerActions().length > 0}>
              <div class="breadcrumb-menu__footer">
                <For each={footerActions()}>
                  {(a) => (
                    <button
                      type="button"
                      class={`breadcrumb-menu__cta ${a.danger ? "breadcrumb-menu__cta--danger" : ""}`}
                      disabled={a.disabled}
                      onClick={() => {
                        closeMenu();
                        a.onClick();
                      }}
                    >
                      <Icon name={a.icon} size={13} />
                      <span class="breadcrumb-menu__cta-label">{a.label}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </Show>
    </div>
  );
}

function ProjectBreadcrumb(props: ShellProps) {
  const label = () => props.snapshot.project?.name ?? "Untitled project";
  const activeSource = () => props.snapshot.activeSource;
  const source = () => (props.snapshot.project ? props.snapshot.projectSource : activeSource());
  const output = () => props.snapshot.projectOutput;
  // projects can be deleted from non-live sources only (the MCP bridge has no delete message)
  const projectsDeletable = () => activeSource()?.kind === "storage";
  return (
    <BreadcrumbDropdown
      label={label()}
      icon="folder"
      prefix={source() ?? undefined}
      output={output() ?? undefined}
      renamable={!!props.snapshot.project}
      onRename={(name) => props.ctx.renameProject(name)}
      onSelect={(id) => {
        if (id.startsWith("out:")) props.ctx.selectOutput(id.slice(4));
        else if (id.startsWith("sync:")) props.ctx.selectSource(id);
        else if (id.startsWith("src:")) props.ctx.selectSource(id);
        else props.ctx.switchProject?.(id);
      }}
      searchPlaceholder="Search sources, outputs, projects…"
      items={[]}
      sections={[
        {
          label: "Browse source",
          items: props.snapshot.sources.map((s) => ({
            id: s.id,
            label: s.name,
            meta: s.meta ?? s.kind,
            selected: s.selected,
            icon: s.icon,
          })),
        },
        {
          label: "Project output",
          items: props.snapshot.outputs.map((o) => ({
            id: o.id,
            label: o.name,
            meta: o.meta ?? o.kind,
            selected: o.selected,
            icon: o.icon,
          })),
        },
        {
          label: "Projects",
          items: (props.snapshot.knownProjects ?? []).map((p) => ({
            id: p.id,
            label: p.name,
            meta: new Date(p.updatedAt).toLocaleString(),
            selected: p.id === props.snapshot.project?.id,
            icon: "folder",
          })),
        },
      ]}
      itemAction={
        projectsDeletable()
          ? {
              icon: "trash-2",
              title: "Delete project and its models",
              danger: true,
              onAction: (id) => props.ctx.deleteProject(id),
            }
          : undefined
      }
      actions={[
        { label: "New project", icon: "plus", onClick: () => props.ctx.newProject?.() },
        { label: "Open local file…", icon: "folder-open", onClick: () => props.ctx.openFile() },
        { label: "Add HTTP/S3 endpoint…", icon: "cloud", onClick: () => props.ctx.addEndpoint() },
      ]}
    />
  );
}

/**
 * WebSocket status chip — lives in the breadcrumb (not the status bar) and is
 * only visible once a websocket has been opened (live.ts toggles `hidden`).
 * Clicking it opens the live feed popover.
 */
function BridgeStatusChip() {
  return (
    <button
      id="bridge-status"
      type="button"
      class="hidden editor-breadcrumb__bridge"
      data-status="off"
      title="Live sync with the MCP bridge"
    >
      <span class="bridge-dot"></span>
      <span>off</span>
    </button>
  );
}

function ModelBreadcrumb(props: ShellProps) {
  const currentName = () => props.snapshot.modelName || "Untitled model";
  const models = () => props.snapshot.project?.models ?? [];
  const activeEntryId = () => props.snapshot.project?.activeEntryId ?? null;
  return (
    <BreadcrumbDropdown
      label={currentName()}
      icon="file"
      renamable={props.snapshot.hasSession}
      onRename={(name) => props.ctx.renameModel(name)}
      onSelect={(id) => props.ctx.switchToModel(id)}
      menuLabel="Models"
      searchPlaceholder="Search models…"
      items={models().map((m) => ({
        id: m.id,
        label: m.name,
        meta: m.metamodelLabel,
        selected: m.id === activeEntryId(),
        icon: "file",
      }))}
      actions={[
        {
          label: "New model",
          icon: "plus",
          disabled: !canCreateModel(props.snapshot),
          onClick: () => props.ctx.newModel(),
        },
        ...(activeEntryId()
          ? [
              {
                label: "Delete",
                icon: "trash-2",
                danger: true as const,
                onClick: () => {
                  if (activeEntryId()) props.ctx.deleteModel?.(activeEntryId()!);
                },
              },
            ]
          : []),
      ]}
    />
  );
}

function ViewBreadcrumb(props: ShellProps) {
  return (
    <BreadcrumbDropdown
      label={props.snapshot.viewPlugins.find((v) => v.id === props.snapshot.activeViewId)?.name ?? "Canvas"}
      icon="layout-dashboard"
      onSelect={(id) => props.ctx.setView(id)}
      menuLabel="Views"
      searchPlaceholder="Search views…"
      items={props.snapshot.viewPlugins.map((v) => ({
        id: v.id,
        label: v.name,
        selected: v.id === props.snapshot.activeViewId,
        icon: "layout-dashboard",
      }))}
      actions={[]}
    />
  );
}

export function EditorAppbar(props: ShellProps) {
  const metamodelItems = (): DropdownItem[] => [
    ...props.snapshot.metamodels.map((mm) => ({
      id: mm.key,
      label: mm.label,
      description: `${mm.pluginId} · ${mm.typeCount} types · ${mm.relationCount} relations`,
      icon: "blocks",
      selected: mm.key === props.snapshot.activeKey,
    })),
    { id: "load", label: "Load metamodel…", description: "Load from local JSON files", icon: "folder-open" },
  ];

  const exportItems = (): DropdownItem[] => [
    { id: "project", label: "Export project", description: ".lazhar.json project file", icon: "save" },
    {
      id: "spec",
      label: "Download SPEC.md",
      description: "Markdown hand-off specification",
      icon: "download",
      disabled: !props.snapshot.hasSpec,
    },
    {
      id: "canvas",
      label: "Export canvas",
      description: "WebP image, or PNG fallback",
      icon: "image",
      disabled: !props.snapshot.hasSession,
    },
    ...(props.snapshot.activeMetamodelId === "lazhar.network-lite/network-lite"
      ? [
          {
            id: "iptables",
            label: "Export iptables rules",
            description: "Firewall rules and flow-matrix entries as shell commands",
            icon: "download",
            disabled: !props.snapshot.hasSession,
          },
          {
            id: "router-config",
            label: "Export router configuration",
            description: "Cisco IOS-like interfaces and OSPF routes",
            icon: "download",
            disabled: !props.snapshot.hasSession,
          },
        ]
      : []),
    // output / storage plugin targets (S3, OPFS, localStorage, custom…)
    ...props.snapshot.outputTargets.map((t) => ({
      id: `save:${t.id}`,
      label: `Save to ${t.name}`,
      description: t.description ?? "Push the project to this output target",
      icon: "cloud-upload",
    })),
  ];

  const activeMetamodelLabel = () =>
    props.snapshot.metamodels.find((mm) => mm.key === props.snapshot.activeKey)?.label ?? "Metamodel";

  return (
    <header class="editor-appbar">
      <nav class="editor-breadcrumb" aria-label="Breadcrumb">
        <ProjectBreadcrumb ctx={props.ctx} snapshot={props.snapshot} />
        <BridgeStatusChip />
        <Icon name="chevron-right" size={13} class="editor-breadcrumb__separator" />
        <ModelBreadcrumb ctx={props.ctx} snapshot={props.snapshot} />
        <Icon name="chevron-right" size={13} class="editor-breadcrumb__separator" />
        <ViewBreadcrumb ctx={props.ctx} snapshot={props.snapshot} />
      </nav>
      <div class="editor-appbar__actions">
        <NotificationBell
          unreadCount={props.snapshot.unreadNotifications}
          onClick={() => props.ctx.toggleNotifications()}
        />
        <ToolButton id="kbd-help" icon="keyboard" label="Keyboard shortcuts" />
        <AppbarDropdown
          label={activeMetamodelLabel()}
          icon="blocks"
          variant="slim"
          align="end"
          items={metamodelItems()}
          onSelect={(item) => {
            if (item.id === "load") props.ctx.loadMetamodel();
            else props.ctx.newModelFromMetamodel(item.id);
          }}
        />
        <AppbarDropdown
          label="Export"
          icon="download"
          variant="slim"
          align="end"
          items={exportItems()}
          onSelect={(item) => {
            if (item.id === "project") props.ctx.exportProject();
            if (item.id === "spec") props.ctx.downloadSpec();
            if (item.id === "canvas") props.ctx.downloadCanvas();
            if (item.id.startsWith("save:")) props.ctx.saveToTarget(item.id.slice(5));
            if (item.id === "iptables" || item.id === "router-config") {
              props.ctx.downloadNetworkExport(item.id);
            }
          }}
        />
      </div>
    </header>
  );
}

const TOOLS = [
  { id: "move", icon: "mouse-pointer-2", label: "Move & select · V" },
  { id: "connect", icon: "spline", label: "Connect · C" },
  { id: "square", icon: "square-dashed", label: "Square select · S" },
  { id: "lasso", icon: "lasso", label: "Lasso select · L" },
  { id: "erase", icon: "eraser", label: "Erase · E" },
] as const satisfies readonly SidebarRailItem[];

function selectTool(ctx: ShellContext, current: EditorTool, next: EditorTool): void {
  if (next === "connect" && current === "connect") ctx.setTool("move");
  else ctx.setTool(next);
}

export function CanvasToolbar(props: ShellProps & { tool: EditorTool }) {
  return (
    <Toolbar label="Canvas toolbar" class="canvas-toolbar">
      <div class="canvas-toolbar__tools" role="group" aria-label="Canvas tools">
        <For each={TOOLS}>
          {(tool) => (
            <ToolButton
              id={`tool-${tool.id}`}
              data-tool={tool.id}
              icon={tool.icon}
              label={tool.label}
              active={props.tool === tool.id}
              onClick={() => selectTool(props.ctx, props.tool, tool.id)}
            />
          )}
        </For>
      </div>
      <ToolbarDivider />
      <Button
        id="btn-undo"
        icon="undo-2"
        class="!px-2 flex items-center"
        title="Undo · Ctrl+Z"
        aria-label="Undo"
        disabled={props.snapshot.undoDepth === 0}
        onClick={() => props.ctx.undo()}
      />
      <Button
        id="btn-redo"
        icon="redo-2"
        class="!px-2 flex items-center"
        title="Redo · Ctrl+Shift+Z"
        aria-label="Redo"
        disabled={props.snapshot.redoDepth === 0}
        onClick={() => props.ctx.redo()}
      />
      <div class="canvas-toolbar__spacer"></div>
      <Button
        id="btn-handoff"
        variant="solid"
        icon="play"
        class="flex items-center gap-1.5"
        disabled={!props.snapshot.hasSession}
        title="Validate the model and generate a Markdown specification"
        onClick={() => props.ctx.runHandoff()}
      >
        Run hand-off
      </Button>
    </Toolbar>
  );
}
