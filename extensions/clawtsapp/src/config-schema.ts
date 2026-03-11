import { ReplyRuntimeConfigSchemaShape } from "openclaw/plugin-sdk/compat";
import { z } from "zod";

export const ClawtsappConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    baseUrl: z.string().url().optional(),
    apiKey: z.string().optional(),
    apiKeyFile: z.string().optional(),
    subscribeAllConversations: z.boolean().optional().default(true),
    conversations: z.array(z.string()).optional(),
    ...ReplyRuntimeConfigSchemaShape,
  })
  .strict();
