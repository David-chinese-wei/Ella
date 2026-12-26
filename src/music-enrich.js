// 正在播放曲目的在线信息补全：封面（iTunes Search API）+ 同步歌词（LRCLIB）。
// 系统媒体会话（SMTC）只给曲名/歌手/专辑，不给封面与歌词；
// 这里按「曲名+歌手」在线查一次并缓存，避免每次轮询都请求网络。
const HIT_TTL_MS = 10 * 60 * 1000
const MISS_TTL_MS = 2 * 60 * 1000
const MAX_ENTRIES = 80
const FETCH_TIMEOUT_MS = 6000
const CACHE = new Map()

function cacheGet(key) {
  const hit = CACHE.get(key)
  if (!hit) return null
  if (Date.now() > hit.expires) { CACHE.delete(key); return null }
  return hit.value
}

function cacheSet(key, value, isHit) {
  if (CACHE.size >= MAX_ENTRIES) {
    const oldest = CACHE.keys().next().value
    if (oldest !== undefined) CACHE.delete(oldest)
  }
  CACHE.set(key, { value, expires: Date.now() + (isHit ? HIT_TTL_MS : MISS_TTL_MS) })
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Ella/1.0 (desktop music panel)', Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) return null
  return res.json()
}

function normalizeName(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

async function lookupCover({ title, artist }) {
  if (!title) return ''
  const q = [title, artist].filter(Boolean).join(' ')
  const data = await fetchJson(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=8`).catch(() => null)
  const results = Array.isArray(data?.results) ? data.results : []
  if (!results.length) return ''
  const wantTitle = normalizeName(title)
  const wantArtist = normalizeName(artist)
  const scored = results.map((r) => {
    let score = 0
    if (normalizeName(r.trackName) === wantTitle) score += 4
    else if (normalizeName(r.trackName).includes(wantTitle) || wantTitle.includes(normalizeName(r.trackName))) score += 2
    if (wantArtist && normalizeName(r.artistName) === wantArtist) score += 3
    else if (wantArtist && normalizeName(r.artistName).includes(wantArtist)) score += 1
    return { r, score }
  }).sort((a, b) => b.score - a.score)
  const art = scored[0]?.r?.artworkUrl100
  if (!art) return ''
  // 100x100bb → 600x600bb 高清封面
  return String(art).replace(/\/\d+x\d+(bb)?\.(jpg|png)$/i, '/600x600bb.jpg')
}

async function lookupLyrics({ title, artist, album, duration }) {
  if (!title) return { syncedLyrics: '', plainLyrics: '', instrumental: false }
  const artistName = String(artist || '').trim()
  const trackName = String(title).trim()
  const params = new URLSearchParams({ artist_name: artistName, track_name: trackName })
  if (album) params.set('album_name', String(album).trim())
  if (Number.isFinite(Number(duration)) && Number(duration) > 1) params.set('duration', String(Math.round(Number(duration))))
  const got = await fetchJson(`https://lrclib.net/api/get?${params}`).catch(() => null)
  const pick = (obj) => obj && (obj.syncedLyrics || obj.plainLyrics)
    ? { syncedLyrics: obj.syncedLyrics || '', plainLyrics: obj.plainLyrics || '', instrumental: obj.instrumental === true }
    : null
  const direct = pick(got)
  if (direct) return direct
  // /api/get 没命中：按关键词搜索取第一条带歌词的结果
  const searchParams = new URLSearchParams({ track_name: trackName })
  if (artistName) searchParams.set('artist_name', artistName)
  const list = await fetchJson(`https://lrclib.net/api/search?${searchParams}`).catch(() => null)
  if (Array.isArray(list)) {
    const firstSynced = list.find(x => x?.syncedLyrics)
    const firstAny = firstSynced || list.find(x => x?.plainLyrics || x?.instrumental)
    const res = pick(firstAny)
    if (res) return res
  }
  return { syncedLyrics: '', plainLyrics: '', instrumental: false }
}

export async function lookupMusicMeta({ title, artist, album, duration } = {}) {
  const t = String(title || '').trim()
  if (!t) return { cover: '', syncedLyrics: '', plainLyrics: '', instrumental: false }
  const key = `${normalizeName(t)}|${normalizeName(artist)}|${normalizeName(album)}`
  const cached = cacheGet(key)
  if (cached) return cached
  const [cover, lyrics] = await Promise.all([
    lookupCover({ title: t, artist }).catch(() => ''),
    lookupLyrics({ title: t, artist, album, duration }).catch(() => ({ syncedLyrics: '', plainLyrics: '', instrumental: false })),
  ])
  const value = { cover: cover || '', ...lyrics }
  const isHit = Boolean(value.cover || value.syncedLyrics || value.plainLyrics || value.instrumental)
  cacheSet(key, value, isHit)
  return value
}

export function clearMusicMetaCache() {
  CACHE.clear()
}
