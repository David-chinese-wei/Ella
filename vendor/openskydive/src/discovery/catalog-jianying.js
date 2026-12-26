// Jianying Pro capability definitions (src/jianying/*).
const FPS = { type: "number", minimum: 1, maximum: 240, description: "Draft frame rate (default 30)" };
const TIME = { type: ["number", "string"], description: "Time in seconds or HH:MM:SS:FF" };

export const JIANYING_ACTIONS = [
  {
    id: "jianying.open", app: "jianying", platform: "darwin", concurrency: "shared", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "open", "draft", "草稿"],
    description: "Open a Jianying Pro draft from the home page by its exact draft title.",
    inputSchema: { type: "object", required: ["draft"], additionalProperties: false, properties: { draft: { type: "string", minLength: 1 } } },
    notes: "Requires Jianying Pro to be on its home page; refuses if an editor window is already open.",
    example: { action_id: "jianying.open", input: { draft: "DemoDraft" } },
    toStep: (input) => ({ jianying: { open: input.draft } }),
  },
  {
    id: "jianying.place", app: "jianying", platform: "darwin", concurrency: "shared", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "place", "timeline", "clip", "media", "素材", "时间轴"],
    description: "Place media files onto the Jianying timeline at exact timestamps (seek playhead + card '+').",
    inputSchema: {
      type: "object", required: ["clips"], additionalProperties: false,
      properties: {
        clips: {
          type: "array", minItems: 1,
          items: { type: "object", required: ["name", "at"], properties: { name: { type: "string", minLength: 1 }, at: TIME } },
        },
        fps: FPS,
      },
    },
    notes: "Calibrate the timeline first. Safe to share across concurrent cursors; playhead seeks serialize per app.",
    example: { action_id: "jianying.place", input: { clips: [{ name: "voice.wav", at: 0.5 }], fps: 30 } },
    toStep: (input) => ({ jianying: { place: input.clips, ...(input.fps ? { fps: input.fps } : {}) } }),
  },
  {
    id: "jianying.cut", app: "jianying", platform: "darwin", concurrency: "shared", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "cut", "split", "clip", "分割", "剪辑"],
    description: "Split a Jianying timeline clip at one or more timestamps.",
    inputSchema: {
      type: "object", required: ["clip", "at"], additionalProperties: false,
      properties: {
        clip: { type: "string", minLength: 1, description: "Clip media filename" },
        at: { type: "array", minItems: 1, items: TIME, description: "Split timestamps" },
        fps: FPS,
      },
    },
    notes: "Jianying's split button cuts every clip under the playhead, so run cuts while the target clip is alone on the timeline.",
    example: { action_id: "jianying.cut", input: { clip: "picture.mp4", at: [2.5, 5.0], fps: 30 } },
    toStep: (input) => ({ jianying: { cut: { clip: input.clip, at: input.at }, ...(input.fps ? { fps: input.fps } : {}) } }),
  },
  {
    id: "jianying.add", app: "jianying", platform: "darwin", concurrency: "shared", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "add", "card", "media", "playhead", "添加素材"],
    description: "Add media cards to the Jianying timeline at the current playhead position.",
    inputSchema: {
      type: "object", required: ["files"], additionalProperties: false,
      properties: { files: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } }, fps: FPS },
    },
    notes: "Each file lands on its own track at the current playhead.",
    example: { action_id: "jianying.add", input: { files: ["voice.wav", "bgm.mp3"] } },
    toStep: (input) => ({ jianying: { add: input.files, ...(input.fps ? { fps: input.fps } : {}) } }),
  },
  {
    id: "jianying.snapping", app: "jianying", platform: "darwin", concurrency: "shared", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "snapping", "adsorb", "吸附", "磁吸"],
    description: "Read or toggle Jianying timeline snapping (`read`, `on`, `off`, or `restore`).",
    inputSchema: {
      type: "object", required: ["mode"], additionalProperties: false,
      properties: { mode: { type: "string", enum: ["read", "on", "off", "restore"] } },
    },
    notes: "Turn snapping off before calibrating or aligning clips, then restore afterwards.",
    example: { action_id: "jianying.snapping", input: { mode: "off" } },
    toStep: (input) => ({ jianying: { snapping: input.mode } }),
  },
  {
    id: "jianying.calibrate", app: "jianying", platform: "darwin", concurrency: "shared", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "calibrate", "ruler", "scale", "校准", "时间标尺"],
    description: "Measure the Jianying timeline's points-per-second scale and 0 s origin from ruler clicks.",
    inputSchema: { type: "object", additionalProperties: false, properties: { fps: FPS } },
    notes: "Requires at least one clip on the timeline and snapping turned off; leaves playhead at 0 s.",
    example: { action_id: "jianying.calibrate", input: { fps: 30 } },
    toStep: (input) => ({ jianying: { calibrate: true, ...(input.fps ? { fps: input.fps } : {}) } }),
  },
  {
    id: "jianying.align", app: "jianying", platform: "darwin", concurrency: "shared", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "align", "shift", "move", "clip", "对齐"],
    description: "Move placed Jianying timeline clips to target times using closed-loop shift.",
    inputSchema: {
      type: "object", required: ["clips"], additionalProperties: false,
      properties: {
        clips: {
          type: "array", minItems: 1,
          items: { type: "object", required: ["clip", "at"], properties: { clip: { type: "string", minLength: 1 }, at: TIME, from: TIME } },
        },
        fps: FPS,
      },
    },
    notes: "Requires prior calibration; pass `from` if the service restarted after placing the clip.",
    example: { action_id: "jianying.align", input: { clips: [{ clip: "voice.wav", at: "00:00:01:15" }], fps: 30 } },
    toStep: (input) => ({ jianying: { align: input.clips, ...(input.fps ? { fps: input.fps } : {}) } }),
  },
  {
    id: "jianying.verify", app: "jianying", platform: "darwin", concurrency: "shared", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "verify", "check", "frame", "校验"],
    description: "Verify placed Jianying clips' start times and piece counts against expected values.",
    inputSchema: {
      type: "object", required: ["clips"], additionalProperties: false,
      properties: { clips: { type: "array", minItems: 1, items: { type: "object", required: ["clip"] } }, fps: FPS },
    },
    notes: "Reports playhead-confirmed starts and AX-position estimates per clip.",
    example: { action_id: "jianying.verify", input: { clips: [{ clip: "voice.wav", at: 0.5, dur: 4.2 }], fps: 30 } },
    toStep: (input) => ({ jianying: { verify: input.clips, ...(input.fps ? { fps: input.fps } : {}) } }),
  },
  {
    id: "jianying.plan", app: "jianying", platform: "all", concurrency: "read_only", defaultApp: "com.lemon.lvpro",
    keywords: ["jianying", "剪映", "plan", "schedule", "rebuild", "multi-cursor", "排期", "规划"],
    description: "Generate ordered multi-cursor rebuild calls from a Jianying draft, schedule file, or clip list (no UI).",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        draft: { type: "string", minLength: 1, description: "Draft name or folder path" },
        file: { type: "string", minLength: 1, description: "Path to schedule JSON or draft_content.json" },
        clips: { type: "array", minItems: 1, items: { type: "object", required: ["name", "at"] } },
        fps: FPS,
        only: { type: "array", items: { type: "string" }, description: "Subset of media filenames to include" },
        cursors: { type: "integer", minimum: 1, maximum: 8, description: "Number of concurrent cursors (default 4)" },
      },
    },
    validateExtra: (input) => (!input.draft && !input.file && !input.clips ? ["input: provide one of draft, file, or clips"] : []),
    notes: "Pure local planning; does not launch or inspect Jianying Pro.",
    example: { action_id: "jianying.plan", input: { fps: 30, clips: [{ name: "voice.wav", at: 0.5 }], cursors: 2 } },
    kind: "jianying_plan",
  },
];
