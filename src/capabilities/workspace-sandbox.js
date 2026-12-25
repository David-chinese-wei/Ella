// 文件访问边界：sandbox 目录 + 当前激活任务/工作空间选择的目录。
// 用户显式选择的工作空间或任务目录视为可信落点；仍拒绝系统目录等越界路径。
import { config } from '../config.js'
import { getEffectiveWorkspaceCwd } from '../workspaces.js'
import { SANDBOX_ROOT, isPathInside, resolvePathThroughExistingPrefix } from './sandbox.js'

export function assertInWorkspaceOrSandbox(resolvedPath) {
  if (config.security?.fileSandbox === false) return
  const candidate = resolvePathThroughExistingPrefix(resolvedPath)
  const roots = [SANDBOX_ROOT]
  try {
    const cwd = getEffectiveWorkspaceCwd()
    if (cwd) roots.push(cwd)
  } catch {}
  for (const root of roots) {
    const physicalRoot = resolvePathThroughExistingPrefix(root)
    if (candidate === physicalRoot || isPathInside(physicalRoot, candidate)) return
  }
  throw new Error(`访问被拒绝：文件操作只允许在 sandbox 或当前工作空间目录内（${roots.join(' / ')}）`)
}
