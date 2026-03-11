import { tryReadSecretFileSync } from "openclaw/plugin-sdk/core";
import { DEFAULT_ACCOUNT_ID } from "openclaw/plugin-sdk/compat";
import type { CoreConfig, ResolvedClawtsappAccount } from "./types.js";

export function resolveClawtsappAccount(cfg: CoreConfig): ResolvedClawtsappAccount {
  const channelCfg = cfg.channels?.clawtsapp ?? {};
  const envApiKey = process.env.CLAWTSAPP_API_KEY?.trim() ?? "";

  let apiKey = "";
  let apiKeySource: ResolvedClawtsappAccount["apiKeySource"] = "none";

  if (envApiKey) {
    apiKey = envApiKey;
    apiKeySource = "env";
  } else if (channelCfg.apiKeyFile?.trim()) {
    const fromFile = tryReadSecretFileSync(channelCfg.apiKeyFile, "Clawtsapp API key file", {
      rejectSymlink: true,
    });
    if (fromFile) {
      apiKey = fromFile.trim();
      apiKeySource = "file";
    }
  } else if (channelCfg.apiKey?.trim()) {
    apiKey = channelCfg.apiKey.trim();
    apiKeySource = "config";
  }

  const baseUrl = (channelCfg.baseUrl?.trim() || "http://127.0.0.1:3000").replace(/\/+$/, "");

  return {
    accountId: DEFAULT_ACCOUNT_ID,
    enabled: channelCfg.enabled !== false,
    configured: Boolean(apiKey),
    baseUrl,
    apiKey,
    apiKeySource,
    config: channelCfg,
  };
}
