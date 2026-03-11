import type { ChannelPlugin, OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { emptyPluginConfigSchema } from "openclaw/plugin-sdk/core";
import { clawtsappPlugin } from "./src/channel.js";
import { setClawtsappRuntime } from "./src/runtime.js";

const plugin = {
  id: "clawtsapp",
  name: "Clawtsapp",
  description: "Clawtsapp channel plugin",
  configSchema: emptyPluginConfigSchema(),
  register(api: OpenClawPluginApi) {
    setClawtsappRuntime(api.runtime);
    api.registerChannel({ plugin: clawtsappPlugin as ChannelPlugin });
  },
};

export default plugin;
