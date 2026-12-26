// Excel capability definitions (src/sheet.js, src/sheetwrite.js, src/sheeticon.js).
import { listPatterns } from "../sheet.js";
import { CHARTS } from "../sheetwrite.js";

export const EXCEL_ACTIONS = [
  {
    id: "excel.write", app: "excel", platform: "darwin", concurrency: "shared", defaultApp: "com.microsoft.Excel",
    keywords: ["excel", "sheet", "write", "cells", "values", "formulas", "table", "表格", "写入"],
    description: "Write values and formulas into Excel cells in the background, cell by cell.",
    inputSchema: {
      type: "object", required: ["rows"], additionalProperties: false,
      properties: {
        at: { type: "string", description: "Top-left cell address (default A1)" },
        rows: { type: "array", minItems: 1, items: { type: "array" }, description: "2D array of values; strings starting with '=' are formulas" },
        header: { type: "boolean", description: "Style the first row as a bold, shaded header" },
        format: { type: "string", description: "Excel number format for body cells (e.g. '#,##0')" },
        header_fill: { type: "string", description: "Header background colour as #RRGGBB" },
        cell_ms: { type: "number", minimum: 0, maximum: 2000, description: "Optional pause between cells in ms" },
      },
    },
    notes: "Runs via Excel AppleScript in the background; multiple write/chart/note/icon plans share Excel concurrently.",
    example: { action_id: "excel.write", input: { at: "A1", header: true, rows: [["City", "Sales"], ["SG", 120], ["Total", "=SUM(B2:B2)"]] } },
    toStep: (input) => ({ write: input }),
  },
  {
    id: "excel.chart", app: "excel", platform: "darwin", concurrency: "shared", defaultApp: "com.microsoft.Excel",
    keywords: ["excel", "sheet", "chart", "graph", "plot", "column", "bar", "line", "pie", "图表"],
    description: "Insert a native Excel chart over a cell range, drawn out from `at` to `to`.",
    inputSchema: {
      type: "object", required: ["data"], additionalProperties: false,
      properties: {
        data: { type: "string", minLength: 1, description: "Source cell range such as 'A1:B8'" },
        type: { type: "string", enum: Object.keys(CHARTS), description: "Chart type (default column)" },
        at: { type: "string", description: "Top-left anchor cell (default A1)" },
        to: { type: "string", description: "Bottom-right anchor cell" },
        title: { type: "string", description: "Optional chart title" },
        frames: { type: "integer", minimum: 1, maximum: 30 },
      },
    },
    notes: "Live-bound to `data`; updates automatically while other cursors keep writing cells.",
    example: { action_id: "excel.chart", input: { data: "A1:B8", type: "column", at: "E2", to: "K16", title: "Sales" } },
    toStep: (input) => ({ chart: input }),
  },
  {
    id: "excel.note", app: "excel", platform: "darwin", concurrency: "shared", defaultApp: "com.microsoft.Excel",
    keywords: ["excel", "sheet", "note", "textbox", "callout", "annotation", "文本框", "批注"],
    description: "Insert a styled text box over an Excel cell range.",
    inputSchema: {
      type: "object", required: ["text"], additionalProperties: false,
      properties: {
        text: { type: "string", minLength: 1, maxLength: 2000, description: "Text box content" },
        at: { type: "string", description: "Top-left anchor cell (default A1)" },
        to: { type: "string", description: "Bottom-right anchor cell" },
        fill: { type: "string", description: "Background colour #RRGGBB" },
        border: { type: "string", description: "Border colour #RRGGBB" },
        color: { type: "string", description: "Text colour #RRGGBB" },
        size: { type: "number", minimum: 1, maximum: 72, description: "Font size in points" },
        frames: { type: "integer", minimum: 1, maximum: 30 },
      },
    },
    notes: "Draws the box over at..to and populates text progressively in the background.",
    example: { action_id: "excel.note", input: { at: "E18", to: "K22", text: "Q4 revenue grew 18%." } },
    toStep: (input) => ({ note: input }),
  },
  {
    id: "excel.icon", app: "excel", platform: "darwin", concurrency: "shared", defaultApp: "com.microsoft.Excel",
    keywords: ["excel", "sheet", "icon", "image", "logo", "picture", "avatar", "图标", "图片"],
    description: "Place rounded image tiles (PNG/JPEG/GIF) into consecutive Excel cells.",
    inputSchema: {
      type: "object", required: ["files"], additionalProperties: false,
      properties: {
        at: { type: "string", description: "Starting cell address (default A1)" },
        files: { type: "array", minItems: 1, items: { type: "string" }, description: "Absolute paths to PNG/JPEG/GIF files (empty string skips a cell)" },
        down: { type: "boolean", description: "Place down a column (true, default) or across a row (false)" },
        size: { type: "number", minimum: 8, maximum: 400, description: "Tile size in points (grows cells to fit)" },
        cell_ms: { type: "number", minimum: 0, maximum: 2000 },
      },
    },
    notes: "Files outside ~/Pictures, ~/Movies, or ~/Music are staged into ~/Pictures/OpenSkydive/icons for Excel's sandbox.",
    example: { action_id: "excel.icon", input: { at: "A2", files: ["/abs/logo.png"], size: 28 } },
    toStep: (input) => ({ icon: input }),
  },
  {
    id: "excel.fill", app: "excel", platform: "darwin", concurrency: "exclusive_app", defaultApp: "com.microsoft.Excel",
    keywords: ["excel", "sheet", "fill", "pixel", "art", "pattern", "christmas-tree", "像素画"],
    description: "Paint a pixel picture (named pattern or custom grid + palette) into square Excel cells.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        pattern: { type: "string", description: "Named pattern under skills/<name>/pattern.json" },
        grid: { type: "array", minItems: 1, items: { type: "string" }, description: "Rows of single-char colour keys ('.' or ' ' empty)" },
        palette: { type: "object", description: "Map of single character to #RRGGBB" },
        cell: { type: "number", minimum: 8, maximum: 40, description: "Square cell size in points (default 20)" },
        row_ms: { type: "number", minimum: 0, maximum: 1000, description: "Delay between rows in ms (default 40)" },
        clear: { type: "boolean", description: "Clear existing formatting in target box (default true)" },
      },
    },
    validateExtra: (input) => (!input.pattern && !input.grid ? ["input: provide either pattern or grid"] : []),
    notes: () => `Available named patterns: ${listPatterns().map((p) => p.name).join(", ") || "none"}. Creates a new sheet if the active sheet is non-empty.`,
    example: { action_id: "excel.fill", input: { pattern: "christmas-tree" } },
    toStep: (input) => ({ fill: input }),
  },
];
