import {
  Blocks,
  Braces,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  CircleExclamationPoint as CircleAlert,
  Cloud,
  Copy,
  Database,
  Download,
  Eraser,
  File,
  FilePlusCorner as FilePlus2,
  Folder,
  Folders,
  FolderOpen,
  Globe,
  HardDrive,
  Image,
  Info,
  KeyRound,
  Keyboard,
  LayoutDashboard,
  LoaderCircle,
  Lasso,
  MousePointer2,
  PackagePlus,
  PenLine,
  Pencil,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  PanelTopClose,
  Play,
  PlugZap,
  Plus,
  Redo2,
  Save,
  Search,
  Settings,
  Shapes,
  ShieldCheck,
  Spline,
  SquareDashed,
  Trash as Trash2,
  TriangleExclamationPoint as TriangleAlert,
  Undo2,
  Wifi,
  WifiOff,
  X,
  Ellipsis as MoreHorizontal,
} from "lucide";

const ICONS: Record<string, typeof MousePointer2> = {
  blocks: Blocks,
  braces: Braces,
  check: Check,
  "chevron-down": ChevronDown,
  "chevron-left": ChevronLeft,
  "chevron-right": ChevronRight,
  "chevron-up": ChevronUp,
  "circle-check": CircleCheck,
  "circle-alert": CircleAlert,
  cloud: Cloud,
  copy: Copy,
  database: Database,
  download: Download,
  eraser: Eraser,
  file: File,
  "file-plus-2": FilePlus2,
  folder: Folder,
  folders: Folders,
  "folder-open": FolderOpen,
  globe: Globe,
  "hard-drive": HardDrive,
  image: Image,
  info: Info,
  "key-round": KeyRound,
  keyboard: Keyboard,
  "layout-dashboard": LayoutDashboard,
  "loader-circle": LoaderCircle,
  lasso: Lasso,
  "mouse-pointer-2": MousePointer2,
  "more-horizontal": MoreHorizontal,
  "package-plus": PackagePlus,
  "pen-line": PenLine,
  pencil: Pencil,
  "panel-left-close": PanelLeftClose,
  "panel-right": PanelRight,
  "panel-right-close": PanelRightClose,
  "panel-top-close": PanelTopClose,
  play: Play,
  "plug-zap": PlugZap,
  plus: Plus,
  "redo-2": Redo2,
  save: Save,
  search: Search,
  settings: Settings,
  shapes: Shapes,
  "shield-check": ShieldCheck,
  spline: Spline,
  "square-dashed": SquareDashed,
  "trash-2": Trash2,
  "triangle-alert": TriangleAlert,
  "undo-2": Undo2,
  wifi: Wifi,
  "wifi-off": WifiOff,
  x: X,
};

function escapeAttribute(value: string | number): string {
  return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function serializeAttributes(attributes: Record<string, string | number | undefined>): string {
  return Object.entries(attributes)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([name, value]) => `${name}="${escapeAttribute(value)}"`)
    .join(" ");
}

function iconMarkup(name: string, size: number): string {
  // Only the static, trusted icon map above is serialized; names never become HTML.
  const icon = ICONS[name] ?? ICONS.shapes!;
  const children = icon.map(([tag, attributes]) => `<${tag} ${serializeAttributes(attributes)} />`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${children}</svg>`;
}

export interface IconProps {
  name: string;
  size?: number;
  class?: string;
}

/** Inline Lucide icon with no global DOM scanning or icon-refresh requirement. */
export function Icon(props: IconProps) {
  return (
    <span
      class={`ui-icon ${props.class ?? ""}`.trim()}
      data-icon={props.name}
      innerHTML={iconMarkup(props.name, props.size ?? 16)}
      aria-hidden="true"
    />
  );
}
