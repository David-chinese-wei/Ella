// 电脑控制活动状态：供 /computer-control/activity 与主进程覆盖层（紫色光幕 + 顶部提示条）联动。
// 内置 computer_control 工具 / 原生 OpenSkydive act 执行期间为活跃；结束后保留一小段余量，
// 避免连续动作之间短暂闪烁。
let activeCount = 0
let lastActiveAt = 0
let lastAction = ''

const LINGER_MS = 2600

export function beginComputerControl(action = '') {
  activeCount += 1
  lastActiveAt = Date.now()
  if (action) lastAction = String(action)
}

export function endComputerControl(action = '') {
  activeCount = Math.max(0, activeCount - 1)
  lastActiveAt = Date.now()
  if (action) lastAction = String(action)
}

export function touchComputerControl(action = '') {
  lastActiveAt = Date.now()
  if (action) lastAction = String(action)
}

export function isComputerControlActive() {
  return activeCount > 0 || (Date.now() - lastActiveAt) < LINGER_MS
}

export function computerControlActivity() {
  return {
    active: isComputerControlActive(),
    action: lastAction,
    activeCount,
  }
}
