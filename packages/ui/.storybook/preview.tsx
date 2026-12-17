import "@fontsource-variable/source-sans-3";
import "@fontsource-variable/source-serif-4";
import "@fontsource-variable/source-code-pro";
import "../src/styles.css";
import { createDecorator, createJSXDecorator, definePreview } from "storybook-solidjs-vite";
import { THEME_OPTIONS, applyDocumentTheme, normalizeTheme } from "../src/theme";

const withTheme = createDecorator((Story, context) => {
  applyDocumentTheme(normalizeTheme(context.globals.theme));
  return Story();
});

const withLayout = createJSXDecorator((Story) => (
  <div class="p-6 min-h-screen">
    <Story />
  </div>
));

export default definePreview({
  addons: [],
  initialGlobals: { theme: "dark" },
  globalTypes: {
    theme: {
      description: "Global color theme",
      defaultValue: "dark",
      toolbar: {
        icon: "circlehollow",
        items: THEME_OPTIONS.map((option) => ({ value: option.id, title: option.label })),
        dynamicTitle: true,
      },
    },
  },
  decorators: [withTheme, withLayout],
});
