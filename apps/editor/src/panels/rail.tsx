import { render } from "@solidjs/web";
import { Pane } from "@repo/ui";
import { paneCollapsed, togglePane } from "../splits";

export type RailTab = "layers" | "insert";

/** Mount the left editor pane without replacing its imperative body renderer. */
export function mountRailPane(root: HTMLElement): void {
  render(
    () => (
      <Pane
        class="rail-pane editor-pane"
        side="left"
        title="Model"
        subtitle="Layers and insertion"
        collapsible
        collapsed={paneCollapsed("--rail-w")}
        onCollapsedChange={(collapsed) => {
          if (collapsed !== paneCollapsed("--rail-w")) togglePane("--rail-w");
        }}
      >
        <div id="rail-body" class="rail-pane__body" role="region" aria-label="Model panel"></div>
      </Pane>
    ),
    root
  );
}
