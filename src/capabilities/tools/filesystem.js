// Compatibility composition for existing tool registries and callers.
import { createFilesystemPort } from '../../kernel/filesystem.js'
import { createFilesystemTools } from '../../runtime/filesystem-tools.js'
import { SANDBOX_ROOT, normalizeSandboxPath, resolvePathThroughExistingPrefix } from '../sandbox.js'
import { assertInWorkspaceOrSandbox } from '../workspace-sandbox.js'
import * as preview from '../../write-file-preview.js'

export const {
  execReadFile, execListDir, execWriteFile, execEditFile, execDeleteFile, execMakeDir,
} = createFilesystemTools({
  filesystem: createFilesystemPort({ assertAccess: assertInWorkspaceOrSandbox }),
  sandboxRoot: SANDBOX_ROOT,
  normalizeSandboxPath,
  resolvePathThroughExistingPrefix,
  assertInSandbox: assertInWorkspaceOrSandbox,
  preview,
})
