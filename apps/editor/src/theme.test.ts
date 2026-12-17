import { describe, expect, test } from "bun:test";
import { THEME_OPTIONS, isTheme, normalizeTheme } from "../../../packages/ui/src/theme.ts";

describe("theme options", () => {
  test("includes OLED, light, and all Rosé Pine variants", () => {
    expect(THEME_OPTIONS.map((option) => option.id)).toEqual([
      "dark",
      "light",
      "rose-pine",
      "rose-pine-moon",
      "rose-pine-dawn",
    ]);
  });

  test("preserves legacy values and rejects unknown themes", () => {
    expect(normalizeTheme("dark")).toBe("dark");
    expect(normalizeTheme("light")).toBe("light");
    expect(normalizeTheme("rose-pine-moon")).toBe("rose-pine-moon");
    expect(normalizeTheme("sepia")).toBe("dark");
    expect(normalizeTheme(null)).toBe("dark");
    expect(isTheme("rose-pine-dawn")).toBe(true);
    expect(isTheme("rose-pine-dawn ")).toBe(false);
  });
});
