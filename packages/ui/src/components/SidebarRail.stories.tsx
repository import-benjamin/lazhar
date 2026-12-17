import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { SidebarRail } from "./SidebarRail";
import type { SidebarRailItem } from "./SidebarRail";

const items: SidebarRailItem[] = [
  { id: "layers", label: "Layers", icon: "shapes", shortcut: "1" },
  { id: "insert", label: "Insert", icon: "plus", shortcut: "2" },
  { id: "diagnostics", label: "Diagnostics", icon: "circle-alert", badge: 3 },
  { id: "settings", label: "Settings", icon: "settings" },
];

const meta = {
  title: "Editor/SidebarRail",
  component: SidebarRail,
  args: {
    items,
    activeId: "layers",
    defaultCollapsed: false,
    collapsible: true,
    label: "Workspace navigation",
  },
} satisfies Meta<typeof SidebarRail>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Expanded: Story = {};

export const WithHeader: Story = {
  args: {
    header: <div class="font-serif text-[16px] text-zinc-100">Lazhar</div>,
    class: "h-screen",
  },
};

export const Collapsed: Story = {
  args: { defaultCollapsed: true },
};

export const WithDisabledItem: Story = {
  args: {
    items: items.map((item) => (item.id === "settings" ? { ...item, disabled: true } : item)),
  },
};
