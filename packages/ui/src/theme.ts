export const THEME_OPTIONS = [
  { id: "dark", label: "OLED dark" },
  { id: "light", label: "Light" },
  { id: "rose-pine", label: "Rosé Pine" },
  { id: "rose-pine-moon", label: "Rosé Pine Moon" },
  { id: "rose-pine-dawn", label: "Rosé Pine Dawn" },
] as const;

export type Theme = (typeof THEME_OPTIONS)[number]["id"];

export function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && THEME_OPTIONS.some((option) => option.id === value);
}

export function normalizeTheme(value: unknown): Theme {
  return isTheme(value) ? value : "dark";
}

/** Apply the document-level theme without changing persistence policy. */
export function applyDocumentTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  // Retain the legacy class for integrations that still use it. All shipped
  // styles use data-theme so Dawn does not inherit the grayscale light palette.
  document.documentElement.classList.toggle("light", theme === "light");
}
