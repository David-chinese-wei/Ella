const EDIT_FOLLOWUP_RE = /(?:(?:把|将|再|顺便).{0,50}(?:改成|换成|加上|加一句|删掉|去掉|追加|修改|编辑)|(?:其他|其它|其余).{0,6}(?:别动|不动|不要改))/i
// Extension words such as “JSON 回显” are page content, not file evidence.
const FILE_CONTEXT_RE = /(?:\b(?:read_file|write_file|edit_file|absolute_path|artifact_path)\b|(?:^|[\\/\s"'])[^\\/\s"']+\.(?:md|markdown|txt|json|js|mjs|cjs|ts|tsx|jsx|py|html?|css|vue|svelte)(?:\b|["']))/i
const EXPLICIT_BROWSER_TASK_RE = /(?:\bbrowser_[a-z_]+\b|https?:\/\/|浏览器|输入框|表单|搜索框)/i
// "把粒子云切换成爱心/把造型换成星系" 这类指令含"把…换成"，会被 EDIT_FOLLOWUP_RE 误判为
// "继续编辑文件"（只要上下文中出现过文件证据）。这些能力有各自专门工具，必须排除，
// 否则 action contract 会把工具锁死到 read_file/edit_file，导致 particle_control 等不可用。
const EXPLICIT_NON_FILE_TASK_RE = /(?:粒子云|粒子|造型|形状|云造型|爱心|星系|螺旋|heart|galaxy|helix|particle[_ ]?control|切换造型|换成.{0,8}(?:造型|形状|爱心|星系|螺旋)|语音|播放音乐|天气|提醒我|设闹钟)/i

function hasFileEvidence(text = '') {
  // An online .html URL alone does not establish a local editable artifact.
  return FILE_CONTEXT_RE.test(String(text).replace(/https?:\/\/[^\s，。！？；]+/giu, ''))
}

export function isFileEditFollowup(text = '', { conversationWindow = [], runtimeContext = '' } = {}) {
  if (!EDIT_FOLLOWUP_RE.test(text) || EXPLICIT_BROWSER_TASK_RE.test(text) || EXPLICIT_NON_FILE_TASK_RE.test(text)) return false
  return (Array.isArray(conversationWindow)
    && conversationWindow.slice(-6).some(item => hasFileEvidence(item?.content || '')))
    || hasFileEvidence(runtimeContext)
}
