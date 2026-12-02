import { atom, read, update } from 'claude-code'
import type { CoreEngineInterface, Register, SessionContextUsage, TurnUsage } from 'claude-code'

import type { Fill, Step } from '../types'

type Level = 'quiet' | 'large' | 'high'

// Quality loss follows absolute length, so each threshold is a token count, capped at a share of the size at which
// auto-compaction runs so that small windows still warn before they compact. That size sits below the compaction
// window (https://code.claude.com/docs/en/model-config#context-window-and-auto-compaction), which /autocompact can
// set below the model's own.
const HINT = { tokens: 200_000, share: 0.5 }
const ACT = { tokens: 250_000, share: 0.6 }
const HIGH = { tokens: 400_000, share: 0.8 }

const HANDOFF = 'handoff'
const WINDOW_COMMANDS = ['autocompact', 'model']

// A prompt cache lasts five minutes or an hour: by default a helper's five minutes, and the main conversation's an
// hour only on a subscription within plan usage (https://code.claude.com/docs/en/prompt-caching#subagents-and-the-cache).
// Each response says which lifetime it wrote; the defaults stand in until one does. Past the lifetime, the next
// request re-sends the whole context uncached, which matters once the context is large.
const MINUTE = 60_000
const SHORT_CACHE = 5 * MINUTE
const LONG_CACHE = 60 * MINUTE
const COSTLY_TOKENS = 100_000

const SHAPE = { shape: 'step-2' }
const main = atom({ plugin: 'context-meter', key: 'main' } as const, null, SHAPE)
const compactionSize = atom({ plugin: 'context-meter', key: 'compactionSize' } as const, null, SHAPE)
const now = atom({ plugin: 'context-meter', key: 'now' } as const, 0)

const helper = { plugin: 'context-meter', key: 'helper' } as const

const limit = ({ tokens, share }: typeof HINT, size: number) => Math.min(tokens, share * size)

// The input side of the response, as the session's own context figure counts it.
const contextOf = (usage: TurnUsage) =>
  usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens

const cacheOf = (usage: TurnUsage, fallback: number) => {
  if ((usage.ephemeral_1h_input_tokens ?? 0) > 0) {
    return LONG_CACHE
  }

  return (usage.ephemeral_5m_input_tokens ?? 0) > 0 ? SHORT_CACHE : fallback
}

const toStep = (usage: TurnUsage, at: number, fallbackCache: number): Step => ({
  at,
  tokens: contextOf(usage),
  cacheMs: cacheOf(usage, fallbackCache),
})

const isPastCache = (step: Step, at: number) => at - step.at > step.cacheMs && step.tokens >= COSTLY_TOKENS

const formatIdle = (ms: number) => {
  const minutes = Math.floor(ms / MINUTE)

  if (minutes < 60) {
    return `${minutes} min`
  }

  return minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

const toFill = ({ tokens, window }: SessionContextUsage, compaction: number | null): Fill | null =>
  tokens === undefined ? null : { tokens, size: compaction ?? window }

const levelOf = ({ tokens, size }: Fill): Level =>
  tokens >= limit(HIGH, size) ? 'high' : tokens >= limit(HINT, size) ? 'large' : 'quiet'

const isActionable = ({ tokens, size }: Fill) => tokens >= limit(ACT, size)

const formatTokens = (tokens: number) => {
  if (tokens >= 999_500) {
    return `${Number((tokens / 1_000_000).toFixed(1))}M`
  }

  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens)
}

const describe = (current: Fill) => {
  const percent = Math.round((current.tokens / current.size) * 100)

  return `Context ${percent}%  ${formatTokens(current.tokens)} / ${formatTokens(current.size)}`
}

// The context figure beside the hint already says how much the next request re-sends.
const describeIdle = (step: Step, at: number) => `Idle ${formatIdle(at - step.at)}: cache expired`

// A summary breakdown is estimated locally. A failed read keeps the last known size.
const refreshCompactionSize = async ($: Pick<CoreEngineInterface, 'session' | 'state'>) => {
  try {
    const { context } = await $.session.usage({ breakdown: 'summary' })
    const size = context.breakdown?.autoCompactThreshold ?? context.breakdown?.rawMaxTokens ?? null

    await update($, compactionSize, () => size)
  } catch {
    // The band falls back to the model's window while no size is known.
  }
}

export const register: Register = (on, options) => {
  const refusesExpiredResumes = options.refuse_expired_resumes !== false

  // Redraws the band once a minute so the idle hint appears while nobody types.
  on('session.start', async ($, e, next) => {
    if (e.isInteractive) {
      $.clock.every(MINUTE, () => {
        $.clock
          .now()
          .then(at => update($, now, () => at))
          .catch(() => {
            // A missed tick only delays the redraw by a minute.
          })
      })
    }

    await refreshCompactionSize($)

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const { usage } = result

    if (usage !== null) {
      const at = await $.clock.now()

      if (e.agentId === undefined) {
        await Promise.all([
          update($, main, previous => toStep(usage, at, previous?.cacheMs ?? LONG_CACHE)),
          // Once per request keeps the breakdown out of every render.
          refreshCompactionSize($),
        ])
      } else {
        await update($, { ...helper, id: e.agentId }, previous => toStep(usage, at, previous?.cacheMs ?? SHORT_CACHE))
      }
    }

    return result
  })

  on('command.run', async ($, e, next) => {
    const result = await next(e)

    if (WINDOW_COMMANDS.includes(e.command)) {
      await refreshCompactionSize($)
    }

    return result
    // A failed refresh must not cost the command its result.
  }).catch((_, e, next) => next(e))

  // Refuses a model's resume (SendMessage) of a helper whose cache has expired with a large context. A resume the
  // person starts in the helper's transcript has no tool call and goes through. So does a teammate's wake, which
  // would otherwise leave it parked for good, and a fork's, whose context is mostly its parent's cached conversation.
  on('agent.spawn', async ($, e, next) => {
    if (!refusesExpiredResumes || e.resume === undefined || e.tool_use_id === '' || e.isTeammate === true || e.fork) {
      return next(e)
    }

    const [step, at] = await Promise.all([read($, { ...helper, id: e.resume.agentId }), $.clock.now()])

    if (step === undefined || !isPastCache(step, at)) {
      return next(e)
    }

    return {
      deny:
        `Not resumed: this helper has been idle ${formatIdle(at - step.at)} with about ` +
        `${formatTokens(step.tokens)} tokens of context, so its cache (kept ${formatIdle(step.cacheMs)}) has ` +
        "expired and a resume would re-send all of it. Start a fresh helper and give it the earlier helper's " +
        'findings file instead.',
    }
    // The refusal saves usage; a meter that fails must not block a resume.
  }).catch((_, e, next) => next(e))

  // Reads live usage on every render: session events can be passed on by earlier plugins without reaching this mod.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const { Box, Button, Text } = $.ui.resolve(e)
    const at = Math.max(...(await Promise.all([read($, now), $.clock.now()])))
    const viewed = e.props.view.agentId

    // Under a helper's transcript the next message goes to that helper, so the row is about its context.
    if (viewed !== undefined) {
      const step = await read($, { ...helper, id: viewed })

      if (step === undefined) {
        return next(e)
      }

      const isIdle =
        isPastCache(step, at) && (await $.agent.list()).find(({ id }) => id === viewed)?.status !== 'running'

      return (
        <Box gap={1}>
          <Text dimColor>{`Helper context ${formatTokens(step.tokens)}`}</Text>
          {isIdle && <Text color="warning">{describeIdle(step, at)}</Text>}
        </Box>
      )
    }

    const [{ context }, compaction, last] = await Promise.all([
      $.session.usage(),
      read($, compactionSize),
      read($, main),
    ])
    const current = toFill(context, compaction)

    if (current === null) {
      return next(e)
    }

    const level = levelOf(current)
    const idleHint = !e.props.isWorking && last !== null && isPastCache(last, at) ? describeIdle(last, at) : null

    // Fills without sending, so a focus can be added after the command.
    const fill = (label: string, command: string) => async () => {
      const { text } = await $.prompt.read()

      if (text.trim() !== '') {
        $.ui.toast(`Clear the prompt, then press ${label} again`)

        return
      }

      const { isFilled } = await $.prompt.fill({ text: command, mode: 'replace' })

      if (!isFilled) {
        $.ui.toast(`Type ${command} to continue`)
      }
    }

    const isActionableNow = isActionable(current)
    const hasHandoff = isActionableNow && (await $.command.list()).some(({ name }) => name === HANDOFF)

    return (
      <Box gap={1}>
        <Text
          dimColor={level === 'quiet'}
          color={level === 'high' ? 'error' : level === 'large' ? 'warning' : undefined}
        >
          {describe(current)}
        </Text>
        {idleHint !== null && <Text color="warning">{idleHint}</Text>}
        {hasHandoff && <Button key="handoff" label="Handoff" onPress={fill('Handoff', `/${HANDOFF}`)} />}
        {isActionableNow && <Button key="compact" label="Compact" onPress={fill('Compact', '/compact')} />}
      </Box>
    )
  })
}
