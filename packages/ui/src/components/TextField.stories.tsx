import { createSignal } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { TextField } from "./TextField";

const meta = {
  title: "Editor/TextField",
  component: TextField,
  args: {
    label: "Project name",
    value: "Lazhar",
    placeholder: "Untitled project",
    helperText: "Used in exports and project files.",
    clearable: true,
    leadingIcon: "folder-open",
  },
} satisfies Meta<typeof TextField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithError: Story = {
  args: { value: "", error: "Project name is required.", required: true },
};

export const Disabled: Story = {
  args: { value: "Read only", disabled: true },
};

export const Interactive: Story = {
  render: () => {
    const [value, setValue] = createSignal("Lazhar");
    return <TextField label="Project name" value={value()} onValueChange={(next) => setValue(next)} clearable />;
  },
};
