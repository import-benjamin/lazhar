import { defineMain } from "storybook-solidjs-vite";

export default defineMain({
  framework: "storybook-solidjs-vite",
  stories: ["../src/**/*.stories.@(js|jsx|ts|tsx)"],
});
