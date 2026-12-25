// AI 可写入的音乐信息备用端口（默认 127.0.0.1:3722）
// 当 Windows SMTC 识别不到本机播放器时，AI 或外部脚本可把正在播放的曲目信息
// 上报到此端口，Ella 音乐面板会立刻接管显示；面板按钮产生的控制指令也放进队列，
// 供外部播放器轮询执行。
import http from 'node:http'
import { emitEvent } from './runtime/events.js'

export const MUSIC_BRIDGE_PORT = 3722
const VALID_ACTIONS = new Set(['toggle', 'play', 'pause', 'next', 'previous', 'seek', 'volume'])
const MAX_BODY_BYTES = 512 * 1024

let state = null
let server = null
const controlQueue = []

function json(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) { reject(new Error('body too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) }
      catch { reject(new Error('invalid json')) }
    })
    req.on('error', reject)
  })
}

export function getExternalMusicState() {
  if (!state) return { ok: false, playing: false }
  const age = Date.now() - state.updatedAt
  // 超过 5 分钟未更新视为失效，避免永远占着面板
  if (age > 5 * 60 * 1000) return { ok: false, playing: false, stale: true }
  return { ok: true, ...state }
}

export function setExternalMusicTrack(payload = {}) {
  const title = String(payload.title || '').trim().slice(0, 200)
  if (!title) return { ok: false, error: 'title is required' }
  state = {
    title,
    artist: String(payload.artist || '').trim().slice(0, 200),
    album: String(payload.album || '').trim().slice(0, 200),
    cover: String(payload.cover || '').trim().slice(0, 2000),
    lyrics: String(payload.lyrics || '').trim().slice(0, 20000),
    duration: Number(payload.duration) || 0,
    position: Number(payload.position) || 0,
    playing: payload.playing !== false,
    source: String(payload.source || 'external').trim().slice(0, 60),
    updatedAt: Date.now(),
  }
  emitEvent('music_external_update', state)
  return { ok: true, ...state }
}

export function clearExternalMusicTrack() {
  state = null
  emitEvent('music_external_update', { ok: false, playing: false })
  return { ok: true }
}

export function queueMusicControl(action, extra = {}) {
  const a = String(action || '').trim().toLowerCase()
  if (!VALID_ACTIONS.has(a)) return { ok: false, error: 'unsupported action' }
  const item = { action: a, ...extra, ts: Date.now() }
  controlQueue.push(item)
  if (controlQueue.length > 50) controlQueue.shift()
  emitEvent('music_external_control', item)
  return { ok: true, queued: item }
}

export function takeMusicControls() {
  return controlQueue.splice(0, controlQueue.length)
}

export function startMusicBridge(port = MUSIC_BRIDGE_PORT) {
  if (server) return server
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)
    if (req.method === 'OPTIONS') { json(res, 200, { ok: true }); return }
    try {
      if (req.method === 'GET' && url.pathname === '/status') {
        json(res, 200, {
          ok: true,
          port,
          now_playing: getExternalMusicState(),
          pending_controls: [...controlQueue],
          endpoints: {
            'POST /now-playing': 'AI 上报当前播放曲目 {title, artist, album, cover, lyrics, duration, position, playing}',
            'POST /clear': '清除外部曲目',
            'POST /command': 'AI 下发控制命令 {action: toggle|next|previous|play|pause|seek|volume}',
            'POST /control': '外部播放器轮询取走控制命令',
          },
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/now-playing') {
        json(res, 200, setExternalMusicTrack(await readBody(req)))
        return
      }
      if (req.method === 'POST' && url.pathname === '/clear') {
        json(res, 200, clearExternalMusicTrack())
        return
      }
      if (req.method === 'POST' && url.pathname === '/command') {
        const body = await readBody(req)
        json(res, 200, queueMusicControl(body.action, body))
        return
      }
      if (req.method === 'POST' && url.pathname === '/control') {
        json(res, 200, { ok: true, controls: takeMusicControls() })
        return
      }
      json(res, 404, { ok: false, error: 'not found' })
    } catch (err) {
      json(res, 400, { ok: false, error: err?.message || 'invalid request' })
    }
  })
  server.on('error', err => console.warn('[music-bridge] listen failed:', err?.message || err))
  server.listen(port, '127.0.0.1', () => {
    console.log(`[music-bridge] AI 音乐备用端口已就绪: http://127.0.0.1:${port}`)
  })
  return server
}

export function stopMusicBridge() {
  if (!server) return
  try { server.close() } catch {}
  server = null
}
