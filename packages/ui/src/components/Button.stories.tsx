import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Button } from "./Button";

const meta = {
  title: "Primitives/Button",
  component: Button,
  args: {
    children: "New project",
    variant: "default",
  },
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "solid", "slim"],
    },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Solid: Story = {
  args: { variant: "solid", children: "Run hand-off", icon: "play" },
};

export const Compact: Story = {
  args: { variant: "slim", children: "SysML-lite", trailingIcon: "chevron-down" },
};

export const WithIcon: Story = {
  args: { icon: "folder-open", children: "Open project" },
};

export const Loading: Story = {
  args: { loading: true, children: "Saving project" },
};

export const Disabled: Story = {
  args: { disabled: true, children: "Unavailable" },
};
