// 融合版：键鼠控制电脑执行器（computer_control 工具后端）。
// 平台策略：
//  - Linux/X11: xdotool（mouse/type/key）+ import 或 scrot 截图
//  - Windows: PowerShell + .NET（user32 / SendKeys / GDI 截图）
//  - macOS: osascript + screencapture
// 缺工具时返回可执行的中文引导，不伪装成功。
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import fs from 'node:fs'
import { paths } from '../paths.js'
import { finishVirtualCursor, trackComputerControlAction } from '../virtual-cursor.js'
import { beginComputerControl, endComputerControl } from '../computer-control-state.js'

const require = createRequire(import.meta.url)
const SHOT_DIR = path.join(paths.userDir, 'data', 'computer-shots')

function toolJson(obj) {
  // 工具结果在全项目约定为字符串（llm.js 会对结果直接 .slice() 做日志截断，
  // agent-host 也会 JSON.parse(String(result))）。返回 MCP 对象会导致
  // "result.slice is not a function"。与 particle-tools.js 一样统一返回 JSON 字符串。
  return JSON.stringify(obj)
}

function runCmd(cmd, args, timeout = 8000) {
  return new Promise((resolve) => {
    const cp = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = '', done = false, timer = null
    const finish = (val) => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve(val) }
    timer = setTimeout(() => { cp.kill(); finish({ ok: false, error: 'timeout' }) }, timeout)
    cp.stdout?.on('data', d => out += d.toString())
    cp.stderr?.on('data', d => err += d.toString())
    cp.on('error', e => finish({ ok: false, error: e.message }))
    cp.on('close', code => finish(code === 0 ? { ok: true, stdout: out, stderr: err } : { ok: false, error: (err || out || '').slice(0, 500), code }))
  })
}

const HAVE = {}
async function has(cmd) {
  if (HAVE[cmd] !== undefined) return HAVE[cmd]
  const r = process.platform === 'win32'
    ? await runCmd('where', [cmd])
    : await runCmd('sh', ['-c', `command -v ${cmd} >/dev/null 2>&1 && echo yes || echo no`])
  HAVE[cmd] = r.ok
  return HAVE[cmd]
}

async function screenshot() {
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  const file = path.join(SHOT_DIR, `screen-${Date.now()}.png`)
  const platform = process.platform
  if (platform === 'linux') {
    if (await has('import')) {
      const r = await runCmd('import', ['-window', 'root', file], 12000)
      if (r.ok) return { ok: true, file, backend: 'imagemagick' }
    }
    if (await has('scrot')) {
      const r = await runCmd('scrot', ['-o', file], 12000)
      if (r.ok) return { ok: true, file, backend: 'scrot' }
    }
    return { ok: false, error: 'Linux 截图需要 ImageMagick(import) 或 scrot。请执行: sudo apt-get install -y imagemagick scrot' }
  }
  if (platform === 'win32') {
    const safe = file.replace(/'/g, "''")
    const ps = `Add-Type -AssemblyName System.Windows.Forms;Add-Type -AssemblyName System.Drawing;` +
      `$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;` +
      `$bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height);` +
      `$g=[System.Drawing.Graphics]::FromImage($bmp);` +
      `$g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size);` +
      `$bmp.Save('${safe}',[System.Drawing.Imaging.ImageFormat]::Png);$g.Dispose();$bmp.Dispose()`
    const r = await runCmd('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], 12000)
    if (r.ok) return { ok: true, file, backend: 'powershell-gdi' }
    return { ok: false, error: 'Windows 截图失败: ' + (r.error || '') }
  }
  if (platform === 'darwin') {
    const r = await runCmd('screencapture', ['-x', file], 12000)
    if (r.ok) return { ok: true, file, backend: 'screencapture' }
    return { ok: false, error: 'macOS 截图失败: ' + (r.error || '') }
  }
  return { ok: false, error: 'unsupported platform: ' + platform }
}

async function typeTextLinux(text) {
  if (await has('xclip')) {
    await runCmd('sh', ['-c', `printf '%s' ${JSON.stringify(text)} | xclip -selection clipboard`])
    return runCmd('xdotool', ['key', 'ctrl+v'])
  }
  return runCmd('xdotool', ['type', '--clearmodifiers', '--delay', '12', text])
}

const WIN_UNICODE_TYPE_PS = `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class EllaUnicodeInput {
  [StructLayout(LayoutKind.Sequential)] public struct IN { public uint type; public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, IN[] inputs, int cbSize);
  public static void Type(string s) {
    foreach (char c in s) {
      IN[] down = new IN[1]; down[0].type = 1; down[0].wScan = c; down[0].dwFlags = 0x0004;
      IN[] up = new IN[1]; up[0].type = 1; up[0].wScan = c; up[0].dwFlags = 0x0006;
      SendInput(1, down, Marshal.SizeOf(typeof(IN)));
      SendInput(1, up, Marshal.SizeOf(typeof(IN)));
    }
  }
}
'@`

// Windows 直接以 KEYEVENTF_UNICODE 发送 UTF-16 单元：不经过输入法、不受 SendKeys 特殊字符转义影响
async function typeTextWindows(text) {
  const value = String(text || '')
  let last = { ok: true }
  for (let i = 0; i < value.length; i += 300) {
    const chunk = value.slice(i, i + 300).replace(/'/g, "''")
    last = await runCmd('powershell', ['-NoProfile', '-NonInteractive', '-Command', `${WIN_UNICODE_TYPE_PS};[EllaUnicodeInput]::Type('${chunk}')`])
    if (!last.ok) return last
  }
  return last
}

export async function execComputerControl(args = {}, context = {}) {
  const action = String(args.action || '')
  const cursorShown = trackComputerControlAction(args)
  // 标记电脑控制活跃（供主进程拉起紫色光幕覆盖层）；内部探测/状态检测截图不触发
  const trackActivity = context?.suppressOverlay !== true
  if (trackActivity) beginComputerControl(action || 'screenshot')
  try {
    const platform = process.platform
    let r

    if (action === 'screenshot') {
      const shot = await screenshot()
      if (!shot.ok) return toolJson({ ok: false, error: shot.error })
      return toolJson({ ok: true, action, file: shot.file, backend: shot.backend,
        hint: 'Screenshot saved. Describe what you see; use its pixel coordinates for click/move.' })
    }

    const x = Number(args.x) || 0, y = Number(args.y) || 0
    if (platform === 'linux') {
      if (!(await has('xdotool'))) {
        return toolJson({ ok: false, error: 'Linux 键鼠控制需要 xdotool。请执行: sudo apt-get install -y xdotool' })
      }
      switch (action) {
        case 'move': r = await runCmd('xdotool', ['mousemove', String(x), String(y)]); break
        case 'click': r = await runCmd('xdotool', ['mousemove', String(x), String(y), 'click', '1']); break
        case 'double_click': r = await runCmd('xdotool', ['mousemove', String(x), String(y), 'click', '--repeat', '2', '--delay', '90', '1']); break
        case 'right_click': r = await runCmd('xdotool', ['mousemove', String(x), String(y), 'click', '3']); break
        case 'drag': r = await runCmd('xdotool', ['mousemove', String(x), String(y), 'mousedown', '1', 'mousemove', String(Number(args.x2) || x), String(Number(args.y2) || y), 'mouseup', '1']); break
        case 'type': r = await typeTextLinux(String(args.text || '')); break
        case 'key': r = await runCmd('xdotool', ['key', '--clearmodifiers', String(args.key || '')]); break
        case 'scroll': {
          const btn = args.direction === 'up' ? '4' : '5'
          const n = Math.max(1, Math.min(20, Number(args.amount) || 3))
          r = await runCmd('xdotool', ['click', '--repeat', String(n), '--delay', '60', btn]); break
        }
        default: return toolJson({ ok: false, error: 'unknown action: ' + action })
      }
    } else if (platform === 'win32') {
      if (['move', 'click', 'double_click', 'right_click', 'drag'].includes(action)) {
        const ps = `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class M{[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(int f,int x,int y,int d,int e);}';` +
          `[M]::SetCursorPos(${x},${y});` +
          (action === 'double_click' ? `[M]::mouse_event(2,0,0,0,0);[M]::mouse_event(4,0,0,0,0);` : '') +
          (action === 'right_click' ? `[M]::mouse_event(8,0,0,0,0);[M]::mouse_event(16,0,0,0,0);` : '') +
          (action === 'click' ? `[M]::mouse_event(2,0,0,0,0);[M]::mouse_event(4,0,0,0,0);` : '') +
          (action === 'drag' ? `[M]::mouse_event(2,0,0,0,0);[M]::SetCursorPos(${Number(args.x2)||x},${Number(args.y2)||y});[M]::mouse_event(4,0,0,0,0);` : '')
        r = await runCmd('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps])
      } else if (action === 'type') {
        r = await typeTextWindows(args.text)
      } else if (action === 'key') {
        const value = String(args.key || '')
        const ps = `$ws=New-Object -ComObject WScript.Shell;$ws.SendKeys(${JSON.stringify(value)})`
        r = await runCmd('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps])
      } else if (action === 'scroll') {
        const delta = args.direction === 'up' ? 120 : -120
        const ps = `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class W{[DllImport("user32.dll")]public static extern void mouse_event(int f,int x,int y,int d,int e);}';[W]::mouse_event(0x0800,0,0,${delta},0)`
        r = await runCmd('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps])
      } else {
        return toolJson({ ok: false, error: 'unknown action: ' + action })
      }
    } else if (platform === 'darwin') {
      if (action === 'move') r = await runCmd('osascript', ['-e', `tell application "System Events" to set mouse location to {${x},${y}}`])
      else if (action === 'click') r = await runCmd('osascript', ['-e', `tell application "System Events" to click at {${x},${y}}`])
      else if (action === 'drag') r = await runCmd('osascript', ['-e', `tell application "System Events" to drag from {${x},${y}} to {${Number(args.x2)||x},${Number(args.y2)||y}}`])
      else if (action === 'type') r = await runCmd('osascript', ['-e', `tell application "System Events" to keystroke ${JSON.stringify(String(args.text || ''))}`])
      else if (action === 'key') r = await runCmd('osascript', ['-e', `tell application "System Events" to key code ${JSON.stringify(String(args.key || ''))}`])
      else return toolJson({ ok: false, error: 'unknown action: ' + action })
    }

    if (!r?.ok) return toolJson({ ok: false, error: r?.error || 'action failed', code: r?.code })
    return toolJson({ ok: true, action, platform, backend: 'os-native', inputMethod: action === 'type' ? 'unicode-direct' : undefined })
  } catch (err) {
    return toolJson({ ok: false, error: err?.message || String(err) })
  } finally {
    if (cursorShown) finishVirtualCursor()
    if (trackActivity) endComputerControl(action || 'screenshot')
  }
}
