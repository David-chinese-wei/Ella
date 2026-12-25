// 智能家居工具 schema：米家（小米智能家居）设备列表与属性读写。
// 米家走设置页扫码登录（服务 economy 存本地 auth），AI 通过 mijia 工具读取设备并控制。
export const homeSchemas = {
  mijia: {
    type: 'function',
    function: {
      name: 'mijia',
      description: `Control Xiaomi / Mijia smart-home devices (米家智能家居). Requires the user to have scanned the QR code in Settings → 米家智能家居 first; if not logged in, tell the user to log in there. Use action=devices to list all devices (returns did, name, model, online) — always call this first to find the correct did for a device name. action=status reports login status. action=get reads a device property (default siid=2, piid=1 = on/off); action=set writes it (value true/false or a number). For "turn on/off 灯/插座/风扇" map to set with value true/false on the matching did. For unknown siid/piid, first try the defaults, and if the result is an error, say the device may need a specific MIoT service id rather than guessing repeatedly.`,
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'devices', 'get', 'set'],
            description: 'status=登录状态; devices=列出全部设备(先调用以取得 did); get=读属性; set=写属性(开/关灯等)',
          },
          did: { type: 'string', description: '设备 did，从 action=devices 的返回里取；get/set 必填' },
          siid: { type: 'integer', description: 'MIoT service id，默认 2（开关服务）' },
          piid: { type: 'integer', description: 'MIoT property id，默认 1（开关属性）' },
          value: { description: 'set 时写入的值：true/false 或数值' },
        },
        required: ['action'],
      },
    },
  },
}
