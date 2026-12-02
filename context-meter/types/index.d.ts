// How full the context is, against the size at which auto-compaction runs.
export type Fill = { tokens: number; size: number }

// The last model request of one loop: when it ended, how large its context was and how long its cache lasts.
export type Step = { at: number; tokens: number; cacheMs: number }

declare module 'claude-code' {
  interface PluginState {
    'context-meter': {
      main: Shaped<Step | null>
      helper: StateFamily<Step>
      compactionSize: Shaped<number | null>
      now: number
    }
  }
}
