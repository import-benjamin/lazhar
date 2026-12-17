import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { AppbarDropdown } from "./AppbarDropdown";
import type { DropdownItem } from "./AppbarDropdown";

const items: DropdownItem[] = [
  { id: "sysml", label: "SysML-lite", description: "12 types · 8 relations", icon: "blocks", selected: true },
  { id: "essential", label: "Essential-lite", description: "9 types · 6 relations", icon: "shapes" },
  { id: "cuisine", label: "Cuisine-lite", description: "6 types · 4 relations", icon: "blocks" },
  { id: "load", label: "Load from disk…", icon: "folder-open", shortcut: "⌘O" },
  { id: "delete", label: "Delete metamodel", icon: "trash-2", danger: true, disabled: true },
];

const meta = {
  title: "Editor/AppbarDropdown",
  component: AppbarDropdown,
  args: {
    label: "SysML-lite",
    icon: "blocks",
    items,
    defaultOpen: true,
    align: "start",
  },
} satisfies Meta<typeof AppbarDropdown>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};

export const Closed: Story = {
  args: { defaultOpen: false },
};

export const AlignEnd: Story = {
  args: { align: "end" },
};

export const Empty: Story = {
  args: { items: [], label: "No metamodels" },
};
