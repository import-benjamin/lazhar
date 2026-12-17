import type { PluginModule } from "./contributions";

/** Identity function: exists only to give plugin authors autocomplete and type-checking. */
export const definePlugin = <T extends PluginModule>(module: T): T => module;

