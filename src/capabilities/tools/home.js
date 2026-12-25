// 米家智能家居工具执行层：包装 src/mijia.js 的云端 API，供 executor 的 mijia 工具调用。
import { getLoginStatus, listDevices, getProp, setProp } from '../../mijia.js'

export async function execMijia(args = {}) {
  const action = String(args.action || 'status').trim().toLowerCase()
  try {
    if (action === 'status') {
      const status = getLoginStatus()
      return JSON.stringify({ ok: true, tool: 'mijia', action, ...status })
    }
    if (action === 'devices' || action === 'list' || action === 'list_devices') {
      const devices = await listDevices()
      return JSON.stringify({
        ok: true,
        tool: 'mijia',
        action: 'devices',
        count: devices.length,
        devices: devices.map(d => ({ did: d.did, name: d.name, model: d.model, online: d.online, siid: d.siid, piid: d.piid })),
      })
    }
    if (action === 'get') {
      if (!args.did) return JSON.stringify({ ok: false, tool: 'mijia', action, error: '缺少 did，请先调用 action=devices 获取设备列表' })
      const res = await getProp({ did: String(args.did), siid: Number(args.siid) || 2, piid: Number(args.piid) || 1 })
      return JSON.stringify({ ok: true, tool: 'mijia', action, did: args.did, result: res })
    }
    if (action === 'set') {
      if (!args.did) return JSON.stringify({ ok: false, tool: 'mijia', action, error: '缺少 did，请先调用 action=devices 获取设备列表' })
      if (args.value === undefined || args.value === null) return JSON.stringify({ ok: false, tool: 'mijia', action, error: '缺少 value（开关用 true/false）' })
      let value = args.value
      if (typeof value === 'string') {
        if (/^(true|on|开|打开)$/i.test(value.trim())) value = true
        else if (/^(false|off|关|关闭)$/i.test(value.trim())) value = false
        else if (value.trim() !== '' && !Number.isNaN(Number(value))) value = Number(value)
      }
      const res = await setProp({ did: String(args.did), siid: Number(args.siid) || 2, piid: Number(args.piid) || 1, value })
      return JSON.stringify({ ok: true, tool: 'mijia', action, did: args.did, value, result: res })
    }
    return JSON.stringify({ ok: false, tool: 'mijia', action, error: `未知 action: ${action}` })
  } catch (error) {
    const msg = String(error?.message || error || '米家操作失败')
    const needLogin = /未登录|登录|serviceToken|auth/i.test(msg)
    return JSON.stringify({
      ok: false,
      tool: 'mijia',
      action,
      error: msg.slice(0, 300),
      hint: needLogin ? '请先在「设置 → 米家智能家居」扫码登录，再重试。' : undefined,
    })
  }
}
