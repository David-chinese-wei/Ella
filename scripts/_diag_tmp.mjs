import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const brainUiRoot = path.join(root, 'src', 'ui', 'brain-ui')
const browserPreviewFixture = process.env.BRAIN_UI_PREVIEW_IMAGE
  ? path.resolve(process.env.BRAIN_UI_PREVIEW_IMAGE)
  : path.join(root, 'build', 'icon.png')
const browserPreviewDelayMs = Math.max(
  0,
  Number(process.env.BRAIN_UI_PREVIEW_DELAY_MS || 220) || 0,
)

function contentTypeFor(filePath) {
  switch (path.extname(filePath).toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8'
    case '.js': return 'text/javascript; charset=utf-8'
    case '.css': return 'text/css; charset=utf-8'
    case '.json': return 'application/json; charset=utf-8'
    case '.png': return 'image/png'
    default: return 'text/plain; charset=utf-8'
  }
}

function sendJson(res, body) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function readJsonRequest(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}) }
      catch (error) { reject(error) }
    })
    req.on('error', reject)
  })
}

function isPathInside(parentDir, candidatePath) {
  const parent = path.resolve(parentDir)
  const candidate = path.resolve(candidatePath)
  const relative = path.relative(parent, candidate)
  return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative))
}

function sendFile(res, filePath) {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) throw new Error('not a file')
    res.writeHead(200, {
      'Content-Type': contentTypeFor(filePath),
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
    })
    fs.createReadStream(filePath).pipe(res)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
}

function createServer() {
  const sseClients = new Set()
  const brainUiEvents = []
  let conversations = []
  const persistedTypes = new Set([
    'message_received', 'tick', 'scheduled_task', 'scheduled_task_completed', 'scheduled_task_retry', 'scheduled_task_failed',
    'stream_start', 'stream_end', 'tool_preparing', 'tool_executing', 'tool_call',
    'response', 'processing_preempted', 'llm_retry', 'message_requeued', 'message_dropped',
    'error', 'protocol_violation',
  ])
  let brainUiPath = null
  let heartbeatCount = 0
  const settingsRequests = []
  const resourceRequests = []
  const messageRequests = []
  let nextConversationId = 10_000
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')

    if (url.pathname === '/brain-ui' || url.pathname === '/brain-ui.html' || url.pathname === '/') {
      sendFile(res, path.join(root, 'brain-ui.html'))
      return
    }

    if (url.pathname === '/activation' || url.pathname === '/activation.html') {
      sendFile(res, path.join(root, 'activation.html'))
      return
    }

    if (url.pathname === '/electron/startup.html') {
      sendFile(res, path.join(root, 'electron', 'startup.html'))
      return
    }

    if (url.pathname === '/focus-banner' || url.pathname === '/focus-banner.html') {
      sendFile(res, path.join(root, 'focus-banner.html'))
      return
    }

    if (url.pathname === '/turn-trace' || url.pathname === '/turn-trace.html') {
      sendFile(res, path.join(root, 'turn-trace.html'))
      return
    }

    if (url.pathname === '/activation-status') {
      sendJson(res, { activated: false })
      return
    }

    if (url.pathname === '/vendor/d3/d3.min.js') {
      sendFile(res, path.join(root, 'node_modules', 'd3', 'dist', 'd3.min.js'))
      return
    }

    if (url.pathname === '/site-assets/browser-preview.png') {
      if (browserPreviewDelayMs > 0) {
        setTimeout(() => sendFile(res, browserPreviewFixture), browserPreviewDelayMs)
      } else {
        sendFile(res, browserPreviewFixture)
      }
      return
    }

    if (url.pathname === '/site-assets/icon.png') {
      sendFile(res, path.join(root, 'build', 'icon.png'))
      return
    }

    if (url.pathname.startsWith('/src/ui/brain-ui/')) {
      const relativePath = decodeURIComponent(url.pathname.slice('/src/ui/brain-ui/'.length))
      const assetPath = path.resolve(brainUiRoot, relativePath)
      if (!isPathInside(brainUiRoot, assetPath)) {
        res.writeHead(403)
        res.end('forbidden')
        return
      }
      sendFile(res, assetPath)
      return
    }

    if (url.pathname.startsWith('/src/ui/scene-shell/')) {
      const sceneShellRoot = path.join(root, 'src', 'ui', 'scene-shell')
      const relativePath = decodeURIComponent(url.pathname.slice('/src/ui/scene-shell/'.length))
      const assetPath = path.resolve(sceneShellRoot, relativePath)
      if (!isPathInside(sceneShellRoot, assetPath)) {
        res.writeHead(403)
        res.end('forbidden')
        return
      }
      sendFile(res, assetPath)
      return
    }

    if (url.pathname === '/agent-profile') {
      sendJson(res, { name: 'SmokeElla' })
      return
    }

    if (url.pathname === '/admin/traces') {
      sendJson(res, { ok: true, traces: [] })
      return
    }

    if (url.pathname === '/memories') {
      sendJson(res, Array.from({ length: 64 }, (_, index) => ({
        id: index + 1,
        mem_id: `m${index + 1}`,
        type: index % 3 === 0 ? 'preference' : 'fact',
        content: `Smoke memory ${index + 1}`,
        detail: `Graph layout smoke node ${index + 1}`,
        created_at: new Date(Date.now() - index * 60_000).toISOString(),
      })))
      return
    }

    if (url.pathname === '/conversations') {
      const requestedLimit = Number.parseInt(url.searchParams.get('limit') || '60', 10)
      const limit = Math.max(1, Math.min(Number.isFinite(requestedLimit) ? requestedLimit : 60, 500))
      const beforeId = Number.parseInt(url.searchParams.get('before_id') || '', 10)
      const page = conversations
        .filter(row => !Number.isFinite(beforeId) || Number(row.id) < beforeId)
        .sort((left, right) => Number(left.id) - Number(right.id))
        .slice(-limit)
      sendJson(res, page)
      return
    }

    if (url.pathname === '/audit/stats') {
      sendJson(res, {
        windowHours: Number(url.searchParams.get('hours') || 1),
        sinceIso: new Date().toISOString(),
        recall: {},
        extract: {},
      })
      return
    }

    if (url.pathname === '/docs') {
      sendJson(res, { ok: true, topics: [] })
      return
    }

    if (url.pathname.startsWith('/docs/')) {
      sendJson(res, { ok: true, doc: { id: url.pathname.slice(6), title: 'Smoke Doc', body: '' } })
      return
    }

    if (url.pathname === '/aivideo/history') {
      sendJson(res, { ok: true, jobs: [] })
      return
    }

    if (req.method === 'POST' && url.pathname === '/settings/models') {
      readJsonRequest(req).then(body => {
        settingsRequests.push({ pathname: url.pathname, body })
        sendJson(res, {
          ok: true,
          provider: body.provider,
          source: 'dynamic',
          fetchedAt: new Date().toISOString(),
          warning: '',
          models: [
            { id: 'smoke', label: 'Smoke' },
            { id: 'smoke-dynamic-new', label: 'Smoke Dynamic New' },
          ],
        })
      }).catch(error => {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: error.message }))
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/settings/model') {
      readJsonRequest(req).then(body => {
        settingsRequests.push({ pathname: url.pathname, body })
        sendJson(res, {
          ok: true,
          provider: body.provider || 'deepseek',
          model: body.model || 'smoke',
          models: [
            { id: 'smoke', label: 'Smoke' },
            { id: 'smoke-dynamic-new', label: 'Smoke Dynamic New' },
          ],
        })
      }).catch(error => {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: error.message }))
      })
      return
    }

    if (url.pathname === '/settings') {
      sendJson(res, {
        llm: { activated: true, provider: 'deepseek', model: 'smoke', models: [{ id: 'smoke', label: 'Smoke' }] },
        providers: { deepseek: { models: [{ id: 'smoke', label: 'Smoke' }] } },
        minimax: { configured: false },
      })
      return
    }

    if (url.pathname === '/settings/tts') {
      sendJson(res, {
        ok: true,
        tts: { ttsProvider: 'minimax', ttsVoiceId: 'male-qn-qingse' },
        providers: [{ id: 'minimax', label: 'MiniMax', streaming: false }],
        voices: { minimax: [{ id: 'male-qn-qingse', label: '青涩男声' }] },
      })
      return
    }

    if (url.pathname === '/hotspots') {
      sendJson(res, {
        ok: true,
        refreshMinutes: 30,
        fetchedAt: new Date().toISOString(),
        stale: false,
        platforms: {
          douyin: [
            { rank: 1, title: 'Smoke 热点一', heat: '100万', trend: 'same', isNew: false, source: 'smoke' },
            { rank: 2, title: 'Smoke 热点二', heat: '80万', trend: 'same', isNew: true, source: 'smoke' },
          ],
        },
      })
      return
    }

    if (url.pathname === '/hotspot-events') {
      const fetchedAt = new Date().toISOString()
      sendJson(res, {
        ok: true,
        refreshMinutes: 15,
        fetchedAt,
        checkedAt: fetchedAt,
        stale: false,
        source: 'smoke-events',
        events: [
          {
            id: 'smoke-event-1',
            title: 'Smoke 真实事件',
            summary: '用于验证事件流接口和安全渲染。',
            category: '科技',
            categoryDerived: true,
            fetchedAt,
            source: 'Smoke Source',
            sourceUrl: 'https://example.com/smoke-event',
            hotness: '100万',
          },
        ],
      })
      return
    }

    if (url.pathname === '/person-card') {
      const name = url.searchParams.get('name') || ''
      if (name.includes('马云')) {
        sendJson(res, {
          ok: true,
          card: {
            name: '马云',
            title: '人物卡片',
            summary: '暂时没有内置资料。可以让 Ella 补充身份、代表作品和为什么被提到。',
            knownFor: [],
            tags: ['待补充'],
            image: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 640 360%22%3E%3Crect width=%22640%22 height=%22360%22 fill=%22%23112332%22/%3E%3Ccircle cx=%22320%22 cy=%22130%22 r=%2260%22 fill=%22%2382d2ff%22/%3E%3Crect x=%22205%22 y=%22210%22 width=%22230%22 height=%2280%22 rx=%2240%22 fill=%22%2382d2ff%22/%3E%3C/svg%3E',
            source: 'fallback',
            updatedAt: new Date().toISOString(),
          },
        })
        return
      }
      sendJson(res, {
        ok: true,
        card: {
          name: '周杰伦',
          title: '歌手 / 音乐人',
          summary: '华语流行音乐代表人物之一。',
          knownFor: ['七里香', '青花瓷'],
          tags: ['华语音乐', '创作歌手'],
          image: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 640 360%22%3E%3Crect width=%22640%22 height=%22360%22 fill=%22%23112332%22/%3E%3Ccircle cx=%22320%22 cy=%22130%22 r=%2260%22 fill=%22%2382d2ff%22/%3E%3Crect x=%22205%22 y=%22210%22 width=%22230%22 height=%2280%22 rx=%2240%22 fill=%22%2382d2ff%22/%3E%3C/svg%3E',
          source: 'smoke',
          updatedAt: new Date().toISOString(),
        },
      })
      return
    }

    if (url.pathname === '/person-card-state') {
      sendJson(res, { ok: true, state: { active: true } })
      return
    }

    if (url.pathname === '/knowledge/regions') {
      sendJson(res, { ok: true, regions: [{ id: 'smoke-docs', name: '发布资料', description: 'Smoke 知识脑区文档' }] })
      return
    }

    if (url.pathname === '/knowledge/documents') {
      sendJson(res, { ok: true, documents: [{ id: 1, title: '发布验证手册', version: 2, mime_type: 'text/markdown', region_id: 'smoke-docs' }] })
      return
    }

    if (url.pathname === '/knowledge/documents/1') {
      sendJson(res, { ok: true, document: { id: 1, title: '发布验证手册', version: 2, mime_type: 'text/markdown', region_id: 'smoke-docs', region_name: '发布资料', source_uri: 'file:///smoke/release.md' } })
      return
    }

    if (url.pathname === '/knowledge/search') {
      sendJson(res, { ok: true, count: 1, hits: [{ document_id: 1, document_title: '发布验证手册', text: '发布前需执行签名、安装和回归验证。', citation_id: 'K:1:1', retrieval_method: 'fts' }] })
      return
    }

    if (url.pathname === '/knowledge-panel-state') {
      sendJson(res, { ok: true, state: { active: true } })
      return
    }

    if (url.pathname === '/social/wechat-clawbot/qr') {
      sendJson(res, { ok: true, qr: null, status: 'unavailable' })
      return
    }

    if (url.pathname === '/events/history') {
      sendJson(res, { ok: true, events: brainUiEvents.slice(-160), heartbeatCount })
      return
    }

    if (req.method === 'GET' && url.pathname === '/settings') {
      sendJson(res, {
        agent_name: 'SmokeElla',
        llm: {
          activated: true,
          provider: 'deepseek',
          model: 'deepseek-chat',
          baseURL: 'https://api.deepseek.com',
          models: [],
          temperature: 0.5,
          thinking: false,
          contextWindow: { chatMessageLimit: 20, toolCallLimit: 5 },
          apiKey: '',
        },
        providers: {
          deepseek: {
            label: 'DeepSeek',
            defaultModel: 'deepseek-chat',
            model: 'deepseek-chat',
            models: [{ id: 'deepseek-chat', label: 'DeepSeek Chat' }],
            apiKey: '',
          },
        },
        minimax: { configured: false },
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/settings/temperature') {
      readJsonRequest(req).then(body => {
        const temperature = Number(body.temperature)
        settingsRequests.push({ pathname: url.pathname, body: { temperature } })
        sendJson(res, { ok: true, temperature })
      }).catch(error => {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: error.message }))
      })
      return
    }

    if (req.method === 'GET' && url.pathname === '/settings/voice') {
      sendJson(res, { ok: true, voice: { voiceProvider: 'local' } })
      return
    }

    if (req.method === 'GET' && url.pathname === '/settings/tts') {
      sendJson(res, { ok: true, tts: { ttsProvider: 'doubao' }, voices: {} })
      return
    }

    if (req.method === 'GET' && url.pathname === '/settings/map') {
      sendJson(res, {
        ok: true,
        map: { configured: true, keyConfigured: true, securityConfigured: true },
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/settings/map') {
      readJsonRequest(req).then(body => {
        settingsRequests.push({ pathname: url.pathname, body })
        sendJson(res, {
          ok: true,
          map: { configured: true, keyConfigured: true, securityConfigured: true },
        })
      }).catch(error => {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: error.message }))
      })
      return
    }

    if (url.pathname === '/settings/heartbeat') {
      sendJson(res, {
        ok: true,
        heartbeat: {
          enabled: true,
          defaultIntervalMinutes: 20,
          defaultIntervalMs: 20 * 60 * 1000,
          updatedAt: null,
        },
      })
      return
    }

    if (url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      res.write(`data: ${JSON.stringify({ type: 'connected', data: {}, ts: new Date().toISOString() })}\n\n`)
      sseClients.add(res)
      req.on('close', () => sseClients.delete(res))
      return
    }

    if (url.pathname === '/message/resources') {
      readJsonRequest(req).then((body) => {
        resourceRequests.push(body)
        const conversationId = nextConversationId++
        const resources = (Array.isArray(body.resources) ? body.resources : []).map((resource, index) => ({
          name: resource.name || `resource-${index + 1}`,
          mime: resource.mime || 'application/octet-stream',
          size: Number(resource.size || 0),
          kind: String(resource.mime || '').startsWith('image/') ? 'image' : 'file',
          url: `/media/chat/smoke-${conversationId}-${index}`,
          path: `chat-uploads/smoke-${conversationId}-${index}`,
        }))
        sendJson(res, {
          ok: true,
          conversation_id: conversationId,
          client_message_id: body.client_message_id,
          resource_state: 'pending',
          resources,
        })
      }).catch((error) => {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: error.message }))
      })
      return
    }

    if (url.pathname === '/message') {
      readJsonRequest(req).then((body) => {
        messageRequests.push(body)
        sendJson(res, { ok: true, conversation_id: nextConversationId++ })
      }).catch((error) => {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: error.message }))
      })
      return
    }

    res.writeHead(404)
    res.end('not found')
  })

  server.closeAllSse = () => {
    for (const client of sseClients) {
      try { client.end() } catch {}
    }
    sseClients.clear()
  }
  server.setConversations = (rows) => {
    conversations = Array.isArray(rows) ? rows : []
  }
  server.settingsRequests = settingsRequests
  server.resourceRequests = resourceRequests
  server.messageRequests = messageRequests
  server.emitSse = (event) => {
    if (event?.type === 'message_received') brainUiPath = 'l1'
    if (event?.type === 'tick') {
      brainUiPath = 'l2'
      heartbeatCount += 1
    }
    if (event?.type === 'scheduled_task') brainUiPath = 'l3'
    if ((brainUiPath === 'l1' || brainUiPath === 'l2' || brainUiPath === 'l3') && persistedTypes.has(event?.type)) {
      brainUiEvents.push({ ...event, path: brainUiPath })
      if (brainUiEvents.length > 800) brainUiEvents.shift()
    }
    if (['response', 'processing_preempted', 'message_dropped', 'protocol_violation'].includes(event?.type)) {
      brainUiPath = null
    }
    for (const client of sseClients) {
      try { client.write(`data: ${JSON.stringify(event)}\n\n`) } catch {}
    }
  }
  server.emitTransientSse = (event) => {
    for (const client of sseClients) {
      try { client.write(`data: ${JSON.stringify(event)}\n\n`) } catch {}
    }
  }
  return server
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
    server.on('error', reject)
  })
}

const server = createServer()
const port = await listen(server)
const baseUrl = `http://127.0.0.1:${port}`
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined, args:['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(`${baseUrl}/brain-ui`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2500)
const d = await page.evaluate(() => {
  const R = s => { const e=document.querySelector(s); if(!e)return null; const r=e.getBoundingClientRect(); const cs=getComputedStyle(e); return {s,x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),b:Math.round(r.bottom),r:Math.round(r.right),bg:cs.backgroundColor,bgImg:cs.backgroundImage.slice(0,60),br:cs.borderRadius,ov:cs.overflow,pos:cs.position,z:cs.zIndex,op:cs.opacity}; }
  const overlap=(a,b)=> a&&b&&a.x<b.r&&b.x<a.r&&a.y<b.b&&b.y<a.b
  const vp=R('#voice-panel'), vc=R('.voice-canvas-card'), lg=R('#legend'), sm=R('.stream-meta'), ia=R('#ai-activity'), st=R('.stream'), p1=R('#panel-l1')
  return {
    voicePanel:vp, voiceCard:vc, legend:lg, streamMeta:sm, aiActivity:ia, stream:st, panelL1:p1,
    overlaps: {
      voiceVsMeta: overlap(vp,sm), voiceVsLegend: overlap(vp,lg), voiceVsActivity: overlap(vp,ia),
      cardVsLegend: overlap(vc,lg), legendVsStream: overlap(lg,st), metaVsActivity: overlap(sm,ia),
    },
    musicVars: (()=>{const cs=getComputedStyle(document.documentElement); return {c1:cs.getPropertyValue('--music-c1').trim(),c2:cs.getPropertyValue('--music-c2').trim(),c3:cs.getPropertyValue('--music-c3').trim()}})(),
    backdrop: R('#music-color-backdrop'),
    coverHasImg: !!document.getElementById('music-cover')?.style.backgroundImage,
  }
})
console.log('DIAG=' + JSON.stringify(d, null, 2))
await browser.close(); server.closeAllSse(); await new Promise(r=>server.close(r)); process.exit(0)
