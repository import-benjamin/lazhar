import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Badge } from "./Badge";

const meta = {
  title: "Primitives/Badge",
  component: Badge,
  args: { count: 3 },
} satisfies Meta<typeof Badge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const HasErrors: Story = {
  args: { count: 2, hasErrors: true },
};

export const Empty: Story = {
  args: { count: 0 },
};
