import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Button } from "./Button";
import { Toolbar, ToolbarDivider } from "./Toolbar";
import { ToolButton } from "./ToolButton";

const meta = {
  title: "Editor/Toolbar",
  component: Toolbar,
  args: { label: "Canvas tools" },
  render: () => (
    <Toolbar label="Canvas tools">
      <ToolButton icon="mouse-pointer-2" label="Move" active />
      <ToolButton icon="spline" label="Connect" />
      <ToolButton icon="eraser" label="Erase" />
      <ToolbarDivider />
      <Button icon="undo-2" aria-label="Undo" title="Undo" />
      <Button icon="redo-2" aria-label="Redo" title="Redo" />
      <ToolbarDivider />
      <Button variant="solid" icon="play" children="Run hand-off" />
    </Toolbar>
  ),
} satisfies Meta<typeof Toolbar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithLoading: Story = {
  render: () => (
    <Toolbar label="Async actions">
      <Button icon="save" children="Saving" loading />
      <ToolButton icon="download" label="Download" loading />
      <Button variant="solid" children="Disabled" disabled />
    </Toolbar>
  ),
};
