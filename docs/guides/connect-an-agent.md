# Connect your agent

Your agent talks to Seal through MCP. It needs the address of Seal with `/mcp` at the end.

## Sign in

This works on `localhost` and on an HTTPS address.

Claude Code:

```bash
claude mcp add --scope user --transport http seal http://localhost:8765/mcp
```

Codex:

```bash
codex mcp add seal --url http://localhost:8765/mcp
```

A page of Seal opens and asks if the agent may use it. Only allow it if you just started this yourself.

## With a key

Use a key if the agent can't open that page, or if it runs on another computer and you have no HTTPS.

1. Open Settings, then Agents.
2. Choose "Add a key" and give it a name.
3. Copy the key. Seal shows it only once.

<p>
<img src="../../site/shots/guides/agents-desktop.webp" alt="The Agents page in the settings, with one agent and the address of Seal" width="640">
<img src="../../site/shots/guides/agents-phone.webp" alt="The Agents page on a phone" width="195">
</p>

Other agents have a form for MCP servers. Seal shows what to enter there:

| Field | Value |
| --- | --- |
| Transport | HTTP, also called Streamable HTTP |
| Address | The one that Seal shows |
| Header name | `Authorization` |
| Header value | `Bearer`, a space and the key |

If the form asks for a bearer token or an API key instead, enter only the key.

Claude Code and Codex take the key like this:

```bash
export SEAL_KEY=your-key
claude mcp add --scope user --transport http seal http://192.0.2.10:8765/mcp \
  --header "Authorization: Bearer $SEAL_KEY"
codex mcp add seal --url http://192.0.2.10:8765/mcp --bearer-token-env-var SEAL_KEY
```

Codex reads `SEAL_KEY` each time it starts, so keep it in your environment.

## Try it

Ask your agent: "Which printers and spools do I have in Seal?"

To upload a model, the agent runs `curl`. Allow that when it asks. Codex also needs network access in its sandbox.

## Remove an agent

Open Settings, then Agents, and choose "Remove". It works at once. You can also
[choose which tools agents have](agent-tools.md).
