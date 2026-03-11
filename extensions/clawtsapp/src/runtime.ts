import { createPluginRuntimeStore } from "openclaw/plugin-sdk/compat";
import type { PluginRuntime } from "openclaw/plugin-sdk/core";

const { setRuntime: setClawtsappRuntime, getRuntime: getClawtsappRuntime } =
  createPluginRuntimeStore<PluginRuntime>("Clawtsapp runtime not initialized");

export { getClawtsappRuntime, setClawtsappRuntime };
