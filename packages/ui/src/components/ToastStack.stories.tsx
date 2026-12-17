import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ToastStack } from "./ToastStack";

const meta = {
  title: "Editor/ToastStack",
  component: ToastStack,
  args: {
    items: [
      { id: 1, title: "Project exported", msg: "Your hand-off pack is ready.", kind: "success" },
      { id: 2, title: "Could not save", msg: "Check your browser storage and try again.", kind: "error" },
      { id: 3, title: "Validation warning", msg: "Two elements need attention.", kind: "warning" },
      { id: 4, msg: "Project autosaved", kind: "info" },
    ],
    position: "bottom-right",
  },
} satisfies Meta<typeof ToastStack>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Leaving: Story = {
  args: {
    items: [{ id: 1, msg: "This toast is leaving", kind: "info", out: true }],
  },
};

export const TopRight: Story = {
  args: { position: "top-right" },
};

export const Empty: Story = {
  args: { items: [] },
};
