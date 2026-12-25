// 融合版：AI 可编排的贾维斯粒子云工具（决策3修正——左栏粒子云可操作，贾维斯能力保留）。
// 工具执行时通过 emitEvent('jarvis_particle') → SSE → 前端 app.js handle →
// dispatch CustomEvent('ella:particle') → jarvis-orb-bridge → postMessage → iframe embed.js。
import { emitEvent } from '../runtime/events.js'

export const PARTICLE_SHAPES = [
  'sphere', 'ring', 'helix', 'torus', 'cone', 'heart',
  'helixDna', 'galaxy', 'cube', 'rocket', 'text', 'clock', 'music',
]

export const particleSchemas = {
  particle_control: {
    type: 'function',
    function: {
      name: 'particle_control',
      description:
        '控制贾维斯粒子云的造型、显示与颜色。当用户要求切换粒子造型（球体/星环/螺旋/环形/圆锥/爱心/DNA/星系/立方/火箭/文字/时钟/音乐）、改变粒子云颜色或恢复默认粒子云时调用。shape 用英文标识；color 可指定任意颜色；reset 恢复常驻粒子云。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['shape', 'reset', 'color'],
            description: 'shape=切换造型；color=改变粒子云颜色；reset=恢复默认常驻粒子云与默认配色',
          },
          shape: {
            type: 'string',
            enum: PARTICLE_SHAPES,
            description: '要切换的造型标识（action=shape 时必填）',
          },
          text: {
            type: 'string',
            description: 'shape=text 时要显示的文字原文（如"欢迎回家"）。中文/英文/多语言均可，粒子会按字形采样排布；不填则默认显示 JARVIS。',
          },
          phrase: {
            type: 'string',
            description: '内置文案键，等价于 text。可选：welcome=欢迎回家, standby=随时待命, hello=你好, bye=再见, jarvis=JARVIS, thinking=思考中, love=I ♥ U。也可直接传中文文案。',
          },
          color: {
            type: 'string',
            description: 'action=color 时的目标颜色。支持中文色名（红/蓝/绿/金/紫/粉/青/橙/白/银等）、英文色名（red/blue/gold/...）、任意十六进制（#RRGGBB 或 RRGGBB）、混合色（用 + 或 、 或 和 分隔，如「蓝+金」「红、紫」，沿丝带渐变）、彩虹（rainbow）、恢复默认（default/默认/留空）。',
          },
          reason: { type: 'string', description: '简要说明为何切换' },
        },
        required: ['action'],
      },
    },
  },
}

export function execParticleControl(args = {}) {
  const action = args.action === 'reset' ? 'reset' : (args.action === 'color' ? 'color' : 'shape')
  let shape = String(args.shape || '').trim()
  // 中文口语映射
  const alias = {
    '球体': 'sphere', '球': 'sphere', '默认球状': 'sphere', '球状': 'sphere',
    '星环': 'ring', '环': 'ring', '圆环': 'ring',
    '螺旋': 'helix', 'dna': 'helixDna', '双螺旋': 'helixDna',
    '环形': 'torus', '甜甜圈': 'torus', '圆锥': 'cone',
    '爱心': 'heart', '心形': 'heart', '心': 'heart',
    '星系': 'galaxy', '银河': 'galaxy', '立方': 'cube', '方块': 'cube',
    '火箭': 'rocket', '文字': 'text', '时钟': 'clock', '音乐': 'music',
  }
  shape = alias[shape] || shape
  if (action === 'shape' && !PARTICLE_SHAPES.includes(shape)) {
    // 未指定或无法识别 → 回退 sphere，保证一定能执行
    shape = 'sphere'
  }
  // color：优先取 color 字段；也容忍 AI 把颜色塞进 shape/text 的情况
  const color = action === 'color'
    ? String(args.color || args.shape || args.text || '').trim()
    : ''
  const payload = {
    action,
    shape: action === 'shape' ? shape : '',
    text: String(args.text || ''),
    phrase: String(args.phrase || ''),
    color,
    reason: String(args.reason || ''),
  }
  emitEvent('jarvis_particle', payload)
  emitEvent('action', {
    tool: 'particle_control',
    summary: action === 'reset' ? '恢复默认粒子云' : (action === 'color' ? `粒子云颜色设为 ${color || '默认'}` : `切换粒子云造型为 ${shape}`),
    detail: payload.reason,
  })
  // 注意：executor 约定所有 handler 返回字符串（llm.js 会对 result 调 .slice()）。
  const shownText = payload.text || payload.phrase || ''
  const message = action === 'reset' ? '已恢复默认粒子云'
    : (action === 'color' ? `粒子云颜色已设为 ${color || '默认'}`
      : (shape === 'text' && shownText ? `粒子云已显示文字「${shownText}」` : `粒子云造型已切换为 ${shape}`))
  return JSON.stringify({
    ok: true,
    action,
    shape: payload.shape,
    color: action === 'color' ? (color || 'default') : undefined,
    text: shownText || undefined,
    message,
  }, null, 2)
}
