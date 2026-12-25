// Stable executable entry for Electron and scripts/start.mjs.
// The composition root is the only layer that wires Runtime to App transports.
import { createAgentRuntime } from './runtime/agent-host.js'
import { startApplication } from './app/interfaces.js'
import { bootstrapFusionDefaults } from './fusion/bootstrap.js'

export { buildToolContext } from './runtime/agent-host.js'

function reportStartupProgress(id, status, detail, message) {
  try {
    const reporter = globalThis.ellaStartupProgress
    if (typeof reporter === 'function') reporter({ id, status, detail, message })
  } catch {}
}

// 融合版：仅在首次启动（无人格配置）时播种默认人格 ELLA，不覆盖用户选择。
bootstrapFusionDefaults()

const runtime = await createAgentRuntime({ reportStartupProgress })
await startApplication({ runtime, reportStartupProgress })
