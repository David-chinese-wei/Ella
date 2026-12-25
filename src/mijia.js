/* ===========================================================================
 * 米家（小米智能家居）云端接入 · 从手机端 MiCloud.kt 移植
 * ---------------------------------------------------------------------------
 * 提供：二维码登录（serviceToken）、家庭设备列表、MIoT 属性读写。
 * 协议要点（以手机端现行源码为准，sid=xiaomiio）：
 *  - 登录：serviceLogin → loginUrl → 长轮询 → location 回调（共享 cookieJar）
 *  - 家庭接口：RC4-drop1024 + SHA1 签名，header MIHOME_UA
 *  - 控制接口：明文 HMAC-SHA256 签名，Cookie 带 serviceToken
 * 所有算法用 Node 内置 crypto 实现，无额外依赖。
 * =========================================================================== */

import crypto from 'crypto'
import fs from 'fs'
import { paths } from './paths.js'

const UA = 'Android;6.2.7;Android12;zh_CN;Xiaomi'
const MIHOME_UA = 'MIHOME/6.2.7 (com.xiaomi.mihome;build:6.2.7;Android:12;)'
const SID = 'xiaomiio'

// ── 工具 ──────────────────────────────────────────────────────────────────
const b64 = (buf) => Buffer.from(buf).toString('base64')
const unb64 = (s) => Buffer.from(String(s || ''), 'base64')
const sha1 = (s) => crypto.createHash('sha1').update(s).digest()
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest()
const md5hex = (buf) => crypto.createHash('md5').update(buf).digest('hex')
const randStr = (n, chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ') => {
  let out = ''
  for (let i = 0; i < n; i++) out += chars[crypto.randomInt(chars.length)]
  return out
}

function rc4(key, data) {
  const S = new Uint8Array(256)
  for (let i = 0; i < 256; i++) S[i] = i
  let j = 0
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xff
    const t = S[i]; S[i] = S[j]; S[j] = t
  }
  let i = 0; j = 0
  const out = Buffer.alloc(data.length)
  for (let n = 0; n < data.length; n++) {
    i = (i + 1) & 0xff
    j = (j + S[i]) & 0xff
    const t = S[i]; S[i] = S[j]; S[j] = t
    out[n] = data[n] ^ S[(S[i] + S[j]) & 0xff]
  }
  return out
}
function rc4Drop1024(key, data) {
  const drop = rc4(key, Buffer.alloc(1024))
  void drop
  // 标准做法：初始化后先空转 1024 字节再处理数据。等价于下面重新实现：
  const S = new Uint8Array(256)
  for (let i = 0; i < 256; i++) S[i] = i
  let j = 0
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xff
    const t = S[i]; S[i] = S[j]; S[j] = t
  }
  let x = 0; let y = 0
  for (let n = 0; n < 1024; n++) {
    x = (x + 1) & 0xff
    y = (y + S[x]) & 0xff
    const t = S[x]; S[x] = S[y]; S[y] = t
  }
  const out = Buffer.alloc(data.length)
  for (let n = 0; n < data.length; n++) {
    x = (x + 1) & 0xff
    y = (y + S[x]) & 0xff
    const t = S[x]; S[x] = S[y]; S[y] = t
    out[n] = data[n] ^ S[(S[x] + S[y]) & 0xff]
  }
  return out
}

/** 简易 cookieJar：按 name 存，随请求附带 */
class CookieJar {
  constructor() { this.store = new Map() }
  setFromHeaders(headers) {
    const raw = headers.getSetCookie?.() || (headers.get('set-cookie') ? [headers.get('set-cookie')] : [])
    for (const line of raw) {
      const m = String(line).match(/^\s*([^=;]+)=([^;]*)/)
      if (!m) continue
      const name = m[1].trim(); const value = m[2]
      if (value === '' || /expires=Thu, 01 Jan 1970/i.test(line)) this.store.delete(name)
      else this.store.set(name, value)
    }
  }
  header() {
    return [...this.store.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }
  get(name) { return this.store.get(name) || '' }
  seedDevice(deviceId) {
    this.store.set('deviceId', deviceId)
    this.store.set('sdkVersion', '3.4.1')
  }
}

// ── 凭证持久化 ────────────────────────────────────────────────────────────
function emptyAuth() {
  return { ua: UA, deviceId: '', pass_o: '', userId: '', ssecurity: '', serviceToken: '', expireTime: 0 }
}
function validAuth(a) {
  return !!(a && a.ssecurity && a.serviceToken && a.userId && a.deviceId)
}
export function loadAuth() {
  try {
    const a = JSON.parse(fs.readFileSync(paths.mijiaAuthFile, 'utf8'))
    return { ...emptyAuth(), ...a }
  } catch { return emptyAuth() }
}
function saveAuth(a) {
  fs.writeFileSync(paths.mijiaAuthFile, JSON.stringify(a, null, 2), { mode: 0o600 })
}
export function clearAuth() {
  try { fs.unlinkSync(paths.mijiaAuthFile) } catch {}
}
export function getLoginStatus() {
  const a = loadAuth()
  return { loggedIn: validAuth(a) && a.expireTime > Date.now(), userId: a.userId ? String(a.userId).slice(0, 4) + '****' : '', expireTime: a.expireTime }
}

// ── 二维码登录 ────────────────────────────────────────────────────────────
// 全局仅保留一份进行中的登录会话（长轮询在 waitForScan 里做）
let pendingSession = null

function parseServiceRet(text) {
  let body = String(text || '').trim()
  const prefix = '&&&START&&&'
  if (body.startsWith(prefix)) body = body.slice(prefix.length)
  try { return JSON.parse(body) } catch { return {} }
}

/**
 * 开始登录：返回二维码内容（loginUrl，前端用 qrcode 生成图片）和 lp 地址。
 * forceNew=true 时换新 deviceId 并清空旧凭证。
 */
export async function beginLogin({ forceNew = false } = {}) {
  let auth = loadAuth()
  if (forceNew || !auth.deviceId) {
    auth = { ...emptyAuth(), deviceId: randStr(16) }
    try { fs.unlinkSync(paths.mijiaAuthFile) } catch {}
  }
  const jar = new CookieJar()
  jar.seedDevice(auth.deviceId)
  const headers = {
    'User-Agent': UA,
    'Accept': '*/*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'Cookie': jar.header(),
  }

  // ① serviceLogin
  const r1 = await fetch(`https://account.xiaomi.com/pass/serviceLogin?sid=${SID}&_json=true`, { headers })
  const j1 = parseServiceRet(await r1.text())
  jar.setFromHeaders(r1.headers)
  if (!j1.location || !j1._sign) throw new Error('serviceLogin 失败：未返回 location/_sign')

  // ② 已有凭证免扫码：用 serviceToken 访问 location，返回 ok 则已登录
  if (!forceNew && validAuth(auth)) {
    try {
      const r = await fetch(j1.location, {
        headers: { ...headers, 'Cookie': `PassportDeviceId=${auth.deviceId};userId=${auth.userId};serviceToken=${auth.serviceToken}` },
      })
      const t = await r.text()
      if (r.status === 200 && String(t).trim() === 'ok') {
        saveAuth({ ...auth, expireTime: Date.now() + 30 * 86400000 })
        return { alreadyLoggedIn: true, status: getLoginStatus() }
      }
    } catch {}
  }

  // ③ loginUrl：拿二维码内容 + lp
  const params = new URLSearchParams({
    _qrsize: '240', qs: String(j1.qs || ''), bizDeviceType: '', callback: String(j1.callback || ''),
    _json: 'true', theme: '', sid: SID, needTheme: 'false', showActiveX: 'false',
    serviceParam: String(j1.serviceParam || ''), _local: 'zh_CN', _sign: String(j1._sign || ''),
    _dc: String(Date.now()),
  })
  const r2 = await fetch(`https://account.xiaomi.com/longPolling/loginUrl?${params}`, {
    headers: { ...headers, 'Cookie': jar.header() },
  })
  const j2 = parseServiceRet(await r2.text())
  jar.setFromHeaders(r2.headers)
  if (j2.code !== 0 || !j2.lp) throw new Error(`loginUrl 失败：code=${j2.code}`)

  pendingSession = { auth, jar, locationBase: j1.location, lp: j2.lp, loginUrl: j2.loginUrl, qrUrl: j2.qr || '' }
  return {
    alreadyLoggedIn: false,
    loginUrl: j2.loginUrl,   // 二维码内容，前端本地生成二维码
    qrUrl: j2.qr || '',      // 远程图片直链（兜底）
  }
}

/**
 * 等待扫码：对 lp 发一次长轮询 GET，成功后回调 location 拿 serviceToken。
 * 前端可每 2 秒轮询本接口 /mijia/poll；未扫码时后端保持长连接，超时返回 pending。
 */
export async function waitForScan({ timeoutMs = 95000 } = {}) {
  const s = pendingSession
  if (!s) return { status: 'expired', message: '登录会话已过期，请重新获取二维码' }

  try {
    const headers = {
      'User-Agent': UA, 'Accept': '*/*',
      'Cookie': s.jar.header(), 'Connection': 'keep-alive',
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let lpResp
    try {
      lpResp = await fetch(s.lp, { headers, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
    const j3 = parseServiceRet(await lpResp.text())
    s.jar.setFromHeaders(lpResp.headers)
    if (j3.code !== 0 || !j3.location) return { status: 'pending' }

    // 回调 location，读取 body 触发 Set-Cookie，从 jar 取 serviceToken
    const r4 = await fetch(j3.location, {
      headers: { 'User-Agent': UA, 'Accept': '*/*' },
      redirect: 'follow',
    })
    await r4.text()
    s.jar.setFromHeaders(r4.headers)
    const st = s.jar.get('serviceToken')
    if (!st) return { status: 'pending', message: '未获取到 serviceToken，请用米家 App 扫码后重试' }

    const auth = {
      ...s.auth,
      userId: String(j3.userId || ''),
      ssecurity: String(j3.ssecurity || ''),
      serviceToken: st,
      expireTime: Date.now() + 30 * 86400000,
    }
    if (!validAuth(auth)) return { status: 'pending', message: '凭证不完整，请重试' }
    saveAuth(auth)
    pendingSession = null
    return { status: 'ok', status_info: getLoginStatus() }
  } catch (e) {
    if (e?.name === 'AbortError') return { status: 'pending' }
    return { status: 'error', message: e?.message || '轮询失败' }
  }
}

// ── 家庭接口签名（RC4） ──────────────────────────────────────────────────
function signedNonce(auth, nonce) {
  return b64(sha256(Buffer.concat([unb64(auth.ssecurity), unb64(nonce)])))
}

async function miHomeRequest(auth, uri, dataObj) {
  const data = JSON.stringify(dataObj)
  const pathOnly = uri.startsWith('/') ? uri.slice(1) : uri
  const nonce = b64(Buffer.concat([crypto.randomBytes(8), (() => {
    const b = Buffer.alloc(4); b.writeUInt32BE(Math.floor(Date.now() / 60000)); return b
  })()]))
  const signed = signedNonce(auth, nonce)
  const key = unb64(signed)

  const enc = {}
  const dataEnc = b64(rc4Drop1024(key, Buffer.from(data, 'utf8')))
  enc.data = dataEnc
  const hashSrc = `POST&${pathOnly}&data=${data}&${signed}`
  enc.rc4_hash__ = b64(sha1(hashSrc))
  // 逐字段加密（这里只有 data / rc4_hash__）
  const encFields = []
  for (const [k, v] of Object.entries(enc)) {
    encFields.push(`${k}=${b64(rc4Drop1024(key, Buffer.from(String(v), 'utf8')))}`)
  }
  const sigSrc = `POST&${pathOnly}&${encFields.join('&')}&${signed}`
  enc.signature = b64(sha1(sigSrc))
  enc.ssecurity = auth.ssecurity
  enc._nonce = nonce

  const form = new URLSearchParams(enc).toString()
  const resp = await fetch(`https://api.io.mi.com/app${uri}`, {
    method: 'POST',
    headers: {
      'User-Agent': MIHOME_UA,
      'MIHOT-ENCRYPT-ALGORITHM': 'ENCRYPT-RC4',
      'MIHOME-ENCRYPT-ALGORITHM': 'ENCRYPT-RC4',
      'Accept-Encoding': 'identity',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Cookie': `PassportDeviceId=${auth.deviceId};userId=${auth.userId};serviceToken=${auth.serviceToken}`,
    },
    body: form,
  })
  const raw = await resp.text()
  try {
    const dec = rc4Drop1024(key, unb64(raw))
    return JSON.parse(dec.toString('utf8'))
  } catch {
    try { return JSON.parse(raw) } catch { return { code: -1, raw } }
  }
}

/** 获取家庭设备列表（合并所有家庭） */
export async function listDevices() {
  const auth = loadAuth()
  if (!validAuth(auth)) throw new Error('未登录米家，请先扫码')

  const home = await miHomeRequest(auth, '/v2/homeroom/gethome', { fg: true, fetch_share: true, fetch_share_dev: true, limit: 300, app_ver: 7 })
  const homes = home?.result?.homelist || []
  const devices = []
  for (const h of homes) {
    const hid = h.id; const owner = h.owner || auth.userId
    const list = await miHomeRequest(auth, '/v2/home/home_device_list', {
      home_owner: owner, home_id: hid, limit: 200, get_split_device: true, support_smart_home: true,
    })
    const infos = list?.result?.device_info || []
    for (const d of infos) {
      devices.push({
        did: d.did, name: d.name, model: d.model,
        token: d.token || '', localip: d.localip || '',
        siid: 2, piid: 1,
        online: d.online !== false,
      })
    }
  }
  // 家庭接口失败时回退明文 /home/device_list
  if (!devices.length) {
    const fb = await miHomeRequest(auth, '/home/device_list', { getVirtualModel: false, getHuamiDevices: 0 })
    const infos = fb?.result?.list || []
    for (const d of infos) {
      devices.push({ did: d.did, name: d.name, model: d.model, token: d.token || '', localip: d.localip || '', siid: 2, piid: 1, online: true })
    }
  }
  return devices
}

// ── MIoT 属性控制（云端明文签名） ─────────────────────────────────────────
async function miotProp(auth, uri, params) {
  const nonce = b64(Buffer.concat([crypto.randomBytes(8), (() => {
    const b = Buffer.alloc(4); b.writeUInt32BE(Math.floor(Date.now() / 60000)); return b
  })()]))
  const signed = signedNonce(auth, nonce)
  const data = JSON.stringify({ params })
  const msg = `${uri}&${signed}&${nonce}&data=${data}`
  const signature = b64(crypto.createHmac('sha256', unb64(signed)).update(msg).digest())
  const form = new URLSearchParams({ _nonce: nonce, data, signature }).toString()
  const resp = await fetch(`https://api.io.mi.com/app${uri}`, {
    method: 'POST',
    headers: {
      'User-Agent': MIHOME_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Cookie': `PassportDeviceId=${auth.deviceId};userId=${auth.userId};serviceToken=${auth.serviceToken}`,
    },
    body: form,
  })
  return resp.json()
}

/** 读取设备属性（默认开关状态 siid=2 piid=1） */
export async function getProp({ did, siid = 2, piid = 1 }) {
  const auth = loadAuth()
  if (!validAuth(auth)) throw new Error('未登录米家')
  return miotProp(auth, '/miotspec/prop/get', [{ did, siid, piid }])
}
/** 设置设备属性（value 可为 true/false/数值） */
export async function setProp({ did, siid = 2, piid = 1, value }) {
  const auth = loadAuth()
  if (!validAuth(auth)) throw new Error('未登录米家')
  return miotProp(auth, '/miotspec/prop/set', [{ did, siid, piid, value }])
}

export const _internal = { rc4Drop1024, signedNonce, parseServiceRet }
