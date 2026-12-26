// Windows 系统媒体识别（SMTC / GlobalSystemMediaTransportControls）。
// 用途：读取 Windows 上「当前正在播放」的媒体会话（网易云音乐、QQ音乐、Spotify、
// Groove、Edge/Chrome 标签页音频等），把真实曲名/歌手/专辑/播放状态喂给音乐面板。
// 这是 Windows 10/11 上读取系统正在播放媒体的标准、官方接口，等价于 macOS 的
// system_music（Music.app），弥补此前「Windows 端识别不到正在播放音乐」的缺口。
import { execFile } from 'node:child_process'

const FIELD_SEPARATOR = String.fromCharCode(31)

// PowerShell 5.1 通过 WinRT 投影同步调用 SMTC。关键点（社区验证可用的模式）：
//  - 加载 Windows.Media.Control WinRT 投影 + System.Runtime.WindowsRuntime，
//    用 System.WindowsRuntimeSystemExtensions 的 AsTask 泛型把 IAsyncOperation
//    转成 .NET Task 后 .Wait()/.Result 同步等待（PS 5.1 不支持 await / GetAwaiter）；
//  - 每个字段独立 try/catch，元数据缺失时留空而不是整体失败；
//  - 优先挑「正在播放(Playing)」的会话，否则取第一个有标题的会话；
//  - 全程设置 UTF-8 输出，避免中文歌名乱码。
const STATUS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$sep = [char]31
$title = ''; $artist = ''; $album = ''; $state = 'unknown'; $app = ''; $err = ''
$pos = ''; $start = ''; $end = ''; $lastUpdated = ''
try {
  # 加载 WinRT 投影 + .NET 桥接程序集（PowerShell 5.1 读取 IAsyncOperation 必需）。
  # 三个类型都要显式投影：Manager / Session / MediaProperties，缺一会在按名解析时抛
  # "Unable to find type"，此前只投影了 Manager 是读取失败的常见根因。
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSession,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  # 严格筛出「泛型定义」AsTask<T>(IAsyncOperation<T>)：
  # 必须 IsGenericMethodDefinition，且恰好 1 个泛型参数、1 个形参。
  # 旧写法只按形参名 -like 'IAsyncOperation*' 会把非泛型 AsTask 也算进来，
  # [0] 一旦取到非泛型版本，MakeGenericMethod 抛错→整段被吞成 error。
  $asTaskGeneric = @([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
    $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1
  })[0]
  if ($null -eq $asTaskGeneric) { throw 'AsTask<T> generic definition not found' }
  function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
  }
  $mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
  $propType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
  $mgr = Await ($mgrType::RequestAsync()) $mgrType
  $sessions = $mgr.GetSessions()
  $chosen = $null
  foreach ($s in $sessions) {
    try {
      if ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { $chosen = $s; $state = 'playing'; break }
    } catch {}
  }
  if ($null -eq $chosen) {
    foreach ($s in $sessions) {
      try {
        $m = Await ($s.TryGetMediaPropertiesAsync()) $propType
        if ($null -ne $m -and -not [string]::IsNullOrWhiteSpace($m.Title)) {
          $chosen = $s
          $state = $s.GetPlaybackInfo().PlaybackStatus.ToString().ToLowerInvariant()
          break
        }
      } catch {}
    }
  }
  if ($null -ne $chosen) {
    try { $app = $chosen.SourceAppUserModelId } catch {}
    try {
      $media = Await ($chosen.TryGetMediaPropertiesAsync()) $propType
      if ($null -ne $media) {
        $title  = [string]$media.Title
        $artist = [string]$media.Artist
        $album  = [string]$media.AlbumTitle
      }
    } catch {}
    if ([string]::IsNullOrWhiteSpace($state) -or $state -eq 'unknown') {
      try { $state = $chosen.GetPlaybackInfo().PlaybackStatus.ToString().ToLowerInvariant() } catch {}
    }
    # 时间轴（进度/时长）：供歌词同步使用；部分播放器不提供，失败时留空
    try {
      $tl = $chosen.GetTimelineProperties()
      $pos = [string]$tl.Position.TotalSeconds
      $start = [string]$tl.StartTime.TotalSeconds
      $end = [string]$tl.EndTime.TotalSeconds
      $lastUpdated = [string]$tl.LastUpdatedTime.ToUnixTimeMilliseconds()
    } catch {}
  }
} catch {
  $state = 'error'
  # 把异常详情作为第 6 字段输出，供诊断；正常时为空。
  $err = [string]$_.Exception.Message
  # 去掉换行与字段分隔符（$sep），避免污染输出字段结构
  $err = $err.Replace([char]13, ' ').Replace([char]10, ' ').Replace($sep, ' ')
}
# 若完全没有会话（chosen 为空但无异常），明确标记 no_session 便于区分「读不到」与「没在放」
if ($state -eq 'unknown' -and [string]::IsNullOrWhiteSpace($title)) { $state = 'no_session' }
Write-Output ('{0}{1}{2}{1}{3}{1}{4}{1}{5}{1}{6}{1}{7}{1}{8}{1}{9}{1}{10}' -f $state, $sep, $title, $artist, $album, $app, $err, $pos, $start, $end, $lastUpdated)
`

function execFileAsync(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout
        error.stderr = stderr
        reject(error)
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

export function parseWindowsMusicStatus(output = '') {
  const [
    rawState = '', title = '', artist = '', album = '', app = '', err = '',
    posRaw = '', startRaw = '', endRaw = '', updatedRaw = '',
  ] = String(output)
    .trim()
    .split(FIELD_SEPARATOR)
  const playbackState = (rawState || '').trim().toLowerCase().replace(/\s+/g, '_') || 'unknown'
  const cleanTitle = (title || '').trim()
  const num = (v) => {
    const n = Number(String(v || '').trim())
    return Number.isFinite(n) ? n : null
  }
  const position = num(posRaw)
  const startTime = num(startRaw)
  const endTime = num(endRaw)
  const duration = endTime != null ? Math.max(0, endTime - (startTime ?? 0)) : null
  const timelineUpdatedMs = num(updatedRaw)
  return {
    ok: Boolean(cleanTitle) && playbackState !== 'error',
    detail: (err || '').trim() || null,
    tool: 'system_music',
    platform: 'win32',
    app: app.trim() || null,
    playback_state: playbackState,
    title: cleanTitle,
    artist: (artist || '').trim(),
    album: (album || '').trim(),
    duration_seconds: duration,
    position_seconds: position,
    // 时间轴采样时刻（ms）：前端据此在两轮轮询之间外推播放进度
    timeline_updated_ms: timelineUpdatedMs,
    volume: null,
  }
}

// 从 SourceAppUserModelId 里提取一个可读的应用名。
function friendlyAppName(appId = '') {
  const raw = String(appId || '')
  const last = raw.split(/[\\/]/).pop() || raw
  return last.replace(/\.exe$/i, '').trim()
}

export async function getWindowsMusicStatus({
  platform = process.platform,
  runner = execFileAsync,
} = {}) {
  if (platform !== 'win32') {
    return {
      ok: false,
      tool: 'system_music',
      platform,
      available: false,
      app_running: false,
      playback_state: 'unavailable',
      error: 'system_music (SMTC) is available only on Windows',
    }
  }
  try {
    // -EncodedCommand 传 Base64(UTF-16LE) 脚本，彻底规避多行 -Command 在 PS 5.1 下
    // 因引号/换行/$ 展开被破坏导致的解析失败（这是脚本"直接跑能用、程序里读不到"的常见原因）。
    const encoded = Buffer.from(STATUS_SCRIPT, 'utf16le').toString('base64')
    const { stdout } = await runner('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded,
    ], {
      timeout: 8_000,
      windowsHide: true,
      maxBuffer: 64 * 1024,
    })
    const parsed = parseWindowsMusicStatus(stdout)
    if (!parsed.ok) {
      return {
        ...parsed,
        available: true,
        app_running: false,
        error: parsed.playback_state === 'error'
          ? `Unable to read Windows media session (SMTC): ${parsed.detail || 'unknown error'}`
          : parsed.playback_state === 'no_session'
            ? 'No active media session on Windows (nothing is playing, or the app does not register with SMTC)'
            : 'No active media session on Windows',
      }
    }
    return {
      ...parsed,
      available: true,
      app_running: true,
      app_name: friendlyAppName(parsed.app || ''),
    }
  } catch (error) {
    return {
      ok: false,
      tool: 'system_music',
      platform: 'win32',
      available: true,
      app_running: false,
      playback_state: 'unknown',
      error: String(error?.stderr || error?.message || error || 'unable to read Windows media session').trim().slice(0, 400),
    }
  }
}

function formatClock(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

// 把当前系统正在播放的媒体作为运行时上下文注入，让模型能回答「我现在在听什么歌」。
// 与 macOS 版一致：无关对话不做进程探测，避免每轮都跑一次 PowerShell。
export async function buildWindowsMusicRuntimeContext(options = {}) {
  if (options.relevant === false) return ''
  const platform = options.platform || process.platform
  if (platform !== 'win32') return ''
  const status = await getWindowsMusicStatus({ platform, runner: options.runner })
  if (status.platform !== 'win32') return ''
  if (!status.ok || !status.title) {
    return '[Windows System Music] No active media session could be detected. Do not guess what the user is listening to; use system_music(status) to verify.'
  }
  const track = `Current track: "${status.title}"${status.artist ? ` — ${status.artist}` : ''}${status.album ? ` (${status.album})` : ''}.`
  const source = status.app_name ? ` Source: ${status.app_name}.` : ''
  const position = status.position_seconds != null
    ? ` Position: ${formatClock(status.position_seconds)}${status.duration_seconds != null ? ` / ${formatClock(status.duration_seconds)}` : ''}.`
    : ''
  return `[Windows System Music] SMTC reports playback state: ${status.playback_state}. ${track}${source}${position} Use this as the authoritative answer to what is currently playing; verify with system_music(status) before claiming playback changed.`
}

// ── Windows SMTC 播放控制 ──────────────────────────────────────────────────
// 复用 STATUS_SCRIPT 的 WinRT 投影 + AsTask<T> 模式，对「正在播放」的会话调用
// TryTogglePlayPauseAsync / TrySkipNextAsync / TrySkipPreviousAsync。
// 返回结果里带 before/after 状态，供上层核验是否真的生效（SMTC 命令是否被播放器实现，
// 取决于 TuneFreeNext 等 App 是否响应，不能只看命令发出就算成功）。
const CONTROL_SCRIPT = (action) => `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$sep = [char]31
$err = ''
try {
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSession,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = @([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
    $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1
  })[0]
  if ($null -eq $asTaskGeneric) { throw 'AsTask<T> generic definition not found' }
  function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
  }
  $mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
  $mgr = Await ($mgrType::RequestAsync()) $mgrType
  $sessions = $mgr.GetSessions()
  $chosen = $null
  foreach ($s in $sessions) {
    try { if ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { $chosen = $s; break } } catch {}
  }
  if ($null -eq $chosen) {
    foreach ($s in $sessions) {
      try { if ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Paused') { $chosen = $s; break } } catch {}
    }
  }
  if ($null -eq $chosen) { Write-Output ('no_session' + $sep + ''); return }
  $ok = $false
  try {
    if ('${action}' -eq 'toggle') { $ok = Await ($chosen.TryTogglePlayPauseAsync()) ([bool]) }
    elseif ('${action}' -eq 'next') { $ok = Await ($chosen.TrySkipNextAsync()) ([bool]) }
    elseif ('${action}' -eq 'previous') { $ok = Await ($chosen.TrySkipPreviousAsync()) ([bool]) }
  } catch { $err = [string]$_.Exception.Message }
  Write-Output (($(if ($ok) {'ok'} else {'failed'})) + $sep + $err.Replace([char]13,' ').Replace([char]10,' '))
} catch {
  $err = [string]$_.Exception.Message
  Write-Output ('error' + $sep + $err.Replace([char]13,' ').Replace([char]10,' ').Replace($sep,' '))
}
`

const CONTROL_ACTIONS = new Set(['toggle', 'next', 'previous'])

export async function controlWindowsMusic(action, {
  platform = process.platform,
  runner = execFileAsync,
} = {}) {
  const normalized = String(action || '').trim().toLowerCase()
  if (!CONTROL_ACTIONS.has(normalized)) {
    return { ok: false, action: normalized, error: 'unsupported control action' }
  }
  if (platform !== 'win32') {
    return { ok: false, action: normalized, platform, error: 'system music control is only available on Windows' }
  }
  const before = await getWindowsMusicStatus({ platform, runner })
  let raw
  try {
    const encoded = Buffer.from(CONTROL_SCRIPT(normalized), 'utf16le').toString('base64')
    const { stdout } = await runner('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded,
    ], { timeout: 8_000, windowsHide: true, maxBuffer: 64 * 1024 })
    raw = String(stdout || '').trim().split(FIELD_SEPARATOR)
  } catch (error) {
    return {
      ok: false, action: normalized, changed: false,
      error: String(error?.stderr || error?.message || error || 'failed to control media session').trim().slice(0, 400),
      before,
    }
  }
  const result = (raw[0] || '').trim().toLowerCase()
  const detail = (raw[1] || '').trim()
  const commandOk = result === 'ok'
  // 命令发出后稍等播放器发布新状态，再读一次做核验。
  await new Promise(r => setTimeout(r, 260))
  const after = await getWindowsMusicStatus({ platform, runner })
  return {
    ok: commandOk,
    action: normalized,
    changed: commandOk,
    command_result: result,
    before: { playback_state: before.playback_state, title: before.title },
    after: { playback_state: after.playback_state, title: after.title },
    ...(detail ? { detail } : {}),
    ...(commandOk ? {} : { error: result === 'no_session'
      ? 'No active media session to control'
      : (detail || 'The player did not accept the SMTC command (it may not implement this control)') }),
  }
}

export const __internal = { STATUS_SCRIPT, CONTROL_SCRIPT, FIELD_SEPARATOR }
