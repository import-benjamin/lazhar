import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Pane, PaneSection } from "./Pane";
import { Badge } from "./Badge";

const meta = {
  title: "Editor/Pane",
  component: Pane,
  args: {
    title: "Inspector",
    subtitle: "Element properties",
    side: "right",
    class: "w-80",
    collapsible: true,
    actions: <Badge count={2} />,
    children: (
      <div style={{ display: "grid", gap: "10px" }}>
        <PaneSection title="Identity">
          <div class="text-[12px] text-zinc-500">Name, type, and category</div>
        </PaneSection>
        <PaneSection title="Properties" defaultOpen={false}>
          <div class="text-[12px] text-zinc-500">Custom model properties</div>
        </PaneSection>
      </div>
    ),
  },
} satisfies Meta<typeof Pane>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Collapsed: Story = {
  args: { defaultCollapsed: true, class: "w-12" },
};

export const LeftPane: Story = {
  args: { title: "Layers", subtitle: undefined, side: "left" },
};

export const WithoutHeader: Story = {
  args: {
    title: undefined,
    actions: undefined,
    collapsible: false,
    children: <div class="text-zinc-500">Body only</div>,
  },
};
