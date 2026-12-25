// Ella 开源交付版：不内置任何第三方 API Key。
// 保留接口以兼容主进程调用；不做任何密钥注入，也不修改用户配置。
'use strict'

const BUILTIN_KEYS = Object.freeze({})

function isBundledKeysBuild() {
  return false
}

function seedBundledKeys() {
  return { seeded: false, reason: 'open-source-no-bundled-keys' }
}

module.exports = { seedBundledKeys, isBundledKeysBuild, BUILTIN_KEYS }
