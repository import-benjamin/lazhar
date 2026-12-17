import { createSignal } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { SelectField } from "./SelectField";

const options = [
  { value: "sysml", label: "SysML-lite" },
  { value: "essential", label: "Essential-lite" },
  { value: "cuisine", label: "Cuisine-lite" },
  { value: "archived", label: "Archived metamodel", disabled: true },
];

const meta = {
  title: "Editor/SelectField",
  component: SelectField,
  args: {
    label: "Metamodel",
    options,
    value: "sysml",
    helperText: "Choose the ontology for this model.",
    leadingIcon: "blocks",
  },
} satisfies Meta<typeof SelectField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithError: Story = {
  args: { value: "", error: "Select a metamodel to continue.", required: true },
};

export const Interactive: Story = {
  render: () => {
    const [value, setValue] = createSignal("sysml");
    return <SelectField label="Metamodel" options={options} value={value()} onValueChange={(next) => setValue(next)} />;
  },
};
