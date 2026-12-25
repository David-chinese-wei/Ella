// 融合版：键鼠控制电脑 MCP 工具 schema。
// 决策5+审理意见：内置键鼠控制电脑 MCP，让 Agent 能真正操作桌面。
// execute 时根据平台选后端：X11 用 xdotool + import/scrot；macOS 用 osascript；
// Windows 用 PowerShell + .NET（已在 computer-executor.js 实现）。
export const computerSchemas = {
  computer_control: {
    type: 'function',
    function: {
      name: 'computer_control',
      description: 'Control the computer like a human: take a screenshot of the desktop, move/click the mouse, type text, press keys, and scroll. Use this to operate desktop apps, fill forms, or interact with any on-screen UI that has no dedicated tool. ALWAYS take a screenshot first to see the current screen before clicking. Coordinates are in screen pixels (top-left origin) from the latest screenshot. Requires user authorization context; never use it for destructive actions without confirmation.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['screenshot', 'click', 'double_click', 'right_click', 'move', 'type', 'key', 'scroll', 'drag'],
            description: 'The action to perform. screenshot captures the desktop; click/move/drop use x/y; type inputs text; key presses a key combo; scroll moves the wheel.'
          },
          x: { type: 'integer', description: 'X pixel coordinate (from latest screenshot) for click/move/drag.' },
          y: { type: 'integer', description: 'Y pixel coordinate (from latest screenshot) for click/move/drag.' },
          text: { type: 'string', description: 'Text to type (action=type). Supports Unicode via clipboard paste when possible.' },
          key: { type: 'string', description: 'Key or combo to press (action=key), e.g. "Enter", "ctrl+c", "alt+Tab", "win".' },
          direction: { type: 'string', enum: ['up', 'down'], description: 'Scroll direction (action=scroll).' },
          amount: { type: 'integer', description: 'Scroll ticks (action=scroll), default 3.' },
          x2: { type: 'integer', description: 'End X for drag.' },
          y2: { type: 'integer', description: 'End Y for drag.' },
        },
        required: ['action'],
      },
    },
  },
}
