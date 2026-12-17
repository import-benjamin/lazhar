import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ToolButton } from "./ToolButton";

const meta = {
  title: "Primitives/ToolButton",
  component: ToolButton,
  args: {
    icon: "mouse-pointer-2",
    label: "Move & select · V",
    active: true,
  },
} satisfies Meta<typeof ToolButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Active: Story = {};

export const Inactive: Story = {
  args: { active: false, icon: "spline", label: "Connect · C" },
};

export const WithBadge: Story = {
  args: { icon: "circle-alert", label: "Diagnostics", badge: 3 },
};

export const Loading: Story = {
  args: { icon: "download", label: "Download", loading: true },
};

export const WithChildren: Story = {
  args: { icon: undefined, label: "Move", children: "V" },
};
