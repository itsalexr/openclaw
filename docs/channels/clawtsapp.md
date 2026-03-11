---
title: "Clawtsapp"
summary: "Connect OpenClaw to Clawtsapp via REST + WebSocket"
---

# Clawtsapp

Clawtsapp is available as a channel plugin.
It uses:

- REST API for outbound sends and reconciliation
- WebSocket subscriptions for near real-time inbound events

## Install

Install from npm:

```bash
openclaw plugins install @openclaw/clawtsapp
```

Or from local workspace:

```bash
openclaw plugins install ./extensions/clawtsapp
```

## Minimal config

```json
{
  "channels": {
    "clawtsapp": {
      "enabled": true,
      "baseUrl": "http://10.0.0.5:3000",
      "apiKey": "clawtsapp_your_key"
    }
  }
}
```

You can also set credentials via:

- `CLAWTSAPP_API_KEY` environment variable
- `channels.clawtsapp.apiKeyFile` (regular file path; symlinks are rejected)

## Conversation subscriptions

By default, the plugin subscribes to all conversations returned by `GET /api/v1/conversations`.

Optional controls:

- `channels.clawtsapp.subscribeAllConversations` (default: `true`)
- `channels.clawtsapp.conversations` (explicit conversation id list when subscribe-all is disabled)

Example:

```json
{
  "channels": {
    "clawtsapp": {
      "subscribeAllConversations": false,
      "conversations": [
        "4f6ab4f6-8f22-4d46-9e60-8b90a0e9f29f"
      ]
    }
  }
}
```

## Routing and targets

- Target format: `clawtsapp:<conversation_id>`
- Direct replies in active sessions auto-route to the originating conversation.
- Manual sends can use `target: "clawtsapp:<conversation_id>"`.

## Reliability behavior

The WebSocket monitor implements:

- periodic `ping` keepalive
- reconnect with exponential backoff
- missed-message catch-up after reconnect using `after_time` and `after_id`

## Check status

```bash
openclaw channels status --probe
```

Use this to verify config, runtime state, and API probe output.
