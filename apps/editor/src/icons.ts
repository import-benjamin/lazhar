// Shared lucide icon wiring + category→icon mapping.
// Icons are declared as <i data-lucide="..."> in generated HTML and
// materialized by refreshIcons() after each render pass.

import {
  createIcons,
  MousePointer2,
  Spline,
  Eraser,
  Undo2,
  Redo2,
  FilePlus2,
  Play,
  Download,
  FolderOpen,
  X,
  Trash2,
  ChevronRight,
  Layers,
  SquarePlus,
  Box,
  ClipboardList,
  Activity,
  Briefcase,
  AppWindow,
  Server,
  Target,
  Shapes,
  CircleAlert,
  Check,
  PackagePlus,
  Save,
  Copy,
  Settings,
  Pencil,
  Folders,
  PanelLeftClose,
  PanelRightClose,
  Image,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Scan,
  Grid3x3,
  Blocks,
  ChevronDown,
  Keyboard,
  SquareDashed,
  Lasso,
  Workflow,
} from "lucide";

const ICONS = {
  MousePointer2,
  Spline,
  Eraser,
  Undo2,
  Redo2,
  FilePlus2,
  Play,
  Download,
  FolderOpen,
  X,
  Trash2,
  ChevronRight,
  Layers,
  SquarePlus,
  Box,
  ClipboardList,
  Activity,
  Briefcase,
  AppWindow,
  Server,
  Target,
  Shapes,
  CircleAlert,
  Check,
  PackagePlus,
  Save,
  Copy,
  Settings,
  Pencil,
  Folders,
  PanelLeftClose,
  PanelRightClose,
  Image,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Scan,
  Grid3x3,
  Blocks,
  ChevronDown,
  Keyboard,
  SquareDashed,
  Lasso,
  Workflow,
};

/** Cache of dynamically-loaded lucide icons (metamodel-declared names). */
const dynamicIcons = new Map<string, unknown>();

/** Materialize every <i data-lucide="..."> currently in the document. */
export function refreshIcons(): void {
  // first pass: known icons
  createIcons({ icons: ICONS, attrs: { "stroke-width": 1.5 } });
  // second pass: any remaining data-lucide elements (metamodel icons) — load them async
  const pending = document.querySelectorAll("i[data-lucide]:not([data-lucide-done])");
  for (const el of pending) {
    const name = el.getAttribute("data-lucide")!;
    el.setAttribute("data-lucide-done", "");
    if (dynamicIcons.has(name)) continue;
    void import(`lucide/dist/esm/icons/${name}.mjs`)
      .then((mod) => {
        dynamicIcons.set(name, mod.default);
        // re-run createIcons with the newly loaded icon merged in
        const merged = { ...ICONS } as Record<string, unknown>;
        // createIcons expects PascalCase keys; convert kebab to Pascal
        const pascal = name.replace(/(^|-)([a-z])/g, (_, __, c: string) => c.toUpperCase());
        merged[pascal] = mod.default;
        createIcons({ icons: merged as never, attrs: { "stroke-width": 1.5 } });
      })
      .catch(() => {
        /* unknown icon name — leave as-is */
      });
  }
}

/** lucide icon name (kebab-case) for a metamodel category id. */
export function catIcon(categoryId: string): string {
  switch (categoryId) {
    case "structure":
      return "box";
    case "requirements":
      return "clipboard-list";
    case "behavior":
      return "activity";
    case "business":
      return "briefcase";
    case "application":
      return "app-window";
    case "technology":
      return "server";
    case "motivation":
      return "target";
    case "strategic":
      return "target";
    case "information":
      return "box";
    case "recipe":
      return "clipboard-list";
    case "ingredient":
      return "box";
    case "technique":
      return "activity";
    case "context":
      return "shapes";
    default:
      return "shapes";
  }
}
