# @repo/ui

Shared SolidJS components and design tokens for the Lazhar editor. The system supports OLED dark, grayscale light, and the Rosé Pine, Rosé Pine Moon, and Rosé Pine Dawn palettes, with accessible states and restrained motion inspired by modern editor UIs.

## Components

- `Button` / `ToolButton` — variants, icons, loading, active, badge, and press states
- `SidebarRail` — collapsible navigation, active indicator, badges, shortcuts, and tooltips
- `AppbarDropdown` — controlled or uncontrolled menus with keyboard navigation and outside-click dismissal
- `Toolbar` / `ToolbarDivider` — accessible command grouping
- `Pane` / `PaneSection` — panel headers, actions, collapsible content, and progressive disclosure
- `TextField` / `Input` / `SelectField` — labels, validation, icons, clear actions, and focus states
- `Toast` / `ToastStack` — info, success, warning, and error feedback with dismissal and enter/exit motion
- `Badge`, `DiagnosticsList`, and `Icon` — shared status and content primitives

Import components from `@repo/ui` and the shared styles from `@repo/ui/styles.css`.

## Themes

Set `data-theme` on the document element to `dark`, `light`, `rose-pine`, `rose-pine-moon`, or `rose-pine-dawn`. Components consume semantic color, surface, accent, status, and shadow tokens; the editor also uses the same tokens for its Pixi canvas. `THEME_OPTIONS`, `normalizeTheme`, and `applyDocumentTheme` are exported from `@repo/ui` for hosts and previews.

## Interaction and motion

Components support controlled props (`open`, `collapsed`, `value`) or uncontrolled defaults (`defaultOpen`, `defaultCollapsed`). Dropdowns support Arrow keys, Home/End, Escape, and outside-click dismissal. Fields expose validation and helper text through ARIA relationships. Motion uses short springs and fades, and is disabled or reduced when `prefers-reduced-motion` is enabled.

## Storybook

From the repository root:

```sh
bun run storybook
```

Storybook runs at `http://127.0.0.1:6006/`. Use the theme toolbar control to preview OLED dark, light, and all Rosé Pine variants.

To create a static build:

```sh
bun run build:storybook
```

Stories live next to their components in `src/components/*.stories.tsx` and use mock data rather than editor state. Interactive stories cover expanded/collapsed navigation, open/closed menus, field validation, loading buttons, and toast variants.
