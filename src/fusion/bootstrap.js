// 融合版启动种子：在 Runtime 创建前把默认人格（ELLA）写入 DB。
// 设计约束：
//  1) 只在 active_persona 从未设置过时播种，绝不覆盖用户已保存的人格/名字/自述；
//  2) 任何异常都吞掉并告警，保证不影响Ella原生启动链路；
//  3) 与 Key 内置策略一致——默认值可覆盖、覆盖后永不丢。
import { getConfig, setConfig } from '../db.js'
import { personaConfig, DEFAULT_PERSONA } from './personas.js'
import { seedBundledKeys } from './keys.js'

export function bootstrapFusionDefaults() {
  // 带 Key 版：首次启动植入五 Key（决策7-B）。必须在人格种子前，且同步执行。
  try { seedBundledKeys() } catch (e) { console.warn('[fusion] key seed skipped:', e?.message) }
  try {
    // 已有人格选择（含用户手动切到贾维斯）→ 完全不碰。
    const active = getConfig('active_persona')
    if (active) return { seeded: false, reason: 'already-configured', active }

    const cfg = personaConfig(DEFAULT_PERSONA)
    for (const [key, value] of Object.entries(cfg)) {
      // 逐项 ifBlank 语义：已有非空值不覆盖（保护老用户的 agent_name/persona）。
      const existing = getConfig(key)
      if (existing && String(existing).trim()) continue
      setConfig(key, value)
    }
    return { seeded: true, active: cfg.active_persona }
  } catch (error) {
    console.warn('[fusion] bootstrap defaults failed:', error?.message || error)
    return { seeded: false, reason: 'error', error: String(error?.message || error) }
  }
}
