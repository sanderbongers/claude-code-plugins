import { expect, mock, test } from 'claude-code/testing'
import type { SessionContextBreakdown, TurnStepInput } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const MINUTE = 60_000
const USAGE = {
  input_tokens: 10,
  output_tokens: 500,
  cache_read_input_tokens: 300_000,
  cache_creation_input_tokens: 2_000,
  model: 'claude-opus-5-5',
}

const step = async ($: Engine, input: Partial<TurnStepInput>) => {
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 10, ...input })
  for await (const _ of stream) {
    // Drain the stream so the result settles.
  }

  return stream.result
}

// The band's figure is the input side of the last response, without its 500 output tokens.
const answerSteps = (on: On, sizes: Partial<SessionContextBreakdown> = { rawMaxTokens: 1_000_000 }) => {
  on('turn.step', async function* (_, e) {
    const usage =
      e.agentId === 'hour' ? { ...USAGE, ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 2_000 } : USAGE

    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  const breakdown = sizes as SessionContextBreakdown
  const usage = { startedAt: 0, rateLimits: [], context: { tokens: 302_010, window: 1_000_000, breakdown } }
  on('session.usage', () => ({ value: usage }))
}

const answerPrompt = (on: On, draft: string, commands: string[], isFilled = true) => {
  const filled: string[] = []
  const toasts: string[] = []
  on('command.list', () => ({ value: commands.map(name => ({ name, description: '', source: 'user' })) }))
  on('prompt.read', () => ({ value: { text: draft, cursor: 0 } }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })

  return { filled, toasts }
}

const BAND = {
  plugin: 'context-meter',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 0 },
    view: {},
  },
} as const

type BandProps = { isWorking?: boolean; view?: { agentId?: string } }

const mountBand = ($: Engine, surface: 'terminal' | 'desktop', props: BandProps = {}) =>
  $.ui.mount({ ...BAND, props: { ...BAND.props, ...props }, surface })

test('the band shows the idle hint after an hour without a request', async ($, on) => {
  const clock = mock.clock(on)
  answerSteps(on)
  answerPrompt(on, '', [])
  await step($, {})

  for (const surface of ['terminal', 'desktop'] as const) {
    const fresh = await mountBand($, surface)
    expect(await fresh.find({ type: 'Text', text: /Idle/ })).toBe(undefined)
    await fresh.unmount()
  }

  await clock.advance(61 * MINUTE)

  for (const surface of ['terminal', 'desktop'] as const) {
    const idle = await mountBand($, surface)
    expect((await idle.find({ type: 'Text', text: /Idle/ }))?.text).toBe(
      'Idle 1 h 1 min: the next message re-sends about 302k uncached',
    )
    await idle.unmount()
  }
})

test('a helper resumed by a tool call after its cache expired is refused', async ($, on) => {
  const clock = mock.clock(on)
  answerSteps(on)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  await step($, { agentId: 'a1' })

  const resume = { prompt: 'continue', resume: { agentId: 'a1' }, tool_use_id: 'toolu_1' }
  const soon = await $.agent.spawn(resume as never)
  expect(soon.deny).toBe(undefined)

  await clock.advance(6 * MINUTE)
  const late = await $.agent.spawn(resume as never)
  expect(late.deny).toMatch(/Not resumed: this helper has been idle 6 min with about 302k tokens/)

  for (const allowed of [{ tool_use_id: '' }, { isTeammate: true }, { fork: true }]) {
    const passed = await $.agent.spawn({ ...resume, ...allowed } as never)
    expect(passed.deny).toBe(undefined)
  }
})

test(
  'with the refusal switched off an expired helper is resumed',
  { options: { refuse_expired_resumes: false } },
  async ($, on) => {
    const clock = mock.clock(on)
    answerSteps(on)
    on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
    await step($, { agentId: 'a1' })
    await clock.advance(6 * MINUTE)

    const resume = { prompt: 'continue', resume: { agentId: 'a1' }, tool_use_id: 'toolu_1' }
    expect((await $.agent.spawn(resume as never)).deny).toBe(undefined)
  },
)

test('a helper whose responses wrote an hour-long cache is resumed after six minutes', async ($, on) => {
  const clock = mock.clock(on)
  answerSteps(on)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'hour' }))
  await step($, { agentId: 'hour' })
  await clock.advance(6 * MINUTE)

  const resume = { prompt: 'continue', resume: { agentId: 'hour' }, tool_use_id: 'toolu_1' }
  expect((await $.agent.spawn(resume as never)).deny).toBe(undefined)

  await clock.advance(60 * MINUTE)
  expect((await $.agent.spawn(resume as never)).deny).toMatch(/its cache \(kept 1 h\) has expired/)
})

test('a band already drawn gains the idle hint while nobody types', async ($, on) => {
  const clock = mock.clock(on)
  answerSteps(on)
  answerPrompt(on, '', [])
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, {})

  const band = await mountBand($, 'terminal')
  expect(await band.find({ type: 'Text', text: /Idle/ })).toBe(undefined)

  await clock.advance(61 * MINUTE)
  expect((await band.find({ type: 'Text', text: /Idle/ }))?.text).toMatch(/^Idle 1 h 1 min/)
  await band.unmount()

  const working = await mountBand($, 'terminal', { isWorking: true })
  expect(await working.find({ type: 'Text', text: /Idle/ })).toBe(undefined)
  await working.unmount()
})

test("under a helper's transcript the band is about that helper", async ($, on) => {
  const clock = mock.clock(on)
  answerSteps(on)
  answerPrompt(on, '', ['compact', 'handoff'])
  let status = 'idle'
  on('agent.list', () => ({ value: [{ id: 'a1', status }] as never }))
  await step($, { agentId: 'a1' })
  await clock.advance(6 * MINUTE)

  const band = await mountBand($, 'desktop', { view: { agentId: 'a1' } })
  const texts = (await band.findAll({ type: 'Text' })).map(text => text.text)
  expect(texts).toEqual(['Helper context 302k', 'Idle 6 min: the next message re-sends about 302k uncached'])
  expect(await band.findAll({ type: 'Button' })).toEqual([])
  await band.unmount()

  status = 'running'
  const running = await mountBand($, 'desktop', { view: { agentId: 'a1' } })
  expect(await running.find({ type: 'Text', text: /Idle/ })).toBe(undefined)
  await running.unmount()
})

test('the band offers a handoff before compaction where the handoff skill exists', async ($, on) => {
  mock.clock(on)
  answerSteps(on)
  const { filled } = answerPrompt(on, '', ['compact', 'handoff'])

  const band = await mountBand($, 'desktop')
  const labels = (await band.findAll({ type: 'Button' })).map(button => button.props.label)
  expect(labels).toEqual(['Handoff', 'Compact'])

  await band.press({ key: 'handoff' })
  expect(filled).toEqual(['/handoff'])
  await band.unmount()
})

test('without the handoff skill only Compact shows, and a typed draft is kept', async ($, on) => {
  mock.clock(on)
  answerSteps(on)
  const { filled, toasts } = answerPrompt(on, 'half a message', ['compact', 'design:design-handoff'])

  const band = await mountBand($, 'desktop')
  const labels = (await band.findAll({ type: 'Button' })).map(button => button.props.label)
  expect(labels).toEqual(['Compact'])

  await band.press({ key: 'compact' })
  expect(filled).toEqual([])
  expect(toasts).toEqual(['Clear the prompt, then press Compact again'])
  await band.unmount()
})

test('a button says what to type where the prompt cannot be filled', async ($, on) => {
  mock.clock(on)
  answerSteps(on)
  const { toasts } = answerPrompt(on, '', ['compact'], false)

  const band = await mountBand($, 'desktop')
  await band.press({ key: 'compact' })
  expect(toasts).toEqual(['Type /compact to continue'])
  await band.unmount()
})

test('the band measures against the size at which auto-compaction runs', async ($, on) => {
  mock.clock(on)
  answerSteps(on, { rawMaxTokens: 383_000, autoCompactThreshold: 350_000 })
  answerPrompt(on, '', [])

  const before = await mountBand($, 'desktop')
  expect((await before.find({ type: 'Text', text: /Context/ }))?.props.color).toBe('warning')
  await before.unmount()

  await step($, {})

  const after = await mountBand($, 'desktop')
  const meter = await after.find({ type: 'Text', text: /Context/ })
  expect(meter?.text).toBe('Context 86%  302k / 350k')
  expect(meter?.props.color).toBe('error')
  await after.unmount()
})
