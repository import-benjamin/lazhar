import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { DiagnosticsList } from "./DiagnosticsList";

const items = [
  { code: "model.missing-name", severity: "error" as const, message: "Element “Pump” needs a name." },
  {
    code: "model.unknown-ref",
    severity: "warning" as const,
    message: "The referenced block is not in this metamodel.",
  },
  { code: "model.info", severity: "info" as const, message: "Validation completed with 2 findings." },
];

const meta = {
  title: "Editor/DiagnosticsList",
  component: DiagnosticsList,
  args: { items, emptyMessage: "Clean — no diagnostics." },
} satisfies Meta<typeof DiagnosticsList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Findings: Story = {};

export const Empty: Story = {
  args: { items: [] },
};

export const WithoutModel: Story = {
  args: { items: [], emptyMessage: "Load a metamodel and create a model to get started." },
};
