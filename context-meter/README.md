# Context meter

A [mod](https://code.claude.com/docs/en/plugins/mods/overview) for Claude Code that adds a row above the prompt showing
how full your context is.

![The row above the prompt, highlighted as a warning: Context 71%, 260k / 367k, Idle 1 h 5 min: cache expired, and a Compact button](images/row-idle.png)

- **See auto-compaction coming.** The row measures your context against the point where Claude Code compacts it, and
  offers a button once you get close, so you can compact at a moment that suits you.
- **Know when a message will be expensive.** After a long pause the prompt cache expires, and your next message sends
  the whole context again at full price. The row tells you when that is the case.
- **Keep Claude from waking large subagents.** The mod refuses Claude's attempt to resume a subagent whose cache has
  expired, for the same reason.

## Requirements

- Claude Code 2.1.326 or later. Run `claude --version` to check. The Claude Desktop app has its own copy of Claude Code:
  enter `/status` in the Code tab and read the **Claude Code** row.
- A terminal session, the Code tab of the Desktop app, or the VS Code extension. WSL and SSH sessions in the Desktop app
  don't load the mod; see [where mods run](https://code.claude.com/docs/en/plugins/mods/overview#where-mods-run).

## Install

Run this in your shell:

```sh
claude plugin install context-meter --marketplace sanderbongers/claude-code-plugins
```

Then start a new Claude Code session, or run `/reload-plugins` in an open one.

There are two other ways to install it:

- In a terminal session, enter `/plugin install context-meter --marketplace sanderbongers/claude-code-plugins`.
- In the Claude Desktop app, click **+** next to the prompt box, choose **Plugins**, add the marketplace
  `sanderbongers/claude-code-plugins`, then add the plugin.

Like every mod, this one runs with your permissions and isn't sandboxed. It reads your session's token usage, draws the
row and refuses the subagent resumes described below. It doesn't read files or make network requests. All of it is in
[hooks/register.tsx](hooks/register.tsx).

## Usage

### Context usage

`Context 71%  260k / 367k` means your context holds 260k tokens, which is 71% of the 367k at which auto-compaction runs.
That limit follows your `/autocompact` and `/model` settings. With auto-compaction off, the row measures against the
model's context window instead.

While the context is small, the row is dimmed:

![The dimmed row above the prompt: Context 12%, 45k / 367k](images/row-quiet.png)

The row changes as the context grows. Each step starts at a token count or a percentage, whichever comes first:

| Context             | What changes                        |
| ------------------- | ----------------------------------- |
| 200k tokens, or 50% | The row is highlighted as a warning |
| 250k tokens, or 60% | The **Compact** button appears      |
| 400k tokens, or 80% | The row is highlighted as an error  |

**Compact** puts `/compact` in the prompt without sending it, so you can add what the summary should focus on. If you
have already typed something, the button asks you to clear the prompt first.

If you have a command or skill named `handoff`, a **Handoff** button appears next to **Compact** and puts `/handoff` in
the prompt in the same way.

![The row with a Handoff button next to the Compact button](images/row-handoff.png)

### Idle hint

Claude Code [caches your conversation](https://code.claude.com/docs/en/prompt-caching), so each message pays full price
only for what is new. The cache lasts five minutes or an hour after your last request, depending on your plan and usage.
Once it has expired and the context holds 100k tokens or more, the row adds:

```text
Idle 1 h 5 min: cache expired
```

Your next message then sends the whole context, the amount shown at the start of the row, at full price. That is a good
moment to compact or to continue in a new chat.

### Subagents

While you view a subagent's transcript, the row is about that subagent: `Helper context 120k`, with the same idle hint.

When Claude tries to resume a subagent that holds 100k tokens or more and whose cache has expired, the mod refuses and
tells Claude to start a new subagent with the earlier one's findings. You can still resume a subagent yourself from its
transcript. [Agent team](https://code.claude.com/docs/en/agent-teams) teammates and forked subagents aren't refused.

To turn the refusal off, set **Refuse expired subagent resumes** to off when you install the mod, or later in `/config`.

## Update

1. Fetch the latest version of the marketplace:

   ```sh
   claude plugin marketplace update sanderbongers
   ```

2. Update the mod:

   ```sh
   claude plugin update context-meter@sanderbongers
   ```

3. Restart Claude Code.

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
