# Context meter

A [mod](https://code.claude.com/docs/en/plugins/mods/overview) for Claude Code that shows how full your context is in a
row above the prompt.

![The row above the prompt, highlighted as a warning: Context 71%, 260k / 367k, Idle 1 h 5 min: cache expired, and a Compact button](images/row-idle.png)

- **See auto-compaction coming.** The row measures your context against the point where Claude Code compacts it, and
  offers a **Compact** button before you get there.
- **Know when a message will be expensive.** After a long pause the prompt cache expires and your next message sends the
  whole context at full price. The row says so.
- **Keep Claude from waking large subagents.** The mod refuses Claude's resume of a subagent whose cache has expired.

## Requirements

- Claude Code 2.1.326 or later. Check with `claude --version`. The Claude Desktop app has its own copy: enter `/status`
  in the Code tab and read the **Claude Code** row.
- A terminal session, the Code tab of the Desktop app, or the VS Code extension. WSL and SSH sessions in the Desktop app
  don't load mods; see [where mods run](https://code.claude.com/docs/en/plugins/mods/overview#where-mods-run).

## Install

```sh
claude plugin install context-meter --marketplace sanderbongers/claude-code-plugins
```

Then start a new Claude Code session, or run `/reload-plugins` in an open one.

In the Claude Desktop app you can instead click **+** next to the prompt box, choose **Plugins**, add the marketplace
`sanderbongers/claude-code-plugins`, then add the plugin.

Like every mod, this one runs with your permissions and isn't sandboxed. It reads your session's token usage, draws the
row and refuses the subagent resumes described below. It doesn't read files or make network requests. All of it is in
[hooks/register.tsx](hooks/register.tsx).

## Usage

### Context usage

`Context 71%  260k / 367k` means your context holds 260k tokens, 71% of the 367k at which auto-compaction runs. With
auto-compaction off, the row measures against the model's context window.

The row starts dimmed:

![The dimmed row above the prompt: Context 12%, 45k / 367k](images/row-quiet.png)

It changes as the context grows. Each step starts at a token count or a percentage, whichever comes first:

| Context             | What changes                        |
| ------------------- | ----------------------------------- |
| 200k tokens, or 50% | The row is highlighted as a warning |
| 250k tokens, or 60% | The **Compact** button appears      |
| 400k tokens, or 80% | The row is highlighted as an error  |

**Compact** puts `/compact` in the prompt without sending it, so you can add what the summary should focus on. If you
have a command or skill named `handoff`, a **Handoff** button does the same with `/handoff`.

![The row with a Handoff button next to the Compact button](images/row-handoff.png)

### Idle hint

Claude Code [caches your conversation](https://code.claude.com/docs/en/prompt-caching), so each message pays full price
only for what is new. The cache lasts five minutes or an hour after your last request, depending on your plan and usage.
Once it has expired and the context holds 100k tokens or more, the row adds `Idle 1 h 5 min: cache expired`. Your next
message then sends the whole context at full price, so it is a good moment to compact or to continue in a new chat.

### Subagents

While you view a subagent's transcript, the row is about that subagent: `Helper context 120k`, with the same idle hint.

When Claude tries to resume a subagent that holds 100k tokens or more after its cache has expired, the mod refuses and
tells Claude to start a new subagent with the earlier one's findings. You can still resume a subagent yourself from its
transcript, and [agent team](https://code.claude.com/docs/en/agent-teams) teammates and forked subagents aren't refused.
To turn the refusal off, set **Refuse expired subagent resumes** to off when you install the mod, or later in `/config`.

## Update

Run both commands, then restart Claude Code:

```sh
claude plugin marketplace update sanderbongers
```

```sh
claude plugin update context-meter@sanderbongers
```

To update automatically instead, see
[keep plugins updated](https://code.claude.com/docs/en/plugins/install#keep-plugins-updated).

## Development

Load your checkout for one session, from the repository's root:

```sh
claude --plugin-dir context-meter
```

Run the tests and the validator from the mod's folder:

```sh
claude plugin test
```

```sh
claude plugin validate .
```

Claude Code writes the type declarations for your version into `.claude-plugin/types/`; see
[get the types for your build](https://code.claude.com/docs/en/plugins/mods/create#get-the-types-for-your-build).

## License

[MIT](../LICENSE)
