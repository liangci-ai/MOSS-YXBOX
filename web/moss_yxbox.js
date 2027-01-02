import { app } from "../../../scripts/app.js";
import { normalizePalette, openPaletteEditor } from "./yx_palette.js";

const NODE_ID = "MOSS_YXBOX";

const HEIGHT_CACHE_MS = 400;

const TYPE_OBJ = "物体框";
const TYPE_TEXT = "文字框";
const TYPE_CHAR = "角色框";
const TYPES = [TYPE_OBJ, TYPE_TEXT, TYPE_CHAR];
const TYPE_COLOR = { [TYPE_OBJ]: "#4ea1ff", [TYPE_TEXT]: "#ffd166", [TYPE_CHAR]: "#3ddc97" };
const BG_COLOR = "#ffb454";

const GRID = 16;
const HANDLE_TOL = 7;
const HANDLE_SIZE = 7;
// 8 个缩放控制点：四个角 + 四条边的中点
const HANDLES = [
  { dir: "nw", fx: 0, fy: 0 }, { dir: "n", fx: 0.5, fy: 0 }, { dir: "ne", fx: 1, fy: 0 },
  { dir: "e", fx: 1, fy: 0.5 }, { dir: "se", fx: 1, fy: 1 }, { dir: "s", fx: 0.5, fy: 1 },
  { dir: "sw", fx: 0, fy: 1 }, { dir: "w", fx: 0, fy: 0.5 },
];
const WEST_DIRS = new Set(["nw", "w", "sw"]);
const EAST_DIRS = new Set(["ne", "e", "se"]);
const NORTH_DIRS = new Set(["nw", "n", "ne"]);
const SOUTH_DIRS = new Set(["sw", "s", "se"]);
const HANDLE_CURSOR = {
  nw: "nwse-resize", n: "ns-resize", ne: "nesw-resize", e: "ew-resize",
  se: "nwse-resize", s: "ns-resize", sw: "nesw-resize", w: "ew-resize",
};
const DRAG_THRESHOLD = 3;
const MIN_BOX = 16;
const MAX_SIZE = 16384;
const MAX_BG = 64;

const HIDDEN_WIDGETS = new Set(["画布数据"]);

// 背景图输入口的名字：背景图1 … 背景图8（旧版第一个叫「背景图」，仍兼容读回）
const bgSlotName = (index) => `背景图${index + 1}`;
const bgSlotIndex = (name) => {
  const text = String(name || "");
  if (text === "背景图") return 0;
  const match = /^背景图(\d+)$/.exec(text);
  return match ? Math.max(0, parseInt(match[1], 10) - 1) : -1;
};

// 每个参数一个锁：锁上以后，画布上和列表里都不能再改
const BOX_FIELDS = ["type", "text", "desc", "w", "h", "color", "palette", "x", "y"];
const FIELDS = [...BOX_FIELDS, "num"];
// 「导入原图」进来的那张图也住在背景图区，但它是独立身份：
// 不占「背景图N」输入口（伪槽位），不参与 B 编号，尺寸来源里单独有一项。
const SOURCE_KIND = "source";
const SOURCE_LABEL = "原图";
const SOURCE_COLOR = "#c9a6ff";
const MODE_CUSTOM = "自定义尺寸";
const MODE_SCALED = "按缩放规则计算";
const MODE_SOURCE = "按导入原图的原始尺寸";
const MODE_IMAGE_OLD = "按图片原始尺寸";
const MODE_BG_RE = /^按背景图(\d+)的原始尺寸$/;

// 画布比例：一张图都没有时的兜底项 / 「按原图」/ 「按背景图N」（N = 输入口序号）
const ASPECT_AUTO = "按导入的原图或接入的背景图比例";
const ASPECT_SOURCE = "按原图";
const ASPECT_LEGACY = "保持原图";
const ASPECT_BG_RE = /^按背景图(\d+)$/;
const ASPECT_FIXED = ["自定义", "1:1", "5:4", "4:3", "3:2", "16:9", "2:1", "21:9",
  "4:5", "3:4", "2:3", "9:16", "1:2"];

const emptyLocks = (fields = FIELDS) => {
  const out = {};
  for (const key of fields) out[key] = false;
  return out;
};

const CSS = `
.yx-root{position:relative;display:flex;flex-direction:column;gap:6px;width:100%;height:100%;box-sizing:border-box;
  overflow:hidden;padding:7px 7px 21px;background:linear-gradient(180deg,#191a21,#15161b 60%);border:1px solid #23252e;
  border-radius:8px;color:#e7e7ea;font-family:inherit;
  /* 画布容器会给整块 DOM 继承一个「小手」，这里统一改回普通箭头；
     需要 pointer / text / move 的控件各自单独声明，不受影响 */
  cursor:default;}
/* 文本输入仍然要 I 形文本光标（色块 / 复选框保持自己的 pointer） */
.yx-root input:not([type="color"]):not([type="checkbox"]),.yx-root textarea{cursor:text;}
.yx-root select{cursor:pointer;}
.yx-prose{display:flex;flex-direction:column;gap:4px;flex:0 0 auto;}
.yx-prose-label{font-size:11px;color:#8d90a0;letter-spacing:.3px;}
.yx-prose-area{width:100%;box-sizing:border-box;resize:vertical;overflow:auto;min-height:48px;height:64px;
  padding:6px 8px;border:1px solid #34363f;border-radius:7px;background:#141519;color:#e7e7ea;
  font:inherit;font-size:12px;line-height:1.5;outline:none;cursor:text;overscroll-behavior:contain;}
.yx-prose-area:focus{border-color:#3f78ff;background:#12131a;}
.yx-prose-area::placeholder{color:#5d6070;}
.yx-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;color:#c9c9d1;}
.yx-head-label{font-size:12px;opacity:.8;}
.yx-chip{appearance:none;border:1px solid #34363f;background:#1e1f26;color:#c9c9d1;border-radius:7px;
  padding:3px 10px;font-size:12px;line-height:18px;cursor:pointer;transition:background .12s,border-color .12s,color .12s;}
.yx-chip:hover{background:#262832;}
.yx-chip.yx-active{background:#2b5fd9;border-color:#3f78ff;color:#fff;}
.yx-chip.yx-on{background:#262832;color:#fff;border-color:#4a4d5a;}
.yx-chip.yx-drawon{background:#2b5fd9;border-color:#3f78ff;color:#fff;box-shadow:0 0 0 1px rgba(63,120,255,.55);}
.yx-chip.yx-undo{border-color:#ff9f43;color:#ffd8a8;box-shadow:0 0 0 1px rgba(255,159,67,.45),inset 0 0 8px rgba(255,159,67,.12);}
.yx-chip.yx-undo:hover{background:#2a2216;border-color:#ffb85c;}
.yx-chip:disabled{opacity:.45;cursor:not-allowed;box-shadow:none;}
.yx-menu{position:absolute;z-index:40;box-sizing:border-box;width:max-content;overflow:auto;overscroll-behavior:contain;
  min-width:min(172px,var(--yx-menu-width,100%));max-width:var(--yx-menu-width,100%);padding:5px;background:#1b1d24;border:1px solid #3d4150;
  border-radius:9px;box-shadow:0 14px 34px rgba(0,0,0,.6);font-size:12px;color:#d9dce4;user-select:none;}
.yx-menu-title{padding:3px 8px 5px;font-size:11px;color:#8d90a0;border-bottom:1px solid #2c2f3a;margin-bottom:4px;}
.yx-toast{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);max-width:82%;padding:6px 12px;border-radius:6px;background:#262a36;border:1px solid #3b4154;color:#dfe3ee;font-size:12px;line-height:1.5;z-index:60;pointer-events:none;opacity:0;transition:opacity .16s ease;}
.yx-toast.yx-toast-on{opacity:1;}
.yx-menu-item{padding:6px 9px;border-radius:6px;cursor:pointer;overflow-wrap:anywhere;}
.yx-menu-item:hover{background:#282b36;}
.yx-menu-danger{color:#ff8d8d;}
.yx-menu-armed{background:#4a1f1f;color:#ffc9c9;}
.yx-menu-sep{height:1px;background:#2c2f3a;margin:5px 2px;}
.yx-menu-label{padding:4px 8px 2px;font-size:11px;color:#8d90a0;}
.yx-menu-colors{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:2px 7px 5px;}
.yx-ic-swap::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 5.2h8.2'/%3E%3Cpath d='M9.9 3.1 12.2 5.2l-2.3 2.1'/%3E%3Cpath d='M12 10.8H3.8'/%3E%3Cpath d='M6.1 8.7 3.8 10.8l2.3 2.1'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 5.2h8.2'/%3E%3Cpath d='M9.9 3.1 12.2 5.2l-2.3 2.1'/%3E%3Cpath d='M12 10.8H3.8'/%3E%3Cpath d='M6.1 8.7 3.8 10.8l2.3 2.1'/%3E%3C/svg%3E");}
.yx-menu-swatch{width:18px;height:18px;border-radius:5px;border:1px solid rgba(255,255,255,.25);cursor:pointer;padding:0;}
.yx-menu-swatch:hover{transform:scale(1.08);}
.yx-menu-type{appearance:none;background:#20222b;color:#d9dce4;border:1px solid #3a3d4a;border-radius:6px;
  padding:3px 8px;font-size:12px;cursor:pointer;}
.yx-menu-type:hover{background:#2a2d38;}
.yx-item-wrap{padding:0;margin:0;border:0;background:transparent;}
.yx-dragging{opacity:.55;}
.yx-drop-line{position:absolute;left:0;right:0;height:2px;border-radius:2px;background:#4cc2ff;
  box-shadow:0 0 6px rgba(76,194,255,.85);pointer-events:none;z-index:9;}
.yx-row-moving{position:relative;z-index:6;opacity:.96;background:#20222b;border-radius:6px;
  box-shadow:0 10px 26px rgba(0,0,0,.55);outline:1px dashed #5b6070;}
.yx-drag{cursor:grab;touch-action:none;}
.yx-drag:active{cursor:grabbing;}
.yx-info{font-size:11px;color:#a5adc0;border:1px dashed #34363f;border-radius:6px;padding:2px 6px;white-space:nowrap;}
.yx-info b{color:#cfd3dd;font-weight:600;}
.yx-topbar{display:flex;gap:6px;align-items:center;padding:0 2px 4px;}
.yx-topbar > button{white-space:nowrap;}
.yx-layout-options{display:flex;gap:5px;margin-left:auto;align-items:center;white-space:nowrap;}
.yx-layout-options .yx-chip{display:inline-flex;align-items:center;gap:5px;padding-inline:7px;}
.yx-layout-options .yx-chip::before{content:"";width:11px;height:11px;border:1px solid #788399;
  border-radius:3px;box-sizing:border-box;line-height:9px;font-size:10px;}
.yx-layout-options .yx-active::before{content:"✓";color:#214b99;background:#fff;border-color:white;}
.yx-layout-options .yx-chip:focus-visible{outline:2px solid #93beff;outline-offset:1px;}
.yx-topbar .yx-act-layout + .yx-act-image,.yx-topbar .yx-act-image + .yx-act-preset,
.yx-bar > .yx-ic-trash,.yx-bar > .yx-ic-undo{margin-left:5px;}
.yx-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;}
.yx-box-prompts{display:inline-flex;align-items:center;gap:3px;white-space:nowrap;
  margin-left:auto;padding-left:10px;border-left:1px solid #384255;}
.yx-box-prompts .yx-head-label{margin-right:3px;}
.yx-box-prompts .yx-chip{padding-inline:7px;}
.yx-form{display:flex;gap:8px;align-items:center;}
.yx-form-label{font-size:12px;color:#9aa0b0;min-width:64px;}
.yx-input{flex:1 1 auto;min-width:120px;height:26px;background:#0f1015;color:#dfe2ea;border:1px solid #34363f;
  border-radius:7px;padding:0 8px;font-size:12px;box-sizing:border-box;}
.yx-input:focus{outline:none;border-color:#4a90ff;}
.yx-select{height:26px;background:#14151b;color:#dfe2ea;border:1px solid #34363f;border-radius:7px;
  font-size:12px;padding:0 6px;}
.yx-check-row{display:flex;gap:8px;align-items:flex-start;width:100%;font-size:12px;color:#9aa0b0;
  line-height:1.55;cursor:pointer;}
.yx-check-row span{flex:1 1 auto;min-width:0;}
.yx-check-row input{margin:2px 0 0;}
.yx-crumb{display:flex;align-items:center;gap:4px;flex-wrap:wrap;font-size:12px;color:#8d90a0;}
.yx-crumb-btn{appearance:none;background:transparent;border:0;color:#9fc2ff;cursor:pointer;font-size:12px;
  padding:2px 4px;border-radius:5px;}
.yx-crumb-btn:hover{background:#22242c;}
.yx-crumb-sep{opacity:.6;}
.yx-body{max-height:min(52vh,520px);overflow:auto;display:flex;flex-direction:column;gap:8px;
  border:1px solid #262932;border-radius:9px;padding:8px;background:#12131a;}
.yx-folder-list{display:flex;flex-direction:column;gap:4px;}
.yx-folder-row{display:flex;align-items:center;gap:6px;padding:3px 4px;border-radius:7px;}
.yx-folder-row:hover{background:#1b1d25;}
.yx-folder-name{flex:1 1 auto;text-align:left;appearance:none;background:transparent;border:0;color:#dfe2ea;
  font-size:12px;cursor:pointer;padding:3px 4px;border-radius:6px;}
.yx-folder-name:hover{color:#9fc2ff;}
.yx-mini{appearance:none;background:#1d1f27;border:1px solid #34363f;color:#b9bcc7;border-radius:6px;
  font-size:11px;padding:2px 7px;cursor:pointer;}
.yx-mini:hover{background:#262932;}
.yx-mini-danger{color:#ff9d9d;border-color:#4a2b2b;}
.yx-grid{display:grid;grid-template-columns:repeat(var(--yx-cols,3),minmax(0,1fr));gap:7px;}
.yx-preset{position:relative;display:flex;flex-direction:column;gap:3px;padding:7px 8px;border-radius:8px;
  background:#171922;border:1px solid #2a2d38;cursor:pointer;}
.yx-preset:hover{border-color:#3f475c;background:#1b1e28;}
.yx-preset.yx-picked{border-color:#3f78ff;box-shadow:0 0 0 1px rgba(63,120,255,.5);background:#1a2336;}
.yx-preset input{margin:0;}
.yx-preset-name{font-size:12px;color:#e6e8ef;word-break:break-all;padding-right:2px;}
.yx-preset-meta{font-size:11px;color:#8d90a0;word-break:break-all;}
.yx-empty{font-size:12px;color:#8d90a0;margin:2px 0;}
.yx-modal{position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.62);
  display:flex;align-items:center;justify-content:center;}
.yx-card{width:min(760px,88vw);background:#15161d;border:1px solid #333745;border-radius:10px;
  padding:14px;display:flex;flex-direction:column;gap:8px;box-shadow:0 18px 48px rgba(0,0,0,.6);}
.yx-card h3{margin:0;font-size:14px;color:#e6e8ef;font-weight:600;}
.yx-card p{margin:0;font-size:12px;color:#9aa0b0;line-height:1.55;}
.yx-card textarea{width:100%;min-height:260px;resize:vertical;box-sizing:border-box;
  font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.5;
  background:#0f1015;color:#dfe2ea;border:1px solid #34363f;border-radius:8px;padding:8px;}
.yx-card textarea:focus{outline:none;border-color:#4a90ff;}
.yx-card .yx-status{font-size:12px;min-height:16px;color:#ffb86b;}
.yx-card .yx-actions{display:flex;gap:8px;justify-content:flex-end;}
.yx-stage{position:relative;width:100%;background:#111218;border-radius:6px;overflow:hidden;
  border:1px solid #262833;box-shadow:inset 0 0 18px rgba(0,0,0,.35);
  flex:0 0 auto;touch-action:none;user-select:none;}
.yx-canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair;}
.yx-zoombadge{position:absolute;right:8px;bottom:8px;z-index:6;padding:2px 8px;border-radius:5px;
  border:1px solid #3a3d4a;background:rgba(20,22,28,.88);color:#cfd3dc;font-size:11px;line-height:16px;
  font-family:inherit;cursor:pointer;user-select:none;}
.yx-zoombadge:hover{border-color:#5f7fd6;color:#fff;}
.yx-num-in{width:38px;height:22px;background:#1a1b22;color:#dfe2ea;border:1px solid #34363f;border-radius:6px;
  padding:0 3px;font-size:11px;text-align:center;box-sizing:border-box;-moz-appearance:textfield;}
.yx-num-in::-webkit-outer-spin-button,.yx-num-in::-webkit-inner-spin-button{-webkit-appearance:none;margin:0;}
.yx-color-in{width:22px;height:22px;padding:0;border:1px solid #34363f;border-radius:5px;background:#1a1b22;
  cursor:pointer;box-sizing:border-box;}
.yx-color-in::-webkit-color-swatch-wrapper{padding:2px;}
.yx-color-in::-webkit-color-swatch{border:none;border-radius:3px;}
.yx-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:2px 0 4px;}
/* 画布上方的第二行工具条：网格 / 坐标 / 等分线 / 画布区高度（高度输入框仍在最右，字大一点） */
.yx-tools{row-gap:4px;}
.yx-tools .yx-rows-cap{font-size:13px;font-weight:600;color:#c9c9d1;}
.yx-tools .yx-rows-input{width:62px;height:24px;font-size:13px;}
.yx-edit{position:absolute;margin:0;padding:2px 4px;resize:none;outline:none;z-index:5;
  background:rgba(10,11,15,.86);color:#fff;border:2px solid #3f78ff;border-radius:2px;overflow:hidden;
  font-family:inherit;line-height:1.25;box-sizing:border-box;}
.yx-scroll{overflow:auto;box-sizing:border-box;flex:0 0 auto;max-height:none;cursor:default;overscroll-behavior:contain;
  padding-bottom:10px;scrollbar-width:thin;}
.yx-scroll::-webkit-scrollbar{width:10px;height:10px;}
.yx-scroll::-webkit-scrollbar-track{background:transparent;}
.yx-scroll::-webkit-scrollbar-thumb{background:rgba(255,255,255,.22);border-radius:5px;}
.yx-scroll::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.34);}
.yx-scroll::-webkit-scrollbar-corner{background:transparent;}
.yx-scroll:focus{outline:none;}
/* 「显示行数」输入框：钉在操作按钮那一行的最右侧，只统计带编号的行 */
.yx-rows-field{display:flex;align-items:center;gap:4px;margin-left:auto;padding:0 2px;user-select:none;}
.yx-rows-field .yx-rows-cap{font-size:11px;color:#9a9ca6;white-space:nowrap;}
.yx-rows-input{width:52px;height:22px;box-sizing:border-box;background:#12131a;border:1px solid #2a2c37;
  border-radius:4px;color:#e7e7ea;font-size:12px;text-align:center;padding:0 3px;font-family:inherit;}
.yx-rows-input:focus{outline:1px solid #3f78ff;border-color:#3f78ff;}
.yx-table{min-width:0;width:100%;display:flex;flex-direction:column;gap:3px;position:relative;}
.yx-row{display:grid;align-items:center;gap:4px;box-sizing:border-box;
  grid-template-columns:__BG_COLUMNS__;}
.yx-row.yx-header{font-size:11px;color:#9a9ca6;padding:3px 4px;border:1px solid transparent;
  position:sticky;top:0;z-index:3;background:#15161d;}
/* 绘框区用独立列宽表：「重置 / 画布」只在背景图区，调色板只在绘框区；
   顺序：拖拽 整体锁 勾选 编号 | 锁类型 类型 | 锁文字 文字 | 锁描述 描述 |
   锁宽 宽 锁高 高 锁框色 框色 锁调色板 调色板 锁x x 锁y y 显示 删除（共 24 列） */
.yx-row.yx-box-grid{grid-template-columns:__BOX_COLUMNS__;}
/* 竖分隔线：数据行里是一条 1px 的实心小列，表头里是同宽的透明占位（保证列位对齐） */
.yx-sep{align-self:stretch;width:1px;background:rgba(255,255,255,.18);border-radius:1px;}
.yx-sep.yx-sep-h{background:transparent;}
/* 锁图标往它右边的输入框靠近一点（只影响自己的格子，不推挤后面的列） */
.yx-row > .yx-lock{margin-right:-3px;}
/* 背景图区、绘框区各自一个滚动容器，各自吸顶表头 */
.yx-list{display:flex;flex-direction:column;gap:3px;}
.yx-scroll-bg{border-radius:5px;container-type:inline-size;}
.yx-scroll-box{border-radius:5px;container-type:inline-size;}
/* 窄节点缩小列间空隙而不是挤掉文字/描述；极窄时表头和列表一起横向滚动。 */
@container (max-width:1030px){
  .yx-scroll-box .yx-row.yx-box-grid{column-gap:2px;}
  .yx-scroll-box .yx-box-grid > .yx-lock{margin-right:-1px;}
  .yx-scroll-box .yx-header,.yx-scroll-box .yx-rows{min-width:904px;}
  .yx-scroll-bg .yx-row{column-gap:2px;}
  .yx-scroll-bg .yx-row > .yx-lock{margin-right:-1px;}
  .yx-scroll-bg .yx-header,.yx-scroll-bg .yx-rows{min-width:868px;}
}
@container (max-width:903px){
  .yx-scroll-box .yx-row.yx-box-grid{column-gap:1px;}
  .yx-scroll-box .yx-header,.yx-scroll-box .yx-rows{min-width:868px;}
}
.yx-group-note{font-size:11px;opacity:.72;white-space:nowrap;}
.yx-row.yx-header span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;}
/* 表头里的「反选」按钮：贴在「选中」列左边（那一带在表头里本来就空着），
   做成小按钮的样子——有边框、有底、悬停变蓝——一眼能和旁边的小标题文字区分开 */
.yx-head-btn{position:absolute;left:5px;top:50%;transform:translateY(-50%);
  height:16px;padding:0 5px;font-size:10px;line-height:14px;font-family:inherit;
  border:1px solid #3a3f52;border-radius:4px;background:#1d2030;color:#b6bacb;
  cursor:pointer;z-index:4;white-space:nowrap;}
.yx-head-btn:hover{background:#262b3f;border-color:#4d6cff;color:#e8ecff;}
.yx-head-btn:active{background:#2f3757;}
.yx-head-btn:focus-visible{outline:1px solid #4d6cff;}
.yx-item{background:#1c1d24;border:1px solid #262833;border-radius:6px;padding:3px 4px;}
  /* 行内容彼此独立：让浏览器把每一行当成独立的绘制块，缩放时不必整块重排/重绘 */
  .yx-item-wrap{contain:layout style paint;content-visibility:auto;contain-intrinsic-size:auto 34px;}
  /* 交互降级：拖动画布 / 缩放 / 拖动节点时，列表只是不参与光栅化，尺寸和位置都不变，松手立刻恢复 */
  .yx-root.yx-lod .yx-table,.yx-root.yx-lod .yx-scroll,.yx-root.yx-lod .yx-prose-area{display:none;}
.yx-item:hover{background:#23252f;border-color:#343848;}
.yx-item.yx-sel{border-color:#3f78ff;background:#1f2330;}
.yx-item.yx-sel:hover{background:#242a3c;}
.yx-item.yx-hidden-row{opacity:.55;}
.yx-item.yx-bg{background:#201d16;border-color:#38301f;}
.yx-item.yx-bg.yx-sel{border-color:#ffb454;background:#2a2418;}
.yx-item.yx-bg.yx-canvas-row{box-shadow:inset 0 0 0 1px #ffb454;}
.yx-item.yx-item-src{background:#1d1a24;border-color:#43385c;}
.yx-item.yx-item-src.yx-sel{border-color:#c9a6ff;background:#25202f;}
.yx-num-src{color:#c9a6ff;}
.yx-chip.yx-danger{color:#ff6b6b;border-color:#ff6b6b;}
.yx-num{font-size:11px;color:#8d90a0;text-align:center;cursor:pointer;user-select:none;}
.yx-item.yx-sel .yx-num{color:#8fb4ff;}
.yx-item.yx-bg .yx-num{color:#ffb454;}
/* 编号表头格：左边「编号」、右边一颗「重排」小按钮（编号列 64px，放得下） */
.yx-row.yx-header .yx-num-head{display:flex;align-items:center;justify-content:center;gap:1px;
  overflow:visible;white-space:nowrap;}
.yx-num-head-btn{height:14px;padding:0 1px;font-size:9px;line-height:12px;font-family:inherit;
  border:1px solid #3a3f52;border-radius:3px;background:#1d2030;color:#b6bacb;cursor:pointer;
  white-space:nowrap;flex:0 0 auto;}
.yx-num-head-btn:hover{background:#262b3f;border-color:#4d6cff;color:#e8ecff;}
.yx-num-head-btn:active{background:#2f3757;}
.yx-num-head-btn:focus-visible{outline:1px solid #4d6cff;}
/* 编号格：小锁 +（背景图才有 B 前缀）+ 数字框。平时只读（单击选行），双击才进编辑 */
.yx-num-cell{display:flex;align-items:center;justify-content:center;gap:0;min-width:0;overflow:hidden;}
.yx-num-head-btn-arm{background:#3b2f14;border-color:#c9a227;color:#ffe08a;}
.yx-no-input{flex:1 1 auto;width:0;min-width:0;height:18px;box-sizing:border-box;padding:0 2px;
  font-size:11px;font-family:inherit;text-align:center;color:#8d90a0;background:transparent;
  border:1px solid transparent;border-radius:3px;outline:none;}
.yx-item.yx-sel .yx-no-input{color:#8fb4ff;}
.yx-item.yx-bg .yx-no-input{color:#ffb454;}
.yx-no-input:hover{border-color:#343848;}
.yx-no-input:focus{cursor:text;background:#15161d;border-color:#4d6cff;color:#e8ecff;}
.yx-drag{cursor:grab;color:#7c7f8d;font-size:11px;text-align:center;user-select:none;touch-action:none;}
.yx-drag:active{cursor:grabbing;}
.yx-in,.yx-sel-type{width:100%;box-sizing:border-box;background:#12131a;border:1px solid #2a2c37;border-radius:4px;
  color:#e7e7ea;font-size:12px;height:22px;padding:0 3px;font-family:inherit;min-width:0;}
/* 列表行里的宽 / 高 / x / y：保留数字框自带的上下箭头（点箭头可以微调），
   列宽给到 64px 并预留箭头占位，保证箭头和四位数同时放得下 */
.yx-row .yx-in[type=number]{text-align:center;padding:0 1px 0 2px;}
/* 类型下拉框的文字居中，和表头「类型」两个字对齐 */
.yx-sel-type{text-align:center;text-align-last:center;}
.yx-in:focus,.yx-sel-type:focus{outline:1px solid #3f78ff;border-color:#3f78ff;}
.yx-in[disabled],.yx-sel-type[disabled],.yx-color[disabled]{opacity:.4;cursor:not-allowed;}
.yx-field{position:relative;min-width:0;display:flex;}
.yx-field .yx-in{padding-right:14px;}
.yx-fold{position:absolute;right:0;top:1px;width:13px;height:20px;line-height:18px;text-align:center;
  border:none;background:transparent;color:#8d90a0;cursor:pointer;font-size:9px;padding:0;}
.yx-fold:hover{color:#fff;}
.yx-fold.yx-open{color:#8fb4ff;}
.yx-big{width:100%;box-sizing:border-box;background:#12131a;border:1px solid #3f78ff;border-radius:4px;
  color:#e7e7ea;font-size:12px;line-height:1.45;padding:5px 7px;margin-top:3px;resize:vertical;
  min-height:84px;font-family:inherit;}
.yx-big[disabled]{opacity:.45;}
.yx-color{width:100%;height:20px;padding:0;border:1px solid #2a2c37;background:#12131a;border-radius:4px;cursor:pointer;}
.yx-pal-head,.yx-pal-tools{display:flex;align-items:center;gap:8px;min-width:0;}
.yx-pal-head{height:22px;}
.yx-pal-head .yx-prose-label{margin-right:auto;}
.yx-pal-hint{font-size:11px;color:#e3b978;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}
.yx-pal-tools{flex:none;padding:6px 12px;border-bottom:1px solid #2b3444;background:#141a24;}
.yx-pal-tools .yx-pal-hint{flex:1;}
button.yx-pal-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:5px;
  height:22px;margin:0;padding:0 7px;min-width:0;border-radius:5px;border:1px solid #40567a;background:#202d42;
  color:#c6ddff;font:500 11px/1.2 system-ui,sans-serif;cursor:pointer;white-space:nowrap;}
button.yx-pal-btn:not(:disabled):is(:hover,:focus-visible){color:#fff;background:#2a4165;border-color:#82afff;}
button.yx-pal-btn:disabled{cursor:not-allowed;opacity:.52;}
button.yx-pal-btn[hidden]{display:none;}
button.yx-pal-btn.yx-pal-row{width:100%;gap:4px;padding:0 4px;overflow:hidden;font-variant-numeric:tabular-nums;}
.yx-pal-strip{display:flex;flex:0 1 54px;min-width:14px;height:12px;border-radius:3px;overflow:hidden;box-shadow:0 0 0 1px #ffffff32;}
.yx-pal-strip > span{flex:1;}
.yx-pal-btn:not(.yx-pal-row) .yx-pal-strip{width:54px;flex:none;}
.yx-pal-btn > span:empty{display:none;}
.yx-pal-tools .yx-pal-btn{height:25px;font-size:12px;}
.yx-icon{background:transparent;border:none;color:#8d90a0;cursor:pointer;font-size:12px;padding:0;
  line-height:20px;text-align:center;}
.yx-icon:hover{color:#fff;}
.yx-icon.yx-off{color:#4b4d59;}
.yx-icon.yx-danger{color:#ff6b6b;font-size:11px;}
.yx-lock{background:transparent;border:none;cursor:pointer;color:#5c7086;font-size:10px;padding:0;
  line-height:20px;text-align:center;}
.yx-lock.yx-on{color:#ffcf5c;}
.yx-check{width:14px;height:14px;margin:0;accent-color:#3f78ff;cursor:pointer;}
.yx-check[disabled]{opacity:.4;cursor:not-allowed;}
.yx-empty{font-size:11px;color:#7c7f8d;padding:2px 1px;min-height:30px;box-sizing:border-box;}
/* ---- 按键分组配色：主操作(青蓝) / 工具开关(灰→选中偏蓝) / 危险(平时灰,悬停红) ---- */
.yx-chip.yx-act{background:#16233a;border-color:#2f5f9e;color:#a9c4f2;}
.yx-chip.yx-act:hover{background:#1b2c48;border-color:#3f78ff;color:#e2ecff;}
.yx-chip.yx-act.yx-on{background:#22355a;border-color:#4d8fe8;color:#eaf2ff;}
/* 三组按钮各用一种颜色：布局提示词＝蓝、原图＝绿、预设＝琥珀 */
.yx-chip.yx-act-layout{background:#16233a;border-color:#2f5f9e;color:#a9c4f2;}
.yx-chip.yx-act-layout:hover{background:#1b2c48;border-color:#3f78ff;color:#e2ecff;}
.yx-chip.yx-act-editor{margin-left:auto;background:#16233a;border-color:#2f5f9e;color:#a9c4f2;}
.yx-chip.yx-act-editor:hover{background:#1b2c48;border-color:#3f78ff;color:#e2ecff;}
.yx-chip.yx-act-image{background:#142c20;border-color:#2f7a4e;color:#a4dcb6;}
.yx-chip.yx-act-image:hover{background:#183826;border-color:#3fa168;color:#dcf7e5;}
.yx-chip.yx-act-preset{background:#2f240f;border-color:#87652a;color:#f0d8a6;}
.yx-chip.yx-act-preset:hover{background:#3b2e13;border-color:#b3873c;color:#ffedcd;}
.yx-chip.yx-act-image:disabled{background:#191c1a;border-color:#2c3a31;color:#7d8e83;opacity:.75;cursor:not-allowed;}
.yx-chip.yx-tool{color:#b9bcc7;}
.yx-chip.yx-tool.yx-on{background:#243049;border-color:#3d5c8a;color:#dbe7ff;}
.yx-chip.yx-soft-danger{color:#c0c2cb;}
.yx-chip.yx-soft-danger:hover{color:#ff9d9d;border-color:#5a3232;background:#241a1a;}
/* ---- 绘制框类型：永远带一个本类型的小色块，不选中也能一眼分清 ---- */
.yx-chip.yx-type{position:relative;padding-left:21px;}
.yx-chip.yx-type::before{content:"";position:absolute;left:8px;top:50%;width:7px;height:7px;margin-top:-3.5px;
  border-radius:2px;background:#9aa0b0;}
.yx-chip.yx-t-obj::before{background:#4ea1ff;}
.yx-chip.yx-t-text::before{background:#ffd166;}
.yx-chip.yx-t-char::before{background:#3ddc97;}
/* ---- 小图标：用 currentColor 遮罩，不引入外部资源，也不改按钮里的文字 ---- */
.yx-chip.yx-ic{position:relative;padding-left:22px;}
.yx-chip.yx-ic::before{content:"";position:absolute;left:7px;top:50%;width:12px;height:12px;margin-top:-6px;
  background-color:currentColor;opacity:.85;
  -webkit-mask-repeat:no-repeat;-webkit-mask-position:center;-webkit-mask-size:12px 12px;
  mask-repeat:no-repeat;mask-position:center;mask-size:12px 12px;}
.yx-ic-export::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M8 10.5V2.6'/%3E%3Cpath d='M5 5.6 8 2.6l3 3'/%3E%3Cpath d='M2.6 10.4v2A1.6 1.6 0 0 0 4.2 14h7.6a1.6 1.6 0 0 0 1.6-1.6v-2'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M8 10.5V2.6'/%3E%3Cpath d='M5 5.6 8 2.6l3 3'/%3E%3Cpath d='M2.6 10.4v2A1.6 1.6 0 0 0 4.2 14h7.6a1.6 1.6 0 0 0 1.6-1.6v-2'/%3E%3C/svg%3E");}
.yx-ic-import::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M8 2.6v8'/%3E%3Cpath d='M5 7.6 8 10.6l3-3'/%3E%3Cpath d='M2.6 10.4v2A1.6 1.6 0 0 0 4.2 14h7.6a1.6 1.6 0 0 0 1.6-1.6v-2'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M8 2.6v8'/%3E%3Cpath d='M5 7.6 8 10.6l3-3'/%3E%3Cpath d='M2.6 10.4v2A1.6 1.6 0 0 0 4.2 14h7.6a1.6 1.6 0 0 0 1.6-1.6v-2'/%3E%3C/svg%3E");}
.yx-ic-save::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M3.6 2.6h8.8v10.8L8 10.4l-4.4 3z'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M3.6 2.6h8.8v10.8L8 10.4l-4.4 3z'/%3E%3C/svg%3E");}
.yx-ic-folder::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M2.4 4.6A1.4 1.4 0 0 1 3.8 3.2h2.9l1.5 1.6h4A1.4 1.4 0 0 1 13.6 6.2v6A1.4 1.4 0 0 1 12.2 13.6H3.8a1.4 1.4 0 0 1-1.4-1.4z'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M2.4 4.6A1.4 1.4 0 0 1 3.8 3.2h2.9l1.5 1.6h4A1.4 1.4 0 0 1 13.6 6.2v6A1.4 1.4 0 0 1 12.2 13.6H3.8a1.4 1.4 0 0 1-1.4-1.4z'/%3E%3C/svg%3E");}
.yx-ic-pencil::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M3 13l.9-2.9 6.4-6.4a1.5 1.5 0 0 1 2.1 2.1l-6.4 6.4z'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M3 13l.9-2.9 6.4-6.4a1.5 1.5 0 0 1 2.1 2.1l-6.4 6.4z'/%3E%3C/svg%3E");}
.yx-ic-layers::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M8 2.4 2.4 5.4 8 8.4l5.6-3z'/%3E%3Cpath d='M2.4 9.2 8 12.2l5.6-3'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M8 2.4 2.4 5.4 8 8.4l5.6-3z'/%3E%3Cpath d='M2.4 9.2 8 12.2l5.6-3'/%3E%3C/svg%3E");}
.yx-ic-grid::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.4'%3E%3Cpath d='M5.6 2.6v10.8M10.4 2.6v10.8M2.6 5.6h10.8M2.6 10.4h10.8'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.4'%3E%3Cpath d='M5.6 2.6v10.8M10.4 2.6v10.8M2.6 5.6h10.8M2.6 10.4h10.8'/%3E%3C/svg%3E");}
.yx-ic-axes::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.2 13.2V3.4M3.2 13.2h9.8'/%3E%3Cpath d='M1.9 4.9 3.2 3l1.3 1.9'/%3E%3Cpath d='M11.5 14.5l1.9-1.3-1.9-1.3'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.2 13.2V3.4M3.2 13.2h9.8'/%3E%3Cpath d='M1.9 4.9 3.2 3l1.3 1.9'/%3E%3Cpath d='M11.5 14.5l1.9-1.3-1.9-1.3'/%3E%3C/svg%3E");}
.yx-ic-select::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linejoin='round' stroke-linecap='round'%3E%3Cpath d='M2.8 4.6h8.4v8.4H2.8z' stroke-dasharray='2 1.6'/%3E%3Cpath d='M5.4 8.2 7 9.8l3.4-3.6'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linejoin='round' stroke-linecap='round'%3E%3Cpath d='M2.8 4.6h8.4v8.4H2.8z' stroke-dasharray='2 1.6'/%3E%3Cpath d='M5.4 8.2 7 9.8l3.4-3.6'/%3E%3C/svg%3E");}
.yx-ic-images::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linejoin='round'%3E%3Cpath d='M5.6 3.4h7v7'/%3E%3Cpath d='M3.4 5.4h7v7h-7z'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linejoin='round'%3E%3Cpath d='M5.6 3.4h7v7'/%3E%3Cpath d='M3.4 5.4h7v7h-7z'/%3E%3C/svg%3E");}
.yx-ic-eye::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round'%3E%3Cpath d='M2.4 8S4.6 4.2 8 4.2 13.6 8 13.6 8 11.4 11.8 8 11.8 2.4 8 2.4 8z'/%3E%3Cpath d='M2.8 13.2 13.2 2.8'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round'%3E%3Cpath d='M2.4 8S4.6 4.2 8 4.2 13.6 8 13.6 8 11.4 11.8 8 11.8 2.4 8 2.4 8z'/%3E%3Cpath d='M2.8 13.2 13.2 2.8'/%3E%3C/svg%3E");}
.yx-ic-trash::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.2 4.8h9.6'/%3E%3Cpath d='M5.6 4.8V3.2h4.8v1.6'/%3E%3Cpath d='M4.4 4.8 5 13.2h6l.6-8.4'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.2 4.8h9.6'/%3E%3Cpath d='M5.6 4.8V3.2h4.8v1.6'/%3E%3Cpath d='M4.4 4.8 5 13.2h6l.6-8.4'/%3E%3C/svg%3E");}
.yx-ic-undo::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 4.6 3 7.6l3 3'/%3E%3Cpath d='M3 7.6h6.2a3.1 3.1 0 0 1 0 6.2H7.4'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 4.6 3 7.6l3 3'/%3E%3Cpath d='M3 7.6h6.2a3.1 3.1 0 0 1 0 6.2H7.4'/%3E%3C/svg%3E");}
.yx-ic-redo::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M10 4.6 13 7.6l-3 3'/%3E%3Cpath d='M13 7.6H6.8a3.1 3.1 0 0 0 0 6.2h1.8'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M10 4.6 13 7.6l-3 3'/%3E%3Cpath d='M13 7.6H6.8a3.1 3.1 0 0 0 0 6.2h1.8'/%3E%3C/svg%3E");}
/* ---- 列表底部收口 + 底部状态栏 ---- */
.yx-scroll{border-radius:5px;}
.yx-statusbar{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:10px;
  margin-top:1px;padding:4px 5px 1px;border-top:1px solid #262932;font-size:11px;line-height:14px;
  color:#8b8e9c;white-space:nowrap;overflow:hidden;user-select:none;}
.yx-sb-group{display:flex;align-items:center;gap:7px;flex:none;font-variant-numeric:tabular-nums;}
.yx-sb-perf{min-width:0;overflow:hidden;text-overflow:ellipsis;}
.yx-statusbar b{color:#cfd3dd;font-weight:600;}
.yx-statusbar .yx-sb-sep{color:#494c58;}
.yx-statusbar .yx-sb-ver{color:#9fc2ff;}
/* ---- 列表分区：背景图区（上） / 绘框区（下），两块各自有标题与表头 ---- */
.yx-table.yx-rows{gap:3px;}
.yx-group{display:flex;align-items:center;gap:6px;height:22px;padding:0 5px;border-radius:5px;
  font-size:11px;line-height:22px;user-select:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.yx-group b{font-weight:600;}
.yx-group-bg{background:rgba(255,180,84,.10);border:1px solid rgba(255,180,84,.30);color:#ffcf8a;}
.yx-group-box{background:rgba(78,161,255,.10);border:1px solid rgba(78,161,255,.28);color:#a9c8ff;}
.yx-row.yx-bg-head{color:#c9a06a;background:#1a1712;border-color:#2a2318;z-index:2;}
.yx-row.yx-bg-head span{text-align:center;}
`;

/* 皮肤层：见 SKIN_CSS（只改观感） */
const SKIN_CSS = `
/* ==================== 皮肤层（v1.1.0 新增：只改观感，不改尺寸与结构） ====================
   全部规则只使用颜色 / 渐变 / 圆角 / 阴影 / 过渡，绝不改 padding、height、font-size、
   border-width、margin —— 列表行高、工具条高度、状态栏高度都由原有规则决定，保持一致。 */
/* 主面板的小标题更清楚一点 */
.yx-head-label{color:#8f9bb3;letter-spacing:.4px;}
/* 工具条：做成一条淡淡的浮起卡片 */
.yx-bar.yx-tools{background:linear-gradient(180deg,rgba(31,39,54,.55),rgba(18,22,31,.22));
  border-radius:10px;box-shadow:inset 0 0 0 1px rgba(96,126,186,.14);}
/* 按钮：统一的玻璃质感 + 悬停微抬（transform 不影响布局尺寸） */
.yx-chip{background:linear-gradient(180deg,#242b38,#1b202a);border-color:#333d4e;color:#c8d2e2;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.05);}
.yx-chip:hover{background:linear-gradient(180deg,#2c3442,#212838);border-color:#4c5e7e;color:#e9effb;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.08),0 3px 10px rgba(0,0,0,.35);transform:translateY(-1px);}
.yx-chip.yx-on,.yx-chip.yx-tool.yx-on{background:linear-gradient(180deg,#27344f,#1f2942);border-color:#42608f;
  color:#e2ecff;box-shadow:0 0 0 1px rgba(79,140,255,.28),inset 0 1px 0 rgba(255,255,255,.08);}
.yx-chip.yx-active,.yx-chip.yx-drawon{background:linear-gradient(180deg,#3f7cff,#2b5fd9);border-color:#67a0ff;color:#fff;
  box-shadow:0 0 0 1px rgba(103,160,255,.55),0 4px 14px rgba(40,95,220,.38);}
.yx-chip.yx-undo{background:linear-gradient(180deg,#33291a,#2a2216);border-color:#e09540;color:#ffd8a8;
  box-shadow:0 0 0 1px rgba(224,149,64,.4),inset 0 0 10px rgba(224,149,64,.12);}
/* 三组主操作：蓝 / 绿 / 琥珀，各带一层渐变 */
.yx-chip.yx-act-layout{background:linear-gradient(180deg,#1c2d4b,#16233a);border-color:#3869b3;color:#b8cff7;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.06);}
.yx-chip.yx-act-layout:hover{background:linear-gradient(180deg,#22355a,#1a2b48);border-color:#4f8cff;color:#eaf2ff;}
.yx-chip.yx-act-editor{background:linear-gradient(180deg,#1c2d4b,#16233a);border-color:#3869b3;color:#b8cff7;}
.yx-chip.yx-act-editor:hover{background:linear-gradient(180deg,#22355a,#1a2b48);border-color:#4f8cff;color:#eaf2ff;}
.yx-chip.yx-act-image{background:linear-gradient(180deg,#193627,#14291f);border-color:#358052;color:#abe2bc;}
.yx-chip.yx-act-image:hover{background:linear-gradient(180deg,#1d402e,#173225);border-color:#3fa168;color:#e2f8ea;}
.yx-chip.yx-act-preset{background:linear-gradient(180deg,#3a2c12,#2c210e);border-color:#916b2c;color:#f3ddaf;}
.yx-chip.yx-act-preset:hover{background:linear-gradient(180deg,#473613,#352812);border-color:#b3873c;color:#fff1cf;}
.yx-chip.yx-soft-danger:hover{background:linear-gradient(180deg,#2d1e1e,#241a1a);border-color:#6b3a3a;color:#ffb3b3;}
/* 描述框 / 输入框：柔和内凹 + 聚焦时一圈光 */
.yx-prose-area{background:linear-gradient(180deg,#121722,#0f131a);border-color:#2f3a4c;border-radius:9px;}
.yx-prose-area:focus{border-color:#4f8cff;background:#101622;
  box-shadow:0 0 0 3px rgba(79,140,255,.16),inset 0 0 0 1px rgba(79,140,255,.2);}
.yx-prose-label{color:#7f8ba3;letter-spacing:.5px;}
/* 列表行：卡片化 + 选中发光 */
.yx-item{background:linear-gradient(180deg,#1b2029,#171b23);border-color:#262e3c;border-radius:7px;}
.yx-item:hover{background:linear-gradient(180deg,#212836,#1b2029);border-color:#37455c;box-shadow:0 2px 8px rgba(0,0,0,.3);}
.yx-item.yx-sel{border-color:#4f8cff;background:linear-gradient(180deg,#1c2436,#182031);
  box-shadow:0 0 0 1px rgba(79,140,255,.35),0 3px 12px rgba(12,26,60,.45);}
.yx-item.yx-sel:hover{background:linear-gradient(180deg,#212b41,#1b2434);}
.yx-item.yx-bg{background:linear-gradient(180deg,#231d14,#1b1712);border-color:#3a3220;}
.yx-item.yx-bg.yx-sel{border-color:#f0b464;background:linear-gradient(180deg,#2b2416,#221c11);
  box-shadow:0 0 0 1px rgba(240,180,100,.35),0 3px 12px rgba(64,44,12,.45);}
.yx-item.yx-bg.yx-canvas-row{box-shadow:inset 0 0 0 1px #f0b464,0 0 14px rgba(240,180,100,.26);}
.yx-item.yx-item-src{background:linear-gradient(180deg,#221c2c,#1b1623);border-color:#463a63;}
.yx-item.yx-item-src.yx-sel{border-color:#b98cff;background:linear-gradient(180deg,#271f35,#201828);
  box-shadow:0 0 0 1px rgba(185,140,255,.35),0 3px 12px rgba(50,30,90,.45);}
/* 分区标题：左侧一条同色亮条（inset 阴影不占布局） */
.yx-group{border-radius:7px;}
.yx-group-bg{background:linear-gradient(90deg,rgba(240,180,100,.17),rgba(240,180,100,.05));
  border-color:rgba(240,180,100,.34);color:#f6c682;box-shadow:inset 2px 0 0 #f0b464;}
.yx-group-box{background:linear-gradient(90deg,rgba(79,140,255,.18),rgba(79,140,255,.05));
  border-color:rgba(79,140,255,.34);color:#aac9ff;box-shadow:inset 2px 0 0 #4f8cff;}
/* 吸顶表头：深色玻璃条 */
.yx-row.yx-header{background:linear-gradient(180deg,#1e2533,#171d27);border-color:rgba(96,126,186,.2);
  color:#95a2bb;letter-spacing:.2px;}
.yx-row.yx-bg-head{background:linear-gradient(180deg,#251e14,#1b1710);border-color:rgba(240,180,100,.24);color:#d6ac6e;}
/* 表头里的小按钮 */
.yx-head-btn,.yx-num-head-btn{background:linear-gradient(180deg,#232c3d,#1b2331);border-color:#3a4760;color:#c2cddf;}
.yx-head-btn:hover,.yx-num-head-btn:hover{background:linear-gradient(180deg,#2b3650,#222b3c);border-color:#4f8cff;color:#eef4ff;}
.yx-num-head-btn-arm{background:linear-gradient(180deg,#46381a,#3a2f14);border-color:#c9a227;color:#ffe08a;}
/* 行内输入框：只换颜色，尺寸一丝不动 */
.yx-in,.yx-sel-type{background:#121722;border-color:#2b3444;color:#e4eaf5;}
.yx-in:focus,.yx-sel-type:focus{border-color:#4f8cff;box-shadow:0 0 0 2px rgba(79,140,255,.2);}
.yx-no-input:focus{background:#121722;border-color:#4f8cff;box-shadow:0 0 0 2px rgba(79,140,255,.2);color:#eef4ff;}
.yx-color{border-color:#2b3444;}
.yx-lock.yx-on{color:#ffd166;text-shadow:0 0 7px rgba(255,209,102,.45);}
.yx-big{background:#121722;border-radius:6px;}
/* 状态栏：一条收口玻璃条（加背景不改高度） */
.yx-statusbar{background:linear-gradient(180deg,rgba(25,31,43,.92),rgba(17,21,29,.92));
  border-top-color:#2b3444;border-radius:0 0 7px 7px;}
.yx-statusbar b{color:#dde4f1;}
.yx-statusbar .yx-sb-ver{color:#9fc2ff;font-weight:700;text-shadow:0 0 9px rgba(79,140,255,.4);}
/* 画布区：外圈一层极淡的蓝光 */
.yx-stage{border-radius:9px;border-color:#2d3648;
  box-shadow:inset 0 0 26px rgba(0,0,0,.52),0 0 0 1px rgba(79,140,255,.07),0 4px 16px rgba(0,0,0,.35);}
.yx-zoombadge{background:linear-gradient(180deg,rgba(33,41,57,.96),rgba(20,25,36,.96));
  border-color:#3d4c66;box-shadow:0 2px 9px rgba(0,0,0,.45);}
/* 右键菜单 / 气泡 / 弹窗 */
.yx-menu{background:linear-gradient(180deg,#1e2532,#171c26);border-color:#3a4760;border-radius:11px;
  box-shadow:0 18px 42px rgba(0,0,0,.66),0 0 0 1px rgba(120,150,200,.06);}
.yx-menu-item{border-radius:7px;}
.yx-menu-item:hover{background:linear-gradient(90deg,rgba(79,140,255,.24),rgba(79,140,255,.06));color:#fff;}
.yx-menu-sep{background:#2b3444;}
.yx-menu-type{background:linear-gradient(180deg,#222a38,#1b222d);border-color:#3a4760;color:#dfe6f2;}
.yx-menu-type:hover{background:linear-gradient(180deg,#2a3446,#212a38);}
.yx-toast{background:linear-gradient(180deg,rgba(40,50,68,.98),rgba(27,34,47,.98));border-color:#425272;
  color:#e6ecf8;border-radius:8px;box-shadow:0 10px 28px rgba(0,0,0,.5);}
.yx-card{background:linear-gradient(180deg,#181e28,#131820);border-color:#333d4e;border-radius:14px;
  box-shadow:0 26px 68px rgba(0,0,0,.7),0 0 0 1px rgba(120,150,200,.05);}
.yx-card h3{color:#f1f5fd;}
.yx-card textarea{background:#101520;border-color:#2f3a4c;border-radius:9px;}
.yx-card textarea:focus{border-color:#4f8cff;box-shadow:0 0 0 3px rgba(79,140,255,.16);}
.yx-modal{background:rgba(6,8,12,.68);}
/* 预设卡片 / 小按钮 / 信息条 */
.yx-preset{background:linear-gradient(180deg,#1b212b,#161a22);border-color:#2c3444;border-radius:9px;}
.yx-preset:hover{border-color:#46587a;background:linear-gradient(180deg,#202834,#191e28);
  box-shadow:0 4px 14px rgba(0,0,0,.35);}
.yx-preset.yx-picked{border-color:#4f8cff;background:linear-gradient(180deg,#1e2a44,#18223a);
  box-shadow:0 0 0 1px rgba(79,140,255,.45),0 4px 18px rgba(30,60,140,.35);}
.yx-mini{background:linear-gradient(180deg,#242c3a,#1c222c);border-color:#333d4e;color:#c4cedd;}
.yx-mini:hover{background:linear-gradient(180deg,#2b3546,#222a36);border-color:#46587a;}
.yx-info{border-color:#33405a;background:rgba(30,38,52,.45);}
.yx-menu-swatch{border-color:rgba(255,255,255,.32);}
/* 滚动条：更细腻 */
.yx-scroll::-webkit-scrollbar-thumb{background:linear-gradient(180deg,rgba(144,168,212,.4),rgba(92,112,152,.4));border-radius:5px;}
.yx-scroll::-webkit-scrollbar-thumb:hover{background:rgba(154,178,222,.56);}
.yx-editor-grip{filter:brightness(1.35);}
`;

function css3(value) {
  const text = String(value || "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(text)) {
    return "#" + text.split("").map((ch) => ch + ch).join("");
  }
  if (/^[0-9a-f]{6}$/i.test(text)) return "#" + text.toLowerCase();
  return null;
}

function itemColor(item) {
  if (!item) return TYPE_COLOR[TYPE_OBJ];
  if (item.isBg) return BG_COLOR;
  return css3(item.displayColor) || TYPE_COLOR[item.type] || TYPE_COLOR[TYPE_OBJ];
}

function readSummaryPalette(data) {
  return normalizePalette(data?.summaryPalette ?? data?.summary?.palette ?? data?.summary?.color_palette);
}

// 只有旧工作流/预设用首色画框。显式的空字符串表示「跟随类型」，不能再次迁移。
function readBoxColors(item, legacyCanvas = false) {
  const palette = normalizePalette(item.palette ?? item.color_palette);
  const displayColor = legacyCanvas && !("displayColor" in item) ? palette[0] : css3(item.displayColor);
  return { palette, displayColor: displayColor?.toUpperCase() || "" };
}

function rgba(hex, alpha) {
  const text = (css3(hex) || "#4ea1ff").slice(1);
  const r = parseInt(text.slice(0, 2), 16);
  const g = parseInt(text.slice(2, 4), 16);
  const b = parseInt(text.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function clamp(value, low, high) {
  if (high < low) return low;
  return Math.max(low, Math.min(high, value));
}

function snap(value) {
  return Math.max(0, Math.round(value / GRID) * GRID);
}

function clampSize(value) {
  return clamp(Math.round(value), 16, MAX_SIZE);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  try { node.__yxOwn = true; } catch (_error) { /* 忽略 */ }
  return node;
}

// ---------------------------------------------------------------- 性能计时助手（临时，排查卡顿用）
// 只累加数字，不改变任何行为；没有读数需求时这些函数几乎零开销。
function __yxNow() {
  try { return globalThis.performance.now(); } catch (_error) { return Date.now(); }
}
function __yxPerf() {
  if (!globalThis.__yxPerfData) {
    globalThis.__yxPerfData = { geo: 0, own: 0, longMs: 0, longCount: 0, frames: 0, calls: {}, ms: {} };
  }
  return globalThis.__yxPerfData;
}
function __yxAcc(name, ms) {
  const data = __yxPerf();
  data.calls[name] = (data.calls[name] || 0) + 1;
  data.ms[name] = (data.ms[name] || 0) + ms;
}
// 合帧计数器：必须放在模块顶部（paint() 在初始化早期就会被调用，放中段会触发 const 的 TDZ）。
const __yxPerfCalls = { paint: 0, draw: 0 };
// 框内文字断行缓存：同一条描述、同一字号、同一可用宽度只排一次。
const __yxWrapCache = new Map();
function __yxWrapLines(c, text, maxW, fontSize) {
  const key = fontSize + "|" + Math.round(maxW) + "|" + text;
  const hit = __yxWrapCache.get(key);
  if (hit) return hit;
  const out = [];
  for (const raw of String(text).split("\n")) {
    let rest = raw;
    while (rest) {
      if (c.measureText(rest).width <= maxW) {
        out.push(rest);
        break;
      }
      // 二分找断点：原来是一个字一个字往回缩，长描述时会量几十万次
      let lo = 1;
      let hi = rest.length - 1;
      let best = 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (c.measureText(rest.slice(0, mid)).width <= maxW) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      out.push(rest.slice(0, best));
      rest = rest.slice(best);
    }
  }
  if (__yxWrapCache.size > 200) __yxWrapCache.clear();
  __yxWrapCache.set(key, out);
  return out;
}

// 按「列位」往行里塞格子：遇到要竖线分隔的列位就先插一条 1px 的小列。
// 表头用同一个函数（hiddenSeps=true）插透明占位，这样表头和数据行的列位严格对齐。
function appendCells(parent, cells, seps, hiddenSeps = false) {
  cells.forEach((cell, index) => {
    if (seps && seps.has(index)) {
      const sep = el("div", hiddenSeps ? "yx-sep yx-sep-h" : "yx-sep");
      sep.setAttribute("aria-hidden", "true");
      parent.appendChild(sep);
    }
    parent.appendChild(cell);
  });
  return parent;
}

function newBox(type, x, y, w = GRID * 8, h = GRID * 5) {
  return {
    type,
    x, y, w, h,
    text: "",
    desc: "",
    displayColor: "",
    palette: [],
    hidden: false,
    lock: emptyLocks(),
    isBg: false,
  };
}

// 编号规则：框 01、02…；背景图 B1、B2…
// 新对象永远取「同类里现有最大编号 + 1」，中间删掉的号不回收——否则新画一个框会把
// 剪贴板里记着的「框01」顶掉，粘贴菜单上写的名字就和实际内容对不上了。
function nextLabelNo(list) {
  // 先把老数据里还没编号的对象补上号，否则这里算出来的「最大号」是 0，
  // 新对象就会拿到 01，把已有对象的编号顶下去
  fillMissingNos(list);
  let max = 0;
  for (const item of list || []) {
    const n = Number(item && item.__no) || 0;
    if (n > max) max = n;
  }
  return max + 1;
}

// 老工作流里没有编号：按「最老的先编号」补 1、2、3…
// 列表是「最新的在最上面」（S.boxes[0] 最新），所以要从末尾往前补，
// 保证最下面那个最早的对象拿到 01，新画的永远往后排。
function fillMissingNos(list) {
  const items = (list || []).filter(Boolean);
  const used = new Set();
  for (const item of items) {
    const n = Number(item.__no) || 0;
    if (n > 0) used.add(n);
  }
  let next = 1;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (Number(item.__no) > 0 || item.kind === SOURCE_KIND) continue;
    while (used.has(next)) next += 1;
    item.__no = next;
    used.add(next);
    next += 1;
  }
}

function setup(node) {
  if (node.__yxbox) return;
  // 显示行数的取值规则：只收非负整数；没存过 / 存坏了都按默认 20
  function readRows(raw) {
    const n = Number(raw);
    const blank = raw === undefined || raw === null || raw === "" || !Number.isFinite(n);
    return blank ? 20 : Math.max(0, Math.min(999, Math.round(n)));
  }

  // ---------------------------------------------------------------- 高度缓存（流畅性关键）
  // 前端每画一次节点都会走 arrange() → 本节点 DOM 控件的 computeSize()/getHeight()，
  // 也就是**每帧**问一次「你要多高」。原来这两个回调每次都去量 offsetHeight
  // （chrome 5 个元素 + 列表表头/标题 4 个元素），等于每帧强制同步重排一次整块界面；
  // 工作流里一有本节点，拖拽 / 缩放 / 切换标签都会被这种每帧重排拖慢。
  // 这里把「量出来的高度」缓存成纯数字：只有真正的布局变化（重排、换行、改尺寸）才重新量。
  // ★ 必须按节点隔离：旧版这 4 个变量放在模块顶层，同一工作流里的所有 MOSS 节点共用
  //   同一份缓存，于是「A 画框变高后，B 在 400ms 内来问高度会拿到 A 的数」——表现为
  //   多个节点的高度互相影响（A 每画一个框，B 也跟着长一点）。现在改成每个节点自己一份。
  let chromeCacheAt = 0;
  let chromeCacheValue = 0;
  let desiredCacheAt = 0;
  let desiredCacheValue = 0;
  const invalidateHeightCache = () => {
    chromeCacheAt = 0;
    desiredCacheAt = 0;
  };

  const state = (node.__yxbox = {
    ready: false,
    multi: false,
    // 正在执行工作流：这期间读到的上游空文本不可靠，不能拿来清画布
    executing: false,
    modal: null,
    // 描述框高度：由你拖右下角手柄决定，读不到就按 64 起
    proseH: clamp(Math.round(Number(node.properties?.yxProseH) || 64), 48, 1200),
    // 前置 / 后置提示词：JSON 区间之外的文字，跟着「画布数据」一起存
    prefix: "",
    suffix: "",
    prefixH: clamp(Math.round(Number(node.properties?.yxPrefixH) || 48), 40, 1200),
    suffixH: clamp(Math.round(Number(node.properties?.yxSuffixH) || 48), 40, 1200),
    // 两个分区各自的显示行数：只数自己下面带编号的行，默认各 20
    // （旧版存在 yxShowRows 里的那个统一值已经不用了）
    bgShowRows: readRows(node.properties?.yxBgRows),
    boxShowRows: readRows(node.properties?.yxBoxRows),
    // 画布区显示高度：0 = 自动（老算法），>0 = 用这个固定值
    // v1.0.4 起默认 600：没存过这个值（老工作流 / 新节点）也按 600 显示，存了 0 才是「要自动」
    stageH: clamp(Math.round(Number(node.properties?.yxStageH ?? 600) || 0), 0, 2600),
    // 「导入原图」接口上次导入过的图地址，用来避免每帧重复导入
    imageImportSource: "",
    imageImportOk: false,
    imageStamp: "",
    imageStampUrl: "",
    imageStampAt: 0,
    imageBytes: 0,
    // 只在本次连线成功落图后置位；换文件、同名覆盖、重试都不是重新接线。
    socketImageApplied: false,
    pngFromSocket: false,
    imageImportSeq: 0,
    imageImportBusy: false,
    // 这次导入的原图里有几份排版可挑（「切换排版」按钮用）
    pngCandidates: [],
    pngImageUrl: "",
    // 坐标体系：canvas = 左下角原点、y 向上（老规矩）；draft = 左上角原点、y 向下（和官方草稿 JSON 一致）
    // 只影响「坐标轴怎么画」和「列表里 y 怎么显示/怎么填」，导出与导入识别一律按官方草稿
    coordMode: String(node.properties?.yxCoordMode || "canvas") === "draft" ? "draft" : "canvas",
  });

  // ---------------------------------------------------------------- widgets
  const widget = (name) => (node.widgets || []).find((w) => w.name === name);

  const wData = widget("画布数据");
  const wWidth = widget("画布宽");
  const wHeight = widget("画布高");
  const wMode = widget("画布尺寸来源");
  const wAspect = widget("画布比例");
  const wPropW = widget("比例宽");
  const wPropH = widget("比例高");
  const wBasis = widget("画布缩放基准");
  const wLength = widget("画布缩放长度");
  const wFit = widget("背景图填充方式");
  // 参数改名后旧工作流 / 未重启的后端里还叫旧名，两个名字都认
  const wMult = widget("画布宽高取整倍数") || widget("宽高取整倍数");

  // 参数「显示名」只写 widget.label：界面文字变了，真名不动 ——
  // 工作流存档、API 格式、PNG 信息、预设、连线都不受影响。
  const WIDGET_LABELS = {
    "画布宽": "画布宽（画布尺寸来源选自定义尺寸时生效）",
    "画布高": "画布高（画布尺寸来源选自定义尺寸时生效）",
    "画布比例": "画布比例（画布尺寸来源选按缩放规则计算时生效）",
    "比例宽": "比例宽（选按缩放规则计算且画布比例＝自定义时生效）",
    "比例高": "比例高（选按缩放规则计算且画布比例＝自定义时生效）",
    "画布缩放基准": "画布缩放基准（画布尺寸来源选按缩放规则计算时生效）",
    "画布缩放长度": "画布缩放长度（画布尺寸来源选按缩放规则计算时生效）",
    "画布宽高取整倍数": "画布宽高取整倍数（决定画布取整倍数，以及宽高/缩放长度输入框的吸附步长）",
    "宽高取整倍数": "画布宽高取整倍数（决定画布取整倍数，以及宽高/缩放长度输入框的吸附步长）",
  };
  Object.keys(WIDGET_LABELS).forEach((name) => {
    const w = widget(name);
    if (w) w.label = WIDGET_LABELS[name];
  });

  // 背景图填充方式 = 锁比例 时，拖动/手改尺寸都要求背景图保持原图长宽比
  const ratioLockEnabled = (item) => !!item?.isBg && String(wFit?.value ?? "") === "锁比例";
  const bgRatio = (item) => {
    const w0 = Number(item?.natW) || Number(item?.image?.naturalWidth) || 1;
    const h0 = Number(item?.natH) || Number(item?.image?.naturalHeight) || 1;
    return w0 > 0 && h0 > 0 ? w0 / h0 : 1;
  };

  // ------------------------------------------------------- 坐标体系（左下原点 / 左上原点）
  // 内部存的一直是「左上角原点、y 向下」的画布坐标（和导出、编译一致），
  // 这里只是在显示和输入时做一次换算，两种体系看的是同一份数据。
  const coordIsDraft = () => state.coordMode === "draft";
  const yShown = (item) => {
    const h = Math.max(0, Number(item?.h) || 0);
    return Math.round(coordIsDraft() ? Number(item?.y) || 0 : S.height - ((Number(item?.y) || 0) + h));
  };
  const yFromShown = (item, value) => {
    const h = Math.max(1, Number(item?.h) || 1);
    const v = clamp(Number(value) || 0, 0, Math.max(0, S.height - h));
    return coordIsDraft() ? v : S.height - v - h;
  };
  const coordXTips = () => (coordIsDraft()
    ? "框左上角在画布里的 x 坐标（左上角为原点，向右为正）"
    : "框左下角在画布里的 x 坐标（左下角为原点，向右为正）");
  const coordYTips = () => (coordIsDraft()
    ? "框左上角在画布里的 y 坐标（左上角为原点，向下为正，和导入导出的草稿 JSON 一致）"
    : "框左下角在画布里的 y 坐标（左下角为原点，向上为正）");
  const coordBgXTips = () => (coordIsDraft()
    ? "背景图左上角在画布里的 x 坐标（左上角为原点，向右为正）"
    : "背景图左下角在画布里的 x 坐标（左下角为原点，向右为正）");
  const coordBgYTips = () => (coordIsDraft()
    ? "背景图左上角在画布里的 y 坐标（左上角为原点，向下为正，和导入导出的草稿 JSON 一致）"
    : "背景图左下角在画布里的 y 坐标（左下角为原点，向上为正）");
  let draftCoordBtn = null;
  let axesBtnRef = null;
  const syncCoordButtons = () => {
    const draft = coordIsDraft();
    if (axesBtnRef) {
      axesBtnRef.classList.toggle("yx-on", state.axes !== false && !draft);
      axesBtnRef.title = draft
        ? "切换到画布坐标：左下角为原点，y 向上"
        : "显示 / 隐藏 左下角原点的坐标系刻度";
    }
    if (draftCoordBtn) {
      draftCoordBtn.classList.toggle("yx-on", state.axes !== false && draft);
      draftCoordBtn.title = "草稿 JSON 坐标：左上角为原点、y 向下，和官方草稿 JSON 一致。"
        + "\n打开它会把「画布坐标」那一套自动关掉（两套刻度不能同时画）。"
        + "\n只影响画布上的坐标轴和列表里 y 的显示/输入，导出草稿 JSON、导入识别都不受影响。";
    }
  };
  const setCoordMode = (mode) => {
    state.coordMode = mode === "draft" ? "draft" : "canvas";
    node.properties = node.properties || {};
    node.properties.yxCoordMode = state.coordMode;
    syncCoordButtons();
    refreshRows();
    paint();
  };

  for (const item of node.widgets || []) {
    if (!HIDDEN_WIDGETS.has(item.name)) continue;
    item.hidden = true;
    if (item.options) item.options.hidden = true;
    item.computeSize = () => [0, -4];
    item.draw = () => {};
    if (item.element) item.element.style.display = "none";
  }

  // 关掉 Nodes 2.0 时，被隐藏掉的原生控件在旧渲染里还会被画成一个没有名字的灰色小圆点，
  // 位置正好压在「布局提示词输入」下面，看起来就是「两个半重叠的接口」。
  // 这两个参数只给节点内部用（值照常保存、照常提交给后端），不需要接入点，直接摘掉。
  const HIDDEN_INPUT_NAMES = new Set(["整体描述", "画布数据"]);
  // 只在「关掉 Nodes 2.0」的旧渲染下去摘接入点：新渲染里那两个控件不会画点，
  // 而且新渲染的控件是跟着输入走的，乱删输入反而有把控件弄没的风险。
  const vueNodesEnabled = () => {
    try {
      if (window.LiteGraph?.vueNodesMode === true) return true;
      const value = app.ui?.settings?.getSettingValue?.("Comfy.VueNodes.Enabled");
      return value === true || value === "true";
    } catch (_error) {
      return false;
    }
  };
  let stripTries = 0;
  const stripHiddenInputs = () => {
    if (stripTries >= 8 || vueNodesEnabled()) return;
    let removed = false;
    for (const slot of [...(node.inputs || [])]) {
      if (!HIDDEN_INPUT_NAMES.has(String(slot?.name || ""))) continue;
      if (slot.link != null) continue;   // 真被接了线就保留，不跟用户抢
      const at = (node.inputs || []).indexOf(slot);
      if (at < 0) continue;
      try {
        if (typeof node.removeInput === "function") node.removeInput(at);
        else node.inputs.splice(at, 1);
        removed = true;
      } catch (error) {
        console.warn("[MOSS YXBOX] 清理隐藏参数的接入点失败", error);
      }
    }
    if (removed) {
      stripTries += 1;
      node.setDirtyCanvas?.(true, true);
      node.graph?.setDirtyCanvas?.(true, true);
    }
  };
  stripHiddenInputs();
  setTimeout(stripHiddenInputs, 300);
  setTimeout(stripHiddenInputs, 1500);

  // 顶部「整体描述」照 ComfyUI 自带多行文本框（CLIP 文本编码器）的做法：
  //  · 高度固定（PROSE_FIXED），文字多了就在框内部滚动，绝不因为文字多少去改高度
  //  · 也绝不因为文本框去改节点高度——节点尺寸 100% 由你自己拖，所以随时都能缩回去
  const PROSE_FIXED = 64;
  const PROSE_MAX_GROW = 1200;   // 拉高节点时描述框最多长到这么高
  const PROSE_MIN = PROSE_FIXED;
  const PROSE_MAX = PROSE_FIXED;
  const PROSE_LINE = 20;
  const PROSE_PAD = 18;
  let proseWidget = null;
  let proseAutoPx = PROSE_FIXED;   // 固定高度（保留变量只为兼容老调用）

  // 估算「整段文字按当前宽度排下来要多高」——只读文本 + measureText，不碰布局，不会引起节点高度反复
  let proseMeasureCtx = null;
  try {
    proseMeasureCtx = document.createElement("canvas").getContext("2d");
  } catch (_error) {
    proseMeasureCtx = null;
  }
  // 量文本高度的「尺子」：一个隐藏的 textarea，宽度和字体跟真的输入框一致。
  // 为什么不用输入框自己的 scrollHeight：输入框被拉高后，scrollHeight 会跟着变成
  // 元素高度，于是「高度变高 → 量出来更高 → 再变高」形成正反馈（就是无限伸长）。
  let proseRuler = null;
  let proseRulerKey = "";
  let proseRulerValue = 0;
  const proseRulerHeight = (text, widthPx) => {
    try {
      const area = proseWidget?.inputEl || proseWidget?.element || null;
      if (!area || typeof document === "undefined" || !document.createElement) return 0;
      const key = `${Math.round(widthPx)}|${text}`;
      if (key === proseRulerKey) return proseRulerValue;
      if (!proseRuler) {
        proseRuler = document.createElement("textarea");
        proseRuler.style.position = "absolute";
        proseRuler.style.visibility = "hidden";
        proseRuler.style.left = "-9999px";
        proseRuler.style.top = "0";
        proseRuler.style.resize = "none";
        proseRuler.style.overflow = "hidden";
        proseRuler.style.boxSizing = "border-box";
        proseRuler.style.whiteSpace = "pre-wrap";
        proseRuler.style.wordBreak = "break-word";
        document.body?.appendChild?.(proseRuler);
      }
      const cs = (typeof window !== "undefined" && window.getComputedStyle) ? window.getComputedStyle(area) : null;
      const font = cs?.font || cs?.fontFamily || "";
      if (font) proseRuler.style.font = font;
      if (cs?.lineHeight && cs.lineHeight !== "normal") proseRuler.style.lineHeight = cs.lineHeight;
      if (cs?.padding) proseRuler.style.padding = cs.padding;
      proseRuler.style.width = `${Math.max(60, Math.round(widthPx))}px`;
      proseRuler.value = text;
      proseRulerKey = key;
      proseRulerValue = Number(proseRuler.scrollHeight) || 0;
      return proseRulerValue;
    } catch (_error) {
      return 0;
    }
  };
  const proseTextHeight = () => {
    if (!proseWidget) return PROSE_MIN;
    const text = String(proseWidget.value ?? "");
    if (!text) return PROSE_MIN;
    const availW = Math.max(120, Math.round(node.size?.[0] || 400) - 44);
    // 首选：用隐藏尺子量纯文本高度（跟输入框当前高度无关，不会正反馈）
    const ruled = proseRulerHeight(text, availW);
    if (ruled > 0) {
      const pad = 14;
      return clamp(Math.round(ruled + pad), PROSE_MIN, PROSE_MAX);
    }
    // 次选：直接读原生 textarea 的内容高度（scrollHeight）——按真实换行算到像素，
    // 不会像「行数×行高」那样一级一级跳，输入/删除时高度是连续变化的
    const area = proseWidget.inputEl || proseWidget.element || null;
    const scroll = Number(area?.scrollHeight) || 0;
    if (scroll > 0 && area?.tagName === "TEXTAREA") {
      const pad = 14;
      return clamp(Math.round(scroll + pad), PROSE_MIN, PROSE_MAX);
    }
    if (!proseMeasureCtx) {
      // 没有 measureText 时按「中文 1 字 ≈ 14px」保守估
      const lines = text.split("\n").reduce((acc, line) => acc + Math.max(1, Math.ceil((line.length * 14) / availW)), 0);
      return clamp(Math.round(lines * PROSE_LINE + PROSE_PAD), PROSE_MIN, PROSE_MAX);
    }
    proseMeasureCtx.font = '14px system-ui, "Microsoft YaHei", sans-serif';
    let lines = 0;
    for (const para of text.split("\n")) {
      if (!para) {
        lines += 1;
        continue;
      }
      let cur = 0;
      let count = 1;
      for (const ch of para) {
        const width = proseMeasureCtx.measureText(ch).width;
        if (cur + width > availW && cur > 0) {
          count += 1;
          cur = width;
        } else {
          cur += width;
        }
      }
      lines += count;
    }
    return clamp(Math.round(lines * PROSE_LINE + PROSE_PAD), PROSE_MIN, PROSE_MAX);
  };
  // 描述框高度完全由你自己拖（textarea 右下角手柄），插件只读取、绝不自动改
  const PROSE_MIN_H = 48;
  const proseTextPx = () => PROSE_FIXED;
  const proseHeight = () => clamp(Math.round(state.proseH || PROSE_FIXED), PROSE_MIN_H, PROSE_MAX_GROW);
  const applyProseHeight = () => applyProseBoxHeight();
  const syncProseAuto = () => false;
  void proseTextHeight;
  // 三个描述框加起来占的高度：整体描述 + 前置 + 后置（各带一行小标题）
  function proseTotalHeight() {
    const side = clamp(Math.round(state.prefixH || 48), 40, 1200)
      + clamp(Math.round(state.suffixH || 48), 40, 1200);
    return proseHeight() + side + 2 * (16 + 4) + 2 * 6 + 6; // 整体描述标题含 22px 调色板按钮
  }

  const S = {
    width: clampSize(wWidth?.value ?? 1536),
    height: clampSize(wHeight?.value ?? 1536),
    boxes: [],
    summaryPalette: [],
    bgs: [],          // 按列表顺序（越靠前越上层），每项带 slot = 对应哪个背景图输入口
    selected: new Set(),
    drag: null,
    editing: null,
    rows: new Map(),
    suppress: false,
  };
  // 调试用：控制台里 node.__yxbox.S 就能看到画布状态
  state.S = S;

  // ---------------------------------------------------------------- dom
  const style = document.createElement("style");
  // 列宽表 + 竖分隔线的列位（1px 的独立小列，画在数据行里；表头用同宽透明占位保持对齐）
  const BG_COLS = ["12px", "14px", "26px", "64px", "12px", "minmax(56px,.7fr)", "12px", "minmax(0,2fr)",
    "14px", "minmax(62px,.5fr)", "14px", "minmax(62px,.5fr)", "14px", "54px", "14px", "minmax(62px,.5fr)",
    "14px", "minmax(62px,.5fr)", "24px", "32px", "50px", "24px"];
  const BOX_COLS = ["12px", "14px", "26px", "64px", "12px", "minmax(62px,.7fr)", "12px", "minmax(0,1.1fr)",
    "12px", "minmax(0,1.3fr)", "14px", "minmax(62px,.5fr)", "14px", "minmax(62px,.5fr)", "14px", "28px",
    "14px", "74px",
    "14px", "minmax(62px,.5fr)", "14px", "minmax(62px,.5fr)", "24px", "24px"];
  // 列表整行完整显示所需的最小宽度：固定列宽 + 竖线(1px) + 列间距(4px) + 行内左右 padding(8px)
  const colPx = (col) => {
    const found = /(\d+(?:\.\d+)?)px/.exec(String(col));
    return found ? Number(found[1]) : 0;
  };
  const tableMinWidth = (cols, seps) => {
    let sum = 0;
    for (let i = 0; i < cols.length; i += 1) sum += colPx(cols[i]) + (seps.has(i) ? 1 : 0);
    const cells = cols.length + seps.size;
    return sum + Math.max(0, cells - 1) * 4 + 8;
  };
  // 节点宽度里还要装下节点自身的边距 / 边框 / 插件根容器的 padding，统一留 64px
  const requiredNodeWidth = () => Math.ceil(
    Math.max(tableMinWidth(BG_COLS, BG_SEP), tableMinWidth(BOX_COLS, BOX_SEP)) + 64);

  // 这些列前面要竖线：整体锁 / 选中 / 编号 / 每把锁 / 显示 / 重置 / 画布 / 删除
  const BG_SEP = new Set([1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 19, 20, 21]);
  const BOX_SEP = new Set([1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 23]);
  const columnsOf = (cols, seps) => cols
    .flatMap((col, index) => (seps.has(index) ? ["1px", col] : [col]))
    .join(" ");
  style.textContent = CSS
    .replace("__BG_COLUMNS__", columnsOf(BG_COLS, BG_SEP))
    .replace("__BOX_COLUMNS__", columnsOf(BOX_COLS, BOX_SEP))
    + SKIN_CSS;
  document.head.appendChild(style);

  const root = el("div", "yx-root");
  // Nodes 2.0：前端只对「带 data-capture-wheel="true" 且焦点在其中的元素」放行滚轮，
  // 否则节点里的滚轮会被转发给画布（变成缩放工作流视图）。这是前端自己留的开关。
  root.setAttribute("data-capture-wheel", "true");

  // 鼠标是否停在这个节点上：键盘 Delete / Ctrl+C / Ctrl+V 只在这个节点“热”的时候接管，
  // 免得抢掉 ComfyUI 自己在画布上按 Delete 删节点的操作。
  root.addEventListener("pointerenter", () => {
    state.nodeHot = true;
    state.markHot?.(true);
  });
  root.addEventListener("pointerleave", () => {
    state.nodeHot = false;
    state.markHot?.(false);
  });
  root.addEventListener("pointerdown", () => {
    state.nodeHot = true;
    state.markHot?.(true);
  });

  // 整体描述：照 VMNodes 海报工作台的做法，放在自己的 DOM 里用原生 textarea + resize:vertical，
  // 右下角那两条小斜杠就是浏览器自带的拖拽手柄，往上/往下拖只改这个框自己的高度。
  const proseBox = el("div", "yx-prose");
  const proseLabel = el("div", "yx-prose-label", "整体描述（对整张画面的整体描述）");
  const proseArea = el("textarea", "yx-prose-area");
  proseArea.placeholder = "一句话描述整张画面：主体 / 风格 / 光线 / 氛围";
  proseArea.spellcheck = false;
  const proseHead = el("div", "yx-pal-head");
  const summaryButton = makePaletteButton("yx-pal-summary", () => null);
  const summaryHint = el("span", "yx-pal-hint");
  proseHead.append(proseLabel, summaryHint, summaryButton);
  proseBox.appendChild(proseHead);
  proseBox.appendChild(proseArea);
  root.appendChild(proseBox);
  // ComfyUI 可能重建原生控件。导入、编辑、撤销和导出都使用当前控件，兼容旧名。
  const captionWidget = () => {
    const live = widget("整体描述") || widget("画面描述") || null;
    if (live === proseWidget) return live;
    proseWidget = live;
    if (live) {
      try {
        live.hidden = true;
        live.computeSize = () => [0, -4];
        live.draw = () => {};
        live.options ||= {};
        live.options.hidden = true;
        live.options.minHeight = PROSE_FIXED;
        live.options.maxHeight = PROSE_MAX_GROW;
        if (live.element) live.element.style.display = "none";
      } catch (_error) {
        // 不能调整外观时仍保留控件的读写能力。
      }
    }
    return live;
  };
  const readCaption = () => String(captionWidget()?.value ?? proseArea.value);
  let lastProseText = null;
  const displayCaption = (text) => {
    if (proseArea.value !== text) proseArea.value = text;
    lastProseText = text;
  };
  const writeCaption = (value) => {
    const text = String(value ?? "");
    const target = captionWidget();
    if (target && target.value !== text) target.value = text;
    // 切工作流时画布可能暂时离开页面。即使原生值没变，也要立即同步可见框。
    displayCaption(text);
  };
  displayCaption(readCaption());
  proseArea.addEventListener("input", () => {
    writeCaption(proseArea.value);
    scheduleSideCommit();
    try {
      proseWidget.callback?.(proseArea.value);
    } catch (_error) {
      // 忽略
    }
  });
  for (const type of ["pointerdown", "mousedown", "wheel", "keydown"]) {
    proseArea.addEventListener(type, (event) => event.stopPropagation());
  }
  // 用户拖完手柄 → 记住高度（写进 node.properties，重开工作流还在），并按新高度重排
  const applyProseBoxHeight = () => {
    const height = clamp(Math.round(state.proseH || 64), 48, 1200);
    const px = `${height}px`;
    if (proseArea.style.height !== px) proseArea.style.height = px;
    return height;
  };
  // 只有「真的从输入框上按下、再松开」才量高度：避免普通单击也进来量
  let prosePointerDown = false;
  const syncProseBoxHeight = () => {
    if (!prosePointerDown) return;
    prosePointerDown = false;
    let measured = 0;
    try {
      // 必须用 offsetHeight（CSS 布局像素）：getBoundingClientRect 会带上画布缩放的倍率，
      // 缩到 130% 就每次单击都乘 1.3，缩到 70% 就每次乘 0.7——这就是高度自己一直涨/一直掉的原因
      measured = Math.round(proseArea.offsetHeight || 0);
    } catch (_error) {
      measured = 0;
    }
    if (!measured || measured < 24) return;
    if (Math.abs(measured - (state.proseH || 0)) < 1) return;
    state.proseH = measured;
    node.properties = node.properties || {};
    node.properties.yxProseH = measured;
    layout();
    // 你把输入框拖高了，节点不够高就把节点补到刚够（只会补高，绝不自动压矮）
    try {
      const needed = Math.round(nativeTop() + domDesiredHeight() + 12);
      if (needed > (node.size?.[1] || 0) + 1 && typeof node.setSize === "function") {
        node.setSize([Math.round(node.size?.[0] || 980), needed]);
      }
    } catch (_error) {
      // 忽略
    }
    node.graph?.setDirtyCanvas?.(true, true);
  };
  proseArea.addEventListener("pointerdown", () => {
    prosePointerDown = true;
  });
  try {
    window.addEventListener("pointerup", syncProseBoxHeight, true);
    window.addEventListener("pointercancel", syncProseBoxHeight, true);
  } catch (_error) {
    // 忽略
  }
  applyProseBoxHeight();

  // ------------------------------------------------ 前置 / 后置提示词
  // 布局提示词 = 「前置文字 + 布局 JSON + 后置文字」。这两段不参与布局，
  // 所以单独放输入框，存在「画布数据」里（老工作流没有这两个字段，读出来就是空）。
  const SIDE_MIN_H = 40;
  const makeSideBox = (labelText, placeholder) => {
    const box = el("div", "yx-prose");
    box.appendChild(el("div", "yx-prose-label", labelText));
    const area = el("textarea", "yx-prose-area");
    area.placeholder = placeholder;
    area.spellcheck = false;
    box.appendChild(area);
    for (const type of ["pointerdown", "mousedown", "wheel", "keydown"]) {
      area.addEventListener(type, (event) => event.stopPropagation());
    }
    return { box, area };
  };
  const prefixSide = makeSideBox(
    "前置提示词（JSON 之外，放在最终提示词最前面）",
    "风格 / 画质 / 光照等写在布局 JSON 外面的文字；只有纯 JSON 时留空",
  );
  const suffixSide = makeSideBox(
    "后置提示词（JSON 之外，放在最终提示词最后面）",
    "要跟在布局 JSON 后面的文字；只有纯 JSON 时留空",
  );
  const prefixArea = prefixSide.area;
  const suffixArea = suffixSide.area;
  root.insertBefore(prefixSide.box, proseBox);
  root.insertBefore(suffixSide.box, proseBox.nextSibling);

  const applySideHeights = () => {
    const set = (area, value) => {
      const px = `${clamp(Math.round(value || 48), SIDE_MIN_H, 1200)}px`;
      if (area.style.height !== px) area.style.height = px;
    };
    set(prefixArea, state.prefixH);
    set(suffixArea, state.suffixH);
  };
  const syncSideValues = () => {
    const p = String(state.prefix || "");
    const s = String(state.suffix || "");
    if (prefixArea.value !== p) prefixArea.value = p;
    if (suffixArea.value !== s) suffixArea.value = s;
  };
  // 导入时整组替换（解析出来的前置/后置一起换），避免出现「新 JSON + 旧前后缀」的假组合
  const setSideProse = (nextPrefix, nextSuffix) => {
    let changed = false;
    if (nextPrefix != null && String(nextPrefix) !== String(state.prefix || "")) {
      state.prefix = String(nextPrefix);
      changed = true;
    }
    if (nextSuffix != null && String(nextSuffix) !== String(state.suffix || "")) {
      state.suffix = String(nextSuffix);
      changed = true;
    }
    if (changed) syncSideValues();
    return changed;
  };
  let sideCommitTimer = null;
  const scheduleSideCommit = () => {
    // 工作流可能在输入后立即保存/执行；只合并撤销步骤，不延迟序列化。
    if (wData && !state.suppress) wData.value = serialize();
    try { clearTimeout(sideCommitTimer); } catch (_error) { /* 忽略 */ }
    sideCommitTimer = setTimeout(() => {
      sideCommitTimer = null;
      commit();
    }, 400);
  };
  prefixArea.addEventListener("input", () => {
    state.prefix = prefixArea.value;
    scheduleSideCommit();
  });
  suffixArea.addEventListener("input", () => {
    state.suffix = suffixArea.value;
    scheduleSideCommit();
  });
  // 拖右下角手柄调高度：只量 offsetHeight（getBoundingClientRect 会带上画布缩放倍率）
  let sidePointerDown = false;
  prefixArea.addEventListener("pointerdown", () => { sidePointerDown = true; });
  suffixArea.addEventListener("pointerdown", () => { sidePointerDown = true; });
  const syncSideHeights = () => {
    if (!sidePointerDown) return;
    sidePointerDown = false;
    let changed = false;
    for (const item of [
      { area: prefixArea, key: "prefixH", prop: "yxPrefixH" },
      { area: suffixArea, key: "suffixH", prop: "yxSuffixH" },
    ]) {
      let measured = 0;
      try {
        measured = Math.round(item.area.offsetHeight || 0);
      } catch (_error) {
        measured = 0;
      }
      if (!measured || measured < 24) continue;
      if (Math.abs(measured - (state[item.key] || 0)) < 1) continue;
      state[item.key] = measured;
      node.properties = node.properties || {};
      node.properties[item.prop] = measured;
      changed = true;
    }
    if (!changed) return;
    layout();
    try {
      const needed = Math.round(nativeTop() + domDesiredHeight() + 12);
      if (needed > (node.size?.[1] || 0) + 1 && typeof node.setSize === "function") {
        node.setSize([Math.round(node.size?.[0] || 980), needed]);
      }
    } catch (_error) {
      // 忽略
    }
    node.graph?.setDirtyCanvas?.(true, true);
  };
  try {
    window.addEventListener("pointerup", syncSideHeights, true);
    window.addEventListener("pointercancel", syncSideHeights, true);
  } catch (_error) {
    // 忽略
  }
  applySideHeights();

  // 节点最上方：三组按钮，每组一种颜色（布局提示词 = 蓝、原图 = 绿、预设 = 琥珀）
  const topBar = el("div", "yx-topbar");
  const exportBtn = el("button", "yx-chip yx-act yx-act-layout yx-ic yx-ic-export", "导出布局提示词");
  exportBtn.type = "button";
  exportBtn.title = "显示节点最终输出的布局提示词（与后端编译结果一致），可一键复制";
  exportBtn.addEventListener("click", () => openExport());
  const importBtn = el("button", "yx-chip yx-act yx-act-layout yx-ic yx-ic-import", "导入布局提示词");
  importBtn.type = "button";
  importBtn.title = "粘贴草稿 JSON、编译后的 JSON 或纯描述。尺寸处理由右侧「导入保留画布尺寸」决定。";
  importBtn.addEventListener("click", () => openImport());
  topBar.appendChild(exportBtn);
  topBar.appendChild(importBtn);
  // 「导入原图」：从一张 PNG 的文件信息里找回生成它用的布局提示词，并把这张图当背景图放进来
  const pngBtn = el("button", "yx-chip yx-act yx-act-image yx-ic yx-ic-import", "导入原图");
  pngBtn.type = "button";
  pngBtn.title = "选一张 PNG 原图：还原框、文字和描述，并放入「原图」行。用此按钮导入时，画布尺寸来源和比例都会切回原图。\n"
    + "不管这张图是哪个节点、哪个工作流生成的，只要工作流里某个节点的文本参数带着带 bbox 的布局 JSON，就能导入；只有接在出图链路上的那份会被优先采用。\n"
    + "如果生成这张图用的是自然语言提示词（没有 bbox），会把那段提示词放进「整体描述」，不生成框。\n"
    + "图片被压缩/转存工具抹掉文件信息时读不到。";
  pngBtn.addEventListener("click", () => startPngImport());
  topBar.appendChild(pngBtn);
  // 「切换排版」：这张图里有多份排版时，直接换一份重新导入，不用再选文件
  const switchBtn = el("button", "yx-chip yx-act yx-act-image yx-ic yx-ic-swap", "切换排版");
  switchBtn.type = "button";
  switchBtn.title = "当导入的这张原图里有多份排版、而刚才选的那份不对时，点这里直接换一份（会再弹一次排版列表），不用重新选文件。\n"
    + "对左上角「导入原图」输入口接进来的图同样有效：那张图有多份排版时，这个键也可以直接切换。\n"
    + "图里只有一份排版（或没有布局 JSON）时，这个键是灰的。";
  switchBtn.disabled = true;
  switchBtn.addEventListener("click", () => {
    if (!state.pngCandidates.length) {
      showToast("这张图里没有多份排版可选");
      return;
    }
    openPngChooser(state.pngCandidates, switchBtn, state.pngImageUrl, state.pngFromSocket);
  });
  topBar.appendChild(switchBtn);
  // 只有「这次导入的图确实有多份排版」时才让切换键可用
  const syncLayoutSwitch = () => {
    const usable = state.pngCandidates.length > 1;
    switchBtn.disabled = !usable;
    switchBtn.title = usable
      ? `这张图里有 ${state.pngCandidates.length} 份排版，点这里换一份（不用重新选文件）`
      : "这张图里没有多份排版可选（图里只有一份排版，或没有布局 JSON）";
  };
  const savePresetBtn = el("button", "yx-chip yx-act yx-act-preset yx-ic yx-ic-save", "保存预设");
  savePresetBtn.type = "button";
  savePresetBtn.title = "把当前节点的全部参数、画布上的框和背景图信息保存成一个预设，下次一键还原";
  savePresetBtn.addEventListener("click", () => openSavePreset());
  const managePresetBtn = el("button", "yx-chip yx-act yx-act-preset yx-ic yx-ic-folder", "管理预设");
  managePresetBtn.type = "button";
  managePresetBtn.title = "查看、整理（文件夹）、改名、排序、搜索、加载或删除已保存的预设";
  managePresetBtn.addEventListener("click", () => openPresetManager());
  topBar.appendChild(savePresetBtn);
  topBar.appendChild(managePresetBtn);

  // 和画布一起存档，明确保存 false，才能区分旧工作流和用户主动关闭的开关。
  const layoutOptions = el("div", "yx-layout-options");
  const sizeButtons = new Map();
  const setLayoutOption = (key, enabled) => {
    state[key] = enabled === true;
    const button = sizeButtons.get(key);
    button.classList.toggle("yx-active", state[key]);
    button.setAttribute("aria-pressed", String(state[key]));
  };
  for (const [key, name, hint] of [
    ["exportLayoutSize", "导出附带宽高", "导出按钮和布局提示词输出口都会在编译 JSON 中附加实际画布的 width、height，方便分享和还原。\n坐标和草稿不变。官方标准提示词不含宽高，直接接模型时建议关闭。"],
    ["keepLayoutSize", "导入保留画布尺寸", "关闭：有有效宽高就按 JSON 还原，否则沿用当前画布。\n开启：保留当前尺寸、来源和比例，按宽高分别换算框。\n仅影响下一次按钮或文本接口导入，不影响导入原图。"],
  ]) {
    const button = el("button", "yx-chip", name);
    button.type = "button";
    button.dataset.option = key;
    button.title = hint;
    sizeButtons.set(key, button);
    setLayoutOption(key, false);
    button.addEventListener("click", () => {
      setLayoutOption(key, !state[key]);
      if (wData) wData.value = serialize();
      node.graph?.setDirtyCanvas?.(true, true);
    });
    layoutOptions.appendChild(button);
  }
  topBar.appendChild(layoutOptions);

  const head = el("div", "yx-head");
  // 第二行工具条：网格 / 坐标 / 等分线 / 画布区高度（原来都挤在「只画框」那一行里）
  const toolsRow = el("div", "yx-bar yx-tools");
  // 只画框：打开后在画布上只能画新框，不能选中/拖动/缩放/删除已有内容
  const drawOnlyBtn = el("button", "yx-chip yx-tool yx-ic yx-ic-pencil", "只画框");
  drawOnlyBtn.type = "button";
  drawOnlyBtn.title = "打开后：在画布上只能按当前类型画新框，不能选中 / 拖动 / 缩放 / 删除已有内容，"
    + "方便在已有框内部再画一个框；按住 Shift 或 Alt 拖拽也能临时强制画新框（开关关闭时同样有效）";
  drawOnlyBtn.addEventListener("click", () => {
    setDrawOnly(!state.drawOnly);
  });
  head.appendChild(drawOnlyBtn);
  head.appendChild(el("span", "yx-head-label", "当前绘制框类型"));
  const chips = new Map();
  for (const type of TYPES) {
    const typeClass = type === TYPE_TEXT ? "yx-t-text" : (type === TYPE_CHAR ? "yx-t-char" : "yx-t-obj");
    const chip = el("button", `yx-chip yx-type ${typeClass}`, type);
    chip.type = "button";
    chip.addEventListener("click", () => {
      state.activeType = type;
      for (const [key, value] of chips) value.classList.toggle("yx-active", key === type);
      paint();
      root.dispatchEvent(new Event("yx-type"));
    });
    chips.set(type, chip);
    head.appendChild(chip);
  }

  const canvasInfo = el("span", "yx-info");
  const canvasDimensions = el("b");
  const canvasSource = el("span", "yx-size-source");
  canvasInfo.append("画布 ", canvasDimensions, canvasSource);
  const bgInfo = el("span", "yx-info");
  const gridBtn = el("button", "yx-chip yx-tool yx-on yx-ic yx-ic-grid", "网格");
  gridBtn.type = "button";
  gridBtn.title = "显示 / 隐藏 16 像素网格";
  gridBtn.addEventListener("click", () => {
    state.grid = state.grid === false;
    gridBtn.classList.toggle("yx-on", state.grid !== false);
    paint();
  });
  const axesBtn = el("button", "yx-chip yx-tool yx-on yx-ic yx-ic-axes", "画布坐标");
  axesBtn.type = "button";
  axesBtn.title = "显示 / 隐藏 左下角原点的坐标系刻度";
  axesBtnRef = axesBtn;
  axesBtn.addEventListener("click", () => {
    // 现在画的是草稿 JSON 那一套：点「坐标」就切回左下角原点
    if (coordIsDraft()) {
      state.axes = true;
      setCoordMode("canvas");
      return;
    }
    state.axes = state.axes === false;
    syncCoordButtons();
    paint();
  });
  // 草稿 JSON 坐标：左上角原点、y 向下。和「坐标」互斥，同一时刻只画一套刻度
  draftCoordBtn = el("button", "yx-chip yx-tool yx-ic yx-ic-axes", "草稿坐标");
  draftCoordBtn.type = "button";
  draftCoordBtn.addEventListener("click", () => {
    if (!coordIsDraft()) {
      state.axes = true;
      setCoordMode("draft");
      return;
    }
    state.axes = state.axes === false;
    syncCoordButtons();
    paint();
  });
  syncCoordButtons();
  const multiBtn = el("button", "yx-chip yx-tool yx-ic yx-ic-layers", "多选");
  multiBtn.type = "button";
  multiBtn.title = "打开后，画布与列表里才可以同时选中多个框；关闭时点一下只会选中一个框";
  multiBtn.addEventListener("click", () => {
    state.multi = !state.multi;
    multiBtn.classList.toggle("yx-on", state.multi);
    if (!state.multi && S.selected.size > 1) {
      // 关闭多选：只保留最后选中的那一个
      const keep = [...S.selected].pop();
      S.selected.clear();
      S.selected.add(keep);
      syncRows();
    }
    paint();
  });
  const hDivBtn = el("button", "yx-chip", "横等分");
  hDivBtn.type = "button";
  hDivBtn.title = "打开后按右侧数字画横向等分线（线的条数＝等分数-1）";
  const hDivNum = el("input", "yx-num-in");
  hDivNum.type = "number";
  hDivNum.min = "2";
  hDivNum.max = "20";
  hDivNum.step = "1";
  hDivNum.value = "3";
  hDivNum.title = "横向几等分（2–20）";
  hDivNum.addEventListener("change", () => {
    state.hDiv = Math.max(2, Math.min(20, Math.round(Number(hDivNum.value) || 2)));
    hDivNum.value = String(state.hDiv);
    paint();
  });
  const hDivColor = el("input", "yx-color-in");
  hDivColor.type = "color";
  hDivColor.value = "#ff8a8a";
  hDivColor.title = "横向等分线的颜色（默认淡红色）";
  hDivColor.addEventListener("input", () => {
    state.hDivColor = hDivColor.value;
    paint();
  });
  hDivBtn.addEventListener("click", () => {
    state.hDivOn = !state.hDivOn;
    hDivBtn.classList.toggle("yx-on", state.hDivOn);
    paint();
  });
  // 对角线：两条一起显示，颜色单独可调（默认和等分线一样）
  const diagBtn = el("button", "yx-chip", "对角线");
  diagBtn.type = "button";
  diagBtn.title = "打开后画两条对角线（左上→右下、右上→左下），用来对齐构图的对角线节奏；颜色用右边的色块调";
  const diagColor = el("input", "yx-color-in");
  diagColor.type = "color";
  diagColor.value = "#ff8a8a";
  diagColor.title = "对角线的颜色（默认和等分线一样是淡红色）";
  diagColor.addEventListener("input", () => {
    state.diagColor = diagColor.value;
    paint();
  });
  diagBtn.addEventListener("click", () => {
    state.diagOn = !state.diagOn;
    diagBtn.classList.toggle("yx-on", state.diagOn);
    paint();
  });
  const vDivBtn = el("button", "yx-chip", "竖等分");
  vDivBtn.type = "button";
  vDivBtn.title = "打开后按右侧数字画竖向等分线（线的条数＝等分数-1）";
  const vDivNum = el("input", "yx-num-in");
  vDivNum.type = "number";
  vDivNum.min = "2";
  vDivNum.max = "20";
  vDivNum.step = "1";
  vDivNum.value = "3";
  vDivNum.title = "竖向几等分（2–20）";
  vDivNum.addEventListener("change", () => {
    state.vDiv = Math.max(2, Math.min(20, Math.round(Number(vDivNum.value) || 2)));
    vDivNum.value = String(state.vDiv);
    paint();
  });
  const vDivColor = el("input", "yx-color-in");
  vDivColor.type = "color";
  vDivColor.value = "#ff8a8a";
  vDivColor.title = "竖向等分线的颜色（默认淡红色）";
  vDivColor.addEventListener("input", () => {
    state.vDivColor = vDivColor.value;
    paint();
  });
  vDivBtn.addEventListener("click", () => {
    state.vDivOn = !state.vDivOn;
    vDivBtn.classList.toggle("yx-on", state.vDivOn);
    paint();
  });

  head.appendChild(canvasInfo);
  head.appendChild(bgInfo);
  // 网格往后的一串工具换到第二行（toolsRow），最右边仍是「画布区高度」
  toolsRow.appendChild(gridBtn);
  toolsRow.appendChild(axesBtn);
  toolsRow.appendChild(draftCoordBtn);
  toolsRow.appendChild(diagBtn);
  toolsRow.appendChild(diagColor);
  toolsRow.appendChild(hDivBtn);
  toolsRow.appendChild(hDivNum);
  toolsRow.appendChild(hDivColor);
  toolsRow.appendChild(vDivBtn);
  toolsRow.appendChild(vDivNum);
  toolsRow.appendChild(vDivColor);

  // 和预览图共用一个显示选项，不改变 box.hidden、框内原文或编辑撤销栈。
  const promptGroup = el("div", "yx-box-prompts");
  promptGroup.setAttribute("role", "group");
  promptGroup.setAttribute("aria-label", "框内提示词");
  promptGroup.appendChild(el("span", "yx-head-label", "框内提示词"));
  const promptButtons = new Map();
  const syncBoxPromptMode = (saved) => {
    state.boxPromptMode = promptButtons.has(saved) ? saved : "full";
    for (const [mode, button] of promptButtons) {
      const active = state.boxPromptMode === mode;
      button.classList.toggle("yx-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  };
  for (const [mode, name, hint] of [
    ["full", "完整", "按原来的方式在框内显示文字和描述，内容随框宽换行。"],
    ["brief", "简洁", "每个框只显示一行短摘录，文字框优先显示原文。双击框可编辑原文。"],
    ["hidden", "隐藏", "不显示框内文字和描述，保留框线、编号和调色板色条。不会隐藏框本身。"],
  ]) {
    const button = el("button", "yx-chip", name);
    button.type = "button";
    button.dataset.mode = mode;
    button.title = `${hint}\n画布立即切换，输出预览图在下次运行时同步。提示词和草稿保留原文。`;
    button.addEventListener("click", () => {
      if (state.boxPromptMode === mode) return;
      syncBoxPromptMode(mode);
      if (wData) wData.value = serialize();
      paint();
      node.graph?.setDirtyCanvas?.(true, true);
    });
    promptButtons.set(mode, button);
    promptGroup.appendChild(button);
  }
  syncBoxPromptMode();
  head.appendChild(promptGroup);

  // 画布区高度（方案 A）：填了就按这个高度显示画布区，留空则按窗口预算 + 画布长宽比自动算。
  // 默认留空，所以初始高度和以前完全一样；值存在节点里，跨会话保留。
  const stageHField = el("label", "yx-rows-field");
  stageHField.title = "画布区（绘图区）的显示高度，单位像素。留空 = 自动（按窗口高度预算和画布长宽比算，180–520px）;\n"
    + "填数字 = 固定成这个高度（140–2600px）。拉宽节点画布区变宽、拉长节点不会改它——高度只由这里决定。";
  stageHField.appendChild(el("span", "yx-rows-cap", "画布显示高度"));
  const stageHInput = el("input", "yx-rows-input");
  stageHInput.type = "text";
  stageHInput.inputMode = "numeric";
  stageHInput.maxLength = "4";
  stageHInput.placeholder = "自动";
  stageHInput.title = stageHField.title;
  stageHField.appendChild(stageHInput);
  toolsRow.appendChild(stageHField);
  state.stageHInput = stageHInput;
  stageHInput.value = state.stageH ? String(state.stageH) : "";
  stageHInput.addEventListener("input", () => {
    stageHInput.value = String(stageHInput.value || "").replace(/[^0-9]/g, "").slice(0, 4);
  });
  stageHInput.addEventListener("change", () => applyStageHeightInput());
  stageHInput.addEventListener("blur", () => applyStageHeightInput());
  stageHInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyStageHeightInput();
    }
  });

  const stage = el("div", "yx-stage");
  const canvas = el("canvas", "yx-canvas");
  stage.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  // 「只画框」开关：打开后画布上只认「拉新框」，选中/拖动/缩放/双击/右键/删除全部让路
  const setDrawOnly = (on) => {
    state.drawOnly = !!on;
    drawOnlyBtn.classList.toggle("yx-drawon", state.drawOnly);
    if (state.drawOnly) {
      if (state.editing) commitEdit();
      if (S.selected.size) {
        S.selected.clear();
        syncRows();
      }
      canvas.style.cursor = "crosshair";
    } else {
      canvas.style.cursor = "default";
    }
    paint();
  };

  // 列表拆成两块完全独立的区域：背景图区、绘框区。
  // 各自有自己的标题行、表头、滚动条和「显示行数」，一块再多也不会挤掉另一块。
  const makePanelScroll = (extraClass) => {
    const panel = el("div", `yx-scroll ${extraClass}`);
    // 列表要能拿焦点：2.0 只对「焦点就在 data-capture-wheel 元素里」的情况放行滚轮，
    // 所以按下列表时把焦点收到列表容器上（按在输入框/按钮上时不抢）
    panel.tabIndex = 0;
    panel.setAttribute("data-capture-wheel", "true");
    panel.addEventListener("pointerdown", (event) => {
      const hit = event.target;
      if (hit && typeof hit.closest === "function"
        && hit.closest("input, textarea, select, button")) return;
      try {
        panel.focus({ preventScroll: true });
      } catch (_error) {
        // 忽略
      }
    });
    return panel;
  };
  const list = el("div", "yx-list");
  // —— 背景图区（列表最上面）——
  const bgScroll = makePanelScroll("yx-scroll-bg");
  const bgTitle = el("div", "yx-group yx-group-bg");
  const bgTitleNote = el("span", "yx-group-note", "");
  const bgHead = el("div", "yx-row yx-header yx-bg-head");
  const bgRows = el("div", "yx-table yx-rows");
  bgTitle.appendChild(el("b", null, "背景图区"));
  bgTitle.appendChild(bgTitleNote);
  bgTitle.appendChild(makeRowsInput("bg"));
  bgScroll.appendChild(bgHead);
  bgScroll.appendChild(bgRows);
  // —— 绘框区（在背景图区下方，与它完全独立）——
  const boxScroll = makePanelScroll("yx-scroll-box");
  const boxTitle = el("div", "yx-group yx-group-box");
  const boxTitleNote = el("span", "yx-group-note", "");
  const tableHead = el("div", "yx-row yx-header");
  boxTitle.appendChild(el("b", null, "绘框区"));
  boxTitle.appendChild(boxTitleNote);
  boxTitle.appendChild(makeRowsInput("box"));
  // 列：移动 整体锁 | 选中 编号 | 锁 类型 | 锁 备注 | 锁 宽 | 锁 高 | 锁 压暗 | 锁 x | 锁 y | 显示 重置 画布 删除
  // 背景图区没有「文字」这一列，所以两套列宽表不同（见 CSS 的 .yx-row / .yx-row.yx-box-grid）
  const LABELS = ["", "", "选中", "编号", "", "类型", "", "备注", "", "宽", "", "高", "",
    "压暗%", "", "x", "", "y", "显示", "重置", "作画布", "删除"];
  // 绘框区少「重置 / 画布」两列，其余与背景图区一致（每个字段前面那一格就是它的锁）
  const BOX_LABELS = ["", "", "选中", "编号", "", "类型", "", "文字", "", "描述", "", "宽", "",
    "高", "", "框色", "", "提示词色板", "", "x", "", "y", "显示", "删除"];
  const HEAD_HINT = {
    选中: "勾上＝选中这一行（可多选）",
    编号: "双击编号可手改；点两次「重排」从列表底部开始重新编号。锁定的编号不动，不改变层序或输入口。",
    类型: "绘制框类型：文字框 / 角色框 / 物体框",
    文字: "仅文字框会把这里的内容作为 text 写入布局提示词和草稿。其它类型保留输入，切为文字框后生效。",
    描述: "给模型看的这段画面的描述",
    宽: "宽度，单位像素",
    高: "高度，单位像素",
    框色: "画布和预览图上的框线色，不写入提示词",
    提示词色板: "写入这个框的 palette，显示在框顶色条上，不改变框色",
    x: "左下角的 x 坐标，原点在画布左下角",
    y: "左下角的 y 坐标，原点在画布左下角",
    显示: "眼睛：显示 / 隐藏这一行",
    重置: "背景图：恢复成原始尺寸",
    作画布: "把画布尺寸设成这张背景图的尺寸",
    锁: "整体锁定：位置与尺寸都不能改",
    删除: "删除这一行（点两次才生效）",
  };
  const boxHeadCells = [];
  for (let i = 0; i < BOX_LABELS.length; i += 1) {
    const label = BOX_LABELS[i];
    const span = el("span", null, label);
    if (label && HEAD_HINT[label]) span.title = HEAD_HINT[label];
    else if (i === 1) span.title = "整体锁：锁上后这一行的类型 / 文字 / 描述 / 宽 / 高 / 框色 / 调色板 / x / y 都不能改";
    // 「锁」这几个字从表头去掉了，但那一格仍然是锁的列：悬停仍能看到说明
    else if (i > 1 && label === "") span.title = "锁：锁上 / 解开它右边那个参数（图标在每一行的那一格）";
    boxHeadCells.push(span);
  }
  // 表头也用同一套竖线占位（透明），保证和数据行逐列对齐
  appendCells(tableHead, boxHeadCells, BOX_SEP, true);
  tableHead.classList.add("yx-box-grid");
  // 背景图区表头：直接用 LABELS（已经没有「文字」那一列，备注只有一格）
  const bgHeadCells = [];
  for (let i = 0; i < LABELS.length; i += 1) {
    const label = LABELS[i];
    const span = el("span", null, label);
    if (label === "类型") {
      span.title = "背景图后的数字对应输入口，不随 B 编号或层序改变。原图不占背景图输入口。";
    } else if (label && HEAD_HINT[label]) {
      span.title = HEAD_HINT[label];
    } else if (i === 1) {
      span.title = "整体锁：锁上后这张图的宽 / 高 / x / y / 备注 / 压暗都不能改";
    } else if (i > 1 && label === "") {
      span.title = "锁：锁上 / 解开它右边那个参数（图标在每一行的那一格）";
    }
    bgHeadCells.push(span);
  }
  appendCells(bgHead, bgHeadCells, BG_SEP, true);
  // 「重排」仅重新编号，不移动图层。
  // 编号列从 30px 加宽到 64px 就是为了放下它（以及行里的编号锁 + 数字框）。
  // 重排方向：列表最下面那行（最早画的、画面最下层）＝01 / B1，往上依次 02、03…
  // 按钮要点两次：第一次变成「确认？」，6 秒内再点一次才真的重排（点了别的就取消）。
  const numHeadButtons = {};
  const clearNumArm = (which) => {
    const arm = state.numRenameArm;
    if (!arm || (which && arm.which !== which)) return;
    if (arm.timer) clearTimeout(arm.timer);
    const btn = numHeadButtons[arm.which];
    if (btn) {
      btn.textContent = "重排";
      btn.classList.remove("yx-num-head-btn-arm");
    }
    state.numRenameArm = null;
  };
  const decorateNumHead = (span, which) => {
    if (!span) return;
    span.classList.add("yx-num-head");
    const btn = el("button", "yx-num-head-btn", "重排");
    btn.type = "button";
    btn.title = which === "bg"
      ? "按背景图区当前顺序重排编号：列表最下面是 B1、往上依次 B2、B3…（编号被锁住的行不动，原图不参与）；点两次才执行"
      : "按绘框区当前顺序重排编号：列表最下面是 01、往上依次 02、03…（编号被锁住的行不动）；点两次才执行";
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const arm = state.numRenameArm;
      if (arm && arm.which === which) {
        clearNumArm(which);
        renumberZone(which);
        return;
      }
      clearNumArm();
      btn.textContent = "确认？";
      btn.classList.add("yx-num-head-btn-arm");
      const timer = setTimeout(() => clearNumArm(which), 6000);
      // Node（自测环境）里别让这个定时器拖住进程退出；浏览器里是数字，跳过
      if (timer && typeof timer.unref === "function") timer.unref();
      state.numRenameArm = { which, timer };
    });
    numHeadButtons[which] = btn;
    span.appendChild(btn);
  };
  decorateNumHead(boxHeadCells[3], "box");
  decorateNumHead(bgHeadCells[3], "bg");

  // 表头里的「反选」：背景图区、绘框区各一个，只反选自己那一区的对象。
  // 它是个真按钮（能点、有悬停反馈），所以用按钮样式跟旁边的表头文字区分开。
  function makeHeadInvert(which) {
    const btn = el("button", "yx-head-btn", "反选");
    btn.type = "button";
    btn.title = which === "bg"
      ? "反选背景图：选中的取消、没选中的全部选中（只作用于背景图区，不动绘制框）"
      : "反选绘制框：选中的取消、没选中的全部选中（只作用于绘框区，不动背景图）";
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const items = which === "bg" ? S.bgs.filter(Boolean) : S.boxes.slice();
      if (!items.length) return;
      for (const item of items) {
        if (S.selected.has(item)) S.selected.delete(item);
        else S.selected.add(item);
      }
      if (S.selected.size > 1 && !state.multi) {
        state.multi = true;
        multiBtn.classList.add("yx-on");
      }
      syncBarButtons();
      refreshRows();
      paint();
    });
    return btn;
  }
  const bgInvertBtn = makeHeadInvert("bg");
  const boxInvertBtn = makeHeadInvert("box");
  bgHead.appendChild(bgInvertBtn);
  tableHead.appendChild(boxInvertBtn);

  const rows = el("div", "yx-table yx-rows");
  boxScroll.appendChild(tableHead);
  boxScroll.appendChild(rows);
  // 背景图区在上、绘框区在下，两块各有自己的滚动条
  list.appendChild(bgTitle);
  list.appendChild(bgScroll);
  list.appendChild(boxTitle);
  list.appendChild(boxScroll);

  // 在「列表」和「描述框」里滚轮只滚它们自己：
  // 事件在 document 的捕获阶段就被拦下，不再冒泡到画布，所以不会把整个工作流视图缩放掉。
  // 挂在 document 而不是 root：Nodes 2.0 有时会把节点里的 DOM 内容挡在指针命中之外，
  // 这时事件目标是画布，只能靠坐标判断指针是否落在列表上（否则滚轮会变成缩放）。
  const scrollListByWheel = (list, event) => {
    // 先拦住：画布收到滚轮会把整个工作流视图缩放掉
    event.preventDefault();
    event.stopPropagation();
    const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? Math.max(80, list.clientHeight) : 1;
    list.scrollTop += event.deltaY * unit;
  };
  const pointInPanel = (panel, event) => {
    try {
      const rect = panel.getBoundingClientRect();
      if (!rect || !(rect.width > 0 && rect.height > 0)) return false;
      const x = Number(event.clientX) || 0;
      const y = Number(event.clientY) || 0;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    } catch (_error) {
      return false;
    }
  };
  // 两个分区各自滚动：按指针位置判断落在哪一个区里
  const panelAtPoint = (event) => {
    for (const panel of [bgScroll, boxScroll]) {
      if (pointInPanel(panel, event)) return panel;
    }
    return null;
  };
  // 输入框（包括点开三角后弹出的大输入框）里滚轮只滚这个输入框自己：
  // 只拦住冒泡（不让画布缩放），绝不 preventDefault，也不把它当成「在列表上滚动」。
  const isEditable = (target) => {
    if (!target || typeof target.closest !== "function") return null;
    return target.closest("textarea, input, select, [contenteditable='true'], .yx-prose-area");
  };
  const onWheelCapture = (event) => {
    const target = event.target;
    if (target?.closest?.(".yx-pal-overlay")) return;
    const canClosest = target && typeof target.closest === "function";
    // 文档捕获监听属于当前节点；不能拦截其它节点的输入框或重复滚动其列表。
    const owner = canClosest ? target.closest(".yx-root") : null;
    if (owner && owner !== root) return;
    const editable = isEditable(target);
    if (editable) {
      if (!owner) return;
      event.stopPropagation();
      return;
    }
    if (canClosest && target.closest(".yx-editor,.yx-chat-box,.yx-set-box,.yx-tagact-box,.yx-pv-box,.yx-modal")) return;
    const panel = canClosest ? target.closest(".yx-scroll") : null;
    if (panel) {
      scrollListByWheel(panel, event);
      return;
    }
    if (canClosest && target.closest(".yx-root")) return;
    // 目标不在这个节点里：先用纯算术判断指针是否落在这个节点上，
    // 不在这就直接放过——别为了「可能落在列表上」每个滚轮事件都去 getBoundingClientRect。
    if (pointOutsideNode(event)) return;
    // 2.0 挡在命中之外时的表现：按坐标兜底
    const fallback = panelAtPoint(event);
    if (fallback) scrollListByWheel(fallback, event);
  };
  state.wheelListHandler = onWheelCapture;
  document.addEventListener("wheel", onWheelCapture, { capture: true, passive: false });

  root.appendChild(topBar);
  root.appendChild(head);
  root.appendChild(toolsRow);
  root.appendChild(stage);

  // 绘图区与列表之间的一排操作键
  const tableBar = el("div", "yx-bar");
  const allBoxesBtn = el("button", "yx-chip yx-tool yx-ic yx-ic-select", "全选框");
  allBoxesBtn.type = "button";
  allBoxesBtn.title = "点一下选中所有绘制框（不含背景图），再点一下取消全选";
  const allBgBtn = el("button", "yx-chip yx-tool yx-ic yx-ic-images", "全选背景");
  allBgBtn.type = "button";
  allBgBtn.title = "点一下选中所有背景图，再点一下取消全选";
  const delSelBtn = el("button", "yx-chip yx-soft-danger yx-ic yx-ic-trash", "删除选中");
  delSelBtn.type = "button";
  delSelBtn.title = "删除所有选中的框和背景图（点两次才生效）";
  const hideSelBtn = el("button", "yx-chip yx-tool yx-ic yx-ic-eye", "隐藏选中");
  hideSelBtn.type = "button";
  hideSelBtn.title = "把选中的框 / 背景图隐藏（隐藏后不画在预览里、也不参与提示词编译）。\n"
    + "隐藏和取消隐藏是两个独立按键，藏完可以直接去选别的对象继续藏，不用先恢复。";
  const showSelBtn = el("button", "yx-chip yx-tool yx-ic yx-ic-eye", "取消隐藏选中");
  showSelBtn.type = "button";
  showSelBtn.title = "把选中的对象恢复显示（只要它现在是隐藏状态）。和「隐藏选中」互不影响，随时可点。";

  const syncBarButtons = () => {
    const allBoxesOn = S.boxes.length > 0 && S.boxes.every((box) => S.selected.has(box));
    allBoxesBtn.classList.toggle("yx-on", allBoxesOn);
    allBoxesBtn.textContent = allBoxesOn ? "取消全选框" : "全选框";
    const bgs = S.bgs.filter(Boolean);
    const allBgOn = bgs.length > 0 && bgs.every((bg) => S.selected.has(bg));
    allBgBtn.classList.toggle("yx-on", allBgOn);
    allBgBtn.textContent = allBgOn ? "取消全选背景" : "全选背景";
    // 选中里有没有隐藏的：有就把「取消隐藏选中」点亮，方便一眼看出能恢复
    const anyHidden = [...S.selected].some((item) => item && item.hidden);
    showSelBtn.classList.toggle("yx-on", anyHidden);
  };
  state.syncBar = syncBarButtons;
  state.setDrawOnly = setDrawOnly;

  allBoxesBtn.addEventListener("click", () => {
    const allOn = S.boxes.length > 0 && S.boxes.every((box) => S.selected.has(box));
    if (allOn) {
      for (const box of S.boxes) S.selected.delete(box);
    } else {
      for (const box of S.boxes) S.selected.add(box);
    }
    syncBarButtons();
    refreshRows();
    paint();
  });
  allBgBtn.addEventListener("click", () => {
    const bgs = S.bgs.filter(Boolean);
    const allOn = bgs.length > 0 && bgs.every((bg) => S.selected.has(bg));
    if (allOn) {
      for (const bg of bgs) S.selected.delete(bg);
    } else {
      for (const bg of bgs) S.selected.add(bg);
    }
    syncBarButtons();
    refreshRows();
    paint();
  });
  // ---- 复制 / 粘贴（Ctrl+C / Ctrl+V，右键菜单里也有一份）
  // 剪贴板里永远只有一个对象：复制框会覆盖之前复制的图，复制图也会覆盖之前复制的框。
  let clipboardItem = null;
  const boxLabel = (box) => {
    const no = Number(box?.__no) || 0;
    const fallback = Math.max(1, S.boxes.indexOf(box) + 1);
    return `框${String(no > 0 ? no : fallback).padStart(2, "0")}`;
  };
  const bgLabel = (bg) => (isSourceBg(bg) ? SOURCE_LABEL : `背景图B${Number(bg?.__no) || (Number(bg?.slot) || 0) + 1}`);
  const itemLabel = (item) => (item && item.isBg ? bgLabel(item) : boxLabel(item));
  const clipboardLabel = () => (clipboardItem ? clipboardItem.label : "");

  const copySelection = () => {
    const items = [...S.selected].filter(Boolean);
    if (!items.length) return false;
    // 多选时只复制排在最上面的那个（和画面层级一致）
    const src = items[0];
    if (src.isBg) {
      // 原图那一行绑定的是「导入原图」接口的图，复制出来没有来源，直接不复制
      if (isSourceBg(src)) return false;
      if (src.lockedCanvas) return false;
      clipboardItem = {
        kind: "bg",
        label: bgLabel(src),
        slot: src.slot,
        url: src.url || "",
        x: src.x,
        y: src.y,
        w: src.w,
        h: src.h,
        desc: src.desc || "",
        dim: clamp(Number(src.dim) || 45, 1, 100),
        natW: src.natW,
        natH: src.natH,
        image: src.image || null,
        lock: { ...(src.lock || {}) },
      };
    } else {
      clipboardItem = {
        kind: "box",
        label: boxLabel(src),
        type: src.type,
        x: src.x,
        y: src.y,
        w: src.w,
        h: src.h,
        text: committedText(src).text || "",
        desc: committedText(src).desc || "",
        displayColor: src.displayColor || "",
        palette: [...(src.palette || [])],
      };
    }
    return true;
  };

  const pasteClipboard = () => {
    const src = clipboardItem;
    if (!src) return false;
    const made = [];
    if (src.kind === "bg") {
      const bg = {
        isBg: true,
        // 副本沿用原来那张图的 slot：后端还是拿同一张图，只是换个位置/尺寸再画一遍
        slot: src.slot,
        x: Math.max(0, Math.min(src.x + 16, S.width - Math.min(src.w, S.width))),
        y: Math.max(0, Math.min(src.y + 16, S.height - Math.min(src.h, S.height))),
        w: src.w,
        h: src.h,
        hidden: false,
        desc: src.desc,
        url: src.url,
        dim: clamp(Number(src.dim) || 45, 1, 100),
        lockedCanvas: false,
        lockAll: false,
        lock: { ...src.lock },
        image: src.image || null,
        natW: src.natW,
        natH: src.natH,
      };
      bg.__no = nextLabelNo(S.bgs);
      S.bgs.unshift(bg);
      made.push(bg);
    } else {
      const box = {
        type: src.type,
        x: src.x + 16,
        y: src.y + 16,
        w: src.w,
        h: src.h,
        text: src.text,
        desc: src.desc,
        displayColor: src.displayColor || "",
        palette: [...src.palette],
        hidden: false,
        lock: {},
      };
      // 贴进来如果压出画布，就往回挪到刚好落在画布里
      box.x = Math.max(0, Math.min(box.x, S.width - box.w));
      box.y = Math.max(0, Math.min(box.y, S.height - box.h));
      box.__no = nextLabelNo(S.boxes);
      S.boxes.unshift(box);   // 新框放在最上层，和列表第一行对应
      made.push(box);
    }
    S.selected.clear();
    for (const item of made) S.selected.add(item);
    refreshRows();
    layout();
    commit();
    paint();
    return true;
  };

  // 复制并粘贴：先复制当前选中，再立刻贴一份
  const copyAndPaste = () => {
    if (!copySelection()) return false;
    return pasteClipboard();
  };
  state.copyAndPaste = copyAndPaste;

  // ---- 删除（画布右键菜单、键盘 Delete、工具条按钮三处共用一套二次确认）
  const deleteSelected = () => {
    const boxes = [...S.selected].filter((item) => !item.isBg);
    const bgs = [...S.selected].filter((item) => item.isBg);
    if (!boxes.length && !bgs.length) return false;
    S.boxes = S.boxes.filter((box) => !boxes.includes(box));
    for (const bg of bgs) {
      // 原图那一行没有输入口，直接撤掉
      if (isSourceBg(bg)) {
        S.bgs = S.bgs.filter((item) => item !== bg);
        S.rows.delete(bg);
        continue;
      }
      // 同一个输入口可能被复制出好几份：只有最后一份也删掉时才断线
      const stillUsed = S.bgs.some((item) => item !== bg && item.slot === bg.slot);
      const slot = stillUsed ? null : (node.inputs || []).find((s) => bgSlotIndex(s.name) === bg.slot);
      if (slot && slot.link != null && node.disconnectInput) node.disconnectInput(slot);
      S.bgs = S.bgs.filter((item) => item !== bg);
      S.rows.delete(bg);
    }
    S.selected.clear();
    refreshRows();
    layout();
    commit();
    paint();
    return true;
  };

  // ---- 隐藏 / 取消隐藏（工具条两个按键 + 画布右键菜单共用）
  const hideSelected = () => {
    const items = [...S.selected].filter(Boolean);
    if (!items.length) return false;
    for (const item of items) item.hidden = true;
    // 藏完就清空选中：可以直接接着选别的对象继续藏，不用先恢复
    S.selected.clear();
    syncBarButtons();
    refreshRows();
    commit();
    paint();
    return true;
  };
  const showSelected = () => {
    const items = [...S.selected].filter((item) => item && item.hidden);
    if (!items.length) return false;
    for (const item of items) item.hidden = false;
    syncBarButtons();
    refreshRows();
    commit();
    paint();
    return true;
  };
  state.hideSelected = hideSelected;
  state.showSelected = showSelected;
  let deleteArmed = false;
  let deleteTimer = null;
  const resetDeleteArm = () => {
    deleteArmed = false;
    clearTimeout(deleteTimer);
    delSelBtn.dataset.confirm = "0";
    delSelBtn.textContent = "删除选中";
    delSelBtn.classList.remove("yx-danger");
  };
  // 返回 true 表示这一次点击真的删掉了
  const requestDelete = () => {
    if (!S.selected.size) {
      resetDeleteArm();
      return false;
    }
    if (deleteArmed) {
      resetDeleteArm();
      return deleteSelected();
    }
    deleteArmed = true;
    delSelBtn.dataset.confirm = "1";
    delSelBtn.textContent = "确认删除?";
    delSelBtn.classList.add("yx-danger");
    clearTimeout(deleteTimer);
    deleteTimer = setTimeout(resetDeleteArm, 3000);
    return false;
  };
  delSelBtn.addEventListener("click", () => {
    requestDelete();
  });
  hideSelBtn.addEventListener("click", () => {
    hideSelected();
  });
  showSelBtn.addEventListener("click", () => {
    showSelected();
  });
  tableBar.appendChild(multiBtn);
  tableBar.appendChild(allBoxesBtn);
  tableBar.appendChild(allBgBtn);
  tableBar.appendChild(delSelBtn);
  tableBar.appendChild(hideSelBtn);
  tableBar.appendChild(showSelBtn);

  const undoBtn = el("button", "yx-chip yx-undo yx-ic yx-ic-undo", "撤销");
  undoBtn.type = "button";
  undoBtn.title = "撤销上一步操作（只影响这个节点，最多保留 60 步）";
  undoBtn.addEventListener("click", () => {
    undoStep();
  });
  state.undoBtn = undoBtn;
  tableBar.appendChild(undoBtn);

  const redoBtn = el("button", "yx-chip yx-undo yx-ic yx-ic-redo", "重做");
  redoBtn.type = "button";
  redoBtn.title = "重做刚才撤销的那一步（最多 60 步）";
  redoBtn.addEventListener("click", () => {
    redoStep();
  });
  state.redoBtn = redoBtn;
  tableBar.appendChild(redoBtn);
  // 「提示词编辑库」：把框的「描述」「文字」拎到大窗口里集中编辑
  const editorBtn = el("button", "yx-chip yx-act-editor", "打开提示词编辑库");
  editorBtn.type = "button";
  editorBtn.title = "打开提示词编辑库：集中编辑框的「描述」与「文字」，可按框切换、多选一起改 tag";
  editorBtn.addEventListener("click", () => openPromptEditor());
  state.editorBtn = editorBtn;
  tableBar.appendChild(editorBtn);

  root.appendChild(tableBar);

  root.appendChild(list);

  // ---------------------------------------------------------------- 显示行数
  // 背景图区、绘框区各有一个「显示行数」，各管各的：只统计自己下面带编号的行，
  // 区块标题行和表头永远显示、永远不算在行数里。
  // 这个数字优先级最高：填几行就最多露几行，超出的用滚轮看；填的数 ≥ 实际行数就是全部显示。
  function makeRowsInput(which) {
    const isBg = which === "bg";
    const field = el("label", "yx-rows-field");
    field.title = (isBg ? "背景图区的显示行数" : "绘框区的显示行数")
      + "：只数这一区下面带编号的行（本区标题行和表头不算，永远显示）。"
      + "填 0 就只剩标题行和表头；填的数大于等于实际行数时显示全部行；超出的部分在本区里滚轮查看。默认 20。";
    const cap = el("span", "yx-rows-cap", "显示行数");
    const input = el("input", "yx-rows-input");
    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 3;
    input.title = field.title;
    input.value = String(isBg ? state.bgShowRows : state.boxShowRows);
    field.appendChild(cap);
    field.appendChild(input);
    if (isBg) state.bgRowsInput = input;
    else state.boxRowsInput = input;

    const apply = () => {
      const digits = String(input.value || "").replace(/[^0-9]/g, "");
      const next = Math.min(LIST_ROW_LIMIT, digits ? parseInt(digits, 10) : 0);
      input.value = String(next);
      const key = isBg ? "bgShowRows" : "boxShowRows";
      if (next === state[key]) return;
      state[key] = next;
      try {
        node.properties = node.properties || {};
        node.properties[isBg ? "yxBgRows" : "yxBoxRows"] = next;
      } catch (_error) {
        // 忽略
      }
      layout();
      // 「显示行数」改小也要跟着收回来：这里用强制贴合（既能撑高也能压矮），
      // 不能再用 growNodeToFit 的「只加不减」，否则把 20 改成 10 时节点会留一大块灰。
      if (typeof state.fitNodeToContent === "function") state.fitNodeToContent(0, true);
      else growNodeToFit();
      node.graph?.setDirtyCanvas?.(true, true);
    };
    // 输入过程中只把非数字清掉，失焦 / 回车 / 内容变化时才真正套用，免得每敲一位就重排一次
    input.addEventListener("input", () => {
      input.value = String(input.value || "").replace(/[^0-9]/g, "").slice(0, 3);
    });
    input.addEventListener("change", apply);
    input.addEventListener("blur", apply);
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      apply();
      input.blur();
    });
    return field;
  }

  // 行数调大后界面会跟着变高：节点高度不够就撑到刚好够用（正常路径用 fitNodeToContent 整体收放；行数没变时不动你自己拉的尺寸）
  const growNodeToFit = () => {
    try {
      const need = Math.round(neededNodeHeight());
      const current = Math.round(Number(node?.size?.[1]) || 0);
      if (node?.setSize && need > current) node.setSize([node.size[0], need]);
    } catch (_error) {
      // 忽略
    }
  };

  // ---------------------------------------------------------------- 底部状态栏
  // 只做只读信息展示：版本号 / 框与背景数量 / 画布尺寸 / 缩放 / 网格。
  // 给它一个固定的收口，列表区滚到底时不再是「突然被切断」的样子。
  // 版本号不再写死在 JS 里（发版时最容易忘改）：先显示兜底串，随即向本插件后端
  // 的 /moss_yxbox/version 取「实际安装版本」覆盖它——改 pyproject.toml 后刷新页面即生效。
  const STATUS_VERSION_FALLBACK = "1.3.1";
  const statusBar = el("div", "yx-statusbar");
  const sbLeft = el("div", "yx-sb-group");
  const sbRight = el("div", "yx-sb-group");
  const sbVer = el("span", "yx-sb-ver", STATUS_VERSION_FALLBACK ? `MOSS YXBOX v${STATUS_VERSION_FALLBACK}` : "MOSS YXBOX");
  const sbCounts = el("span", null, "框 0 / 背景 0");
  const sbCanvas = el("span", null, "");
  const sbZoom = el("span", null, "");
  const sbGrid = el("span", null, "");
  sbLeft.appendChild(sbVer);
  sbLeft.appendChild(el("span", "yx-sb-sep", "·"));
  sbLeft.appendChild(sbCounts);
  sbRight.appendChild(sbCanvas);
  sbRight.appendChild(el("span", "yx-sb-sep", "·"));
  sbRight.appendChild(sbZoom);
  sbRight.appendChild(el("span", "yx-sb-sep", "·"));
  sbRight.appendChild(sbGrid);
  statusBar.appendChild(sbLeft);
  statusBar.appendChild(sbRight);
  root.appendChild(statusBar);

  // 原图不占 B 编号，标题、画布和底栏都单独列出它。
  const imageCounts = () => {
    let count = 0, source = false;
    for (const bg of S.bgs) {
      if (!bg) continue;
      if (bg.kind === SOURCE_KIND) source = true;
      else count++;
    }
    return `背景 ${count}${source ? " + 原图" : ""}`;
  };
  // 只在内容真的变了才写 DOM（paint 会频繁调用，这里做了字符串比较）
  let statusCache = "";
  const updateStatus = () => {
    const boxCount = S.boxes.length;
    const images = imageCounts();
    const zoom = Math.round((state.zoom || 1) * 100);
    const gridOff = state.grid === false;
    const key = `${boxCount}|${images}|${S.width}|${S.height}|${zoom}|${gridOff}`;
    if (statusCache === key) return;
    statusCache = key;
    sbCounts.textContent = `框 ${boxCount} / ${images}`;
    sbCanvas.textContent = `画布 ${S.width}×${S.height}`;
    sbZoom.textContent = `缩放 ${zoom}%`;
    sbGrid.textContent = gridOff ? "网格 关" : "网格 16";
  };
  state.updateStatus = updateStatus;
  updateStatus();

  // 状态栏版本号：读后端实际安装版本（pyproject.toml）。取不到就保留兜底串，不报错、不阻塞界面。
  const setStatusVersion = (raw) => {
    const v = String(raw == null ? "" : raw).trim();
    if (!v || !sbVer) return;
    sbVer.textContent = `MOSS YXBOX v${v}`;
  };
  state.setStatusVersion = setStatusVersion;
  const loadStatusVersion = () => {
    const apply = (data) => {
      if (data && typeof data === "object" && data.version) setStatusVersion(data.version);
    };
    try {
      const api = globalThis.api;
      if (api && typeof api.fetchApi === "function") {
        api.fetchApi("/moss_yxbox/version", { cache: "no-store" })
          .then((res) => (res && res.ok ? res.json() : null))
          .then(apply)
          .catch(() => {});
        return;
      }
    } catch (_error) {
      // 忽略：退回原生 fetch
    }
    try {
      if (typeof fetch === "function") {
        fetch("/moss_yxbox/version", { cache: "no-store" })
          .then((res) => (res && res.ok ? res.json() : null))
          .then(apply)
          .catch(() => {});
      }
    } catch (_error) {
      // 忽略：离线/被拦截时保留兜底串
    }
  };
  loadStatusVersion();

  // ---------------------------------------------------------------- 右键菜单
  const menu = el("div", "yx-menu");
  menu.style.display = "none";
  menu.setAttribute("data-capture-wheel", "true");
  menu.addEventListener("wheel", event => event.stopPropagation(), { passive: true });
  root.appendChild(menu);

  // 节点可能比窗口高很多，菜单只占用当前可见部分。只在弹出时测量。
  const placeMenu = (clientX, clientY) => {
    const rect = root.getBoundingClientRect();
    const k = root.offsetWidth && rect.width ? rect.width / root.offsetWidth : 1;
    const x0 = rect.left + root.clientLeft * k;
    const y0 = rect.top + root.clientTop * k;
    // 异步读图完成时节点可能已移出视口，仍保留可用的排版选择菜单。
    const bounds = (origin, size, viewport, min) => {
      const start = Math.max(0, -origin / k) + 6;
      const end = Math.min(size, (viewport - origin) / k) - 6;
      return end - start >= min ? [start, end] : [6, (size || viewport / k) - 6];
    };
    const [left, right] = bounds(x0, root.clientWidth, window.innerWidth, 120);
    const [top, bottom] = bounds(y0, root.clientHeight, window.innerHeight, 48);
    menu.style.setProperty("--yx-menu-width", `${Math.max(1, right - left)}px`);
    menu.style.maxHeight = `${Math.max(1, bottom - top)}px`;
    menu.style.display = "block";
    menu.scrollTop = 0;
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = `${Math.max(left, Math.min((clientX - x0) / k, right - mw))}px`;
    menu.style.top = `${Math.max(top, Math.min((clientY - y0) / k, bottom - mh))}px`;
  };

  const closeMenu = () => {
    menu.style.display = "none";
    menu.textContent = "";
    state.menuSticky = false;
  };

  const menuItem = (label, handler, options = {}) => {
    const item = el("div", `yx-menu-item${options.danger ? " yx-menu-danger" : ""}`, label);
    item.addEventListener("pointerdown", (event) => event.stopPropagation());
    item.addEventListener("click", (event) => {
      event.stopPropagation();
      handler(item);
    });
    menu.appendChild(item);
    return item;
  };

  const selectedBoxes = () => [...S.selected].filter((item) => item && !item.isBg);
  const selectedBgs = () => [...S.selected].filter((item) => item && item.isBg);

  // null 指整体。两层预览都不直接改画布数据，拖框、自动保存等触发的 commit 不会带走草稿。
  function visiblePalette(target) {
    if (state.palettePreview && state.palettePreview.target === target) return state.palettePreview.colors;
    return state.paletteDrafts?.get(target) ?? (target ? target.palette : S.summaryPalette);
  }

  function makePaletteButton(cls, getTarget) {
    const button = el("button", "yx-pal-btn " + cls);
    button.type = "button";
    const label = el("span"), strip = el("span", "yx-pal-strip"), count = el("span");
    const compact = cls === "yx-pal-row";
    button.append(label, strip, count);
    button.addEventListener("pointerdown", (event) => event.stopPropagation());
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      editPalette(getTarget());
    });
    let previous = null, lastName = "", lastLock = false;
    button.syncPalette = () => {
      const target = getTarget();
      const colors = visiblePalette(target);
      const name = target ? `${boxLabel(target)} 调色板` : "整体调色板";
      const locked = !!target?.lock?.palette;
      if (colors === previous && name === lastName && locked === lastLock) return;
      previous = colors;
      lastName = name;
      lastLock = locked;
      button.disabled = locked;
      label.textContent = compact ? "" : name;
      const n = colors.length;
      const preview = colors.slice(0, compact ? 4 : 6);
      strip.replaceChildren(...preview.map((color) => {
        const swatch = el("span");
        swatch.style.backgroundColor = color;
        return swatch;
      }));
      count.textContent = !n ? "＋" : compact && n > 4 ? `+${n - 4}` : `${n} 色`;
      button.title = `${name} · ${n} 色${locked ? "（请先在列表解锁）" : "，点击编辑"}`
        + (n ? `\n${preview.join("  ")}${n > preview.length ? " …" : ""}` : "")
        + (target ? "\n写入 items[].palette，不改变框色" : "\n有可见框时写入 summary.palette");
      button.setAttribute("aria-label", `${name}，${n} 色`);
    };
    return button;
  }

  function syncPaletteTools() {
    summaryButton.syncPalette();
    const waiting = visiblePalette(null).length && !S.boxes.some((box) => !box.hidden);
    const hint = waiting ? "暂无可见框：配色保留，主输出仍为纯文本" : "";
    if (summaryHint.textContent !== hint) summaryHint.textContent = hint;
    if (state.editorOpen && editorState.dom) {
      const { itemPalette, overallPalette, paletteHint } = editorState.dom;
      itemPalette.hidden = !editorState.active;
      if (editorState.active) itemPalette.syncPalette();
      overallPalette.syncPalette();
      if (paletteHint.textContent !== hint) paletteHint.textContent = hint;
    }
  }

  function updatePaletteViews(targets) {
    syncPaletteTools();
    for (const box of targets) S.rows.get(box)?.__palette?.syncPalette();
    paint();
  }

  function editPalette(target) {
    if (target && !S.boxes.includes(target)) return;
    if (target?.lock?.palette) return showToast("这个框的调色板已锁定，请先在绘框区解锁");
    if (state.cancelPalette && !state.cancelPalette.canSwitch()) return;
    const editing = !!state.editorOpen;
    const batchTargets = () => target ? [...(editing ? editorState.checked : S.selected)].filter((box) =>
      box !== target && !box.isBg && !box.lock?.palette && S.boxes.includes(box)) : [];
    const others = batchTargets();
    const images = () => S.bgs.filter((bg) => bg?.image).map((bg) => ({
      label: [bgLabel(bg), bg.desc].filter(Boolean).join(" · "), image: bg.image,
    }));
    const finish = () => {
      state.palettePreview = null;
      state.cancelPalette = null;
    };
    state.cancelPalette = openPaletteEditor({
      title: (target ? `${boxLabel(target)} ${target.type} · 提示词调色板` : "整体调色板 · Summary")
        + (editing ? "（编辑库预览）" : ""),
      colors: [...visiblePalette(target)], images,
      batchLabel: others.length ? `同时覆盖另 ${others.length} 个已勾选、未锁定框的调色板` : "",
      validate(batch) {
        if (target && !S.boxes.includes(target)) return "原来的框已被移除，请先复制配色，再取消并重新选择框。";
        if (target?.lock?.palette) return "这个框的调色板已锁定，请先解锁。";
        if (batch) {
          const now = new Set(batchTargets());
          if (others.length !== now.size || others.some(box => !now.has(box))) {
            return "勾选或锁定状态已改变，请恢复原选区，或取消批量覆盖后仅应用到当前框。";
          }
        }
      },
      onPreview(colors) {
        state.palettePreview = { target, colors: colors.slice() };
        updatePaletteViews([target]);
      },
      onCancel() {
        finish();
        updatePaletteViews([target]);
      },
      onApply(values, batch) {
        finish();
        const colors = normalizePalette(values);
        const targets = (batch ? [target, ...others] : [target]).filter((box) =>
          !box || (S.boxes.includes(box) && !box.lock?.palette));
        const changed = targets.filter((box) => {
          const old = visiblePalette(box);
          return old.length !== colors.length || old.some((value, i) => value !== colors[i]);
        });
        if (changed.length && editing === !!state.editorOpen) {
          if (editing) {
            editorPushUndo();
            editorState.lastUndoAt = 0;
            for (const box of changed) state.paletteDrafts.set(box, colors.slice());
          } else {
            for (const box of changed) {
              if (box) box.palette = colors.slice();
              else S.summaryPalette = colors.slice();
            }
            commit();
          }
        }
        updatePaletteViews(targets);
      },
    });
  }

  const applyColorToSelection = (hex) => {
    const fixed = css3(hex) || String(hex).toUpperCase();
    let changed = false;
    for (const box of selectedBoxes()) {
      if (box.lock?.color) continue;
      box.displayColor = fixed.toUpperCase();
      changed = true;
    }
    if (changed) {
      syncRows();
      commit();
      paint();
    }
    closeMenu();
  };

  const applyTypeToSelection = (type) => {
    let changed = false;
    for (const box of selectedBoxes()) {
      if (box.lock?.type) continue;
      box.type = type;
      changed = true;
    }
    if (changed) {
      syncRows();
      commit();
      paint();
    }
    closeMenu();
  };

  const buildMenu = (emptyOnly = false, pointed = null) => {
    menu.textContent = "";
    const boxes = selectedBoxes();
    const bgs = selectedBgs();
    const head = el("div", "yx-menu-title");
    // 其它菜单动作仍作用于选区；调色板则明确标出右击的目标，不暗中改变选区。
    const target = pointed && !pointed.isBg ? pointed : boxes[0];
    const paletteEntry = () => menuItem(target ? `编辑调色板 · ${boxLabel(target)} ${target.type}` : "编辑整体调色板", () => {
      closeMenu();
      editPalette(target || null);
    });
    if (emptyOnly || !S.selected.size) {
      // 没选中任何对象：给「粘贴」和「打开提示词编辑库」两个入口
      head.textContent = "未选中对象";
      menu.appendChild(head);
      paletteEntry();
      menuItem(clipboardItem ? `粘贴“${clipboardLabel()}”（Ctrl+V）` : "粘贴（剪贴板是空的）", () => {
        if (pasteClipboard()) closeMenu();
      });
      menuItem("打开提示词编辑库", () => {
        closeMenu();
        openPromptEditor();
      });
      menuItem("编辑库设置（通用 / 数据与存档）", () => {
        closeMenu();
        setState.tab = "common";
        openEditorSettings();
      });
      return;
    }
    head.textContent = S.selected.size === 1
      ? `已选中：${itemLabel([...S.selected][0])}`
      : `已选中 ${S.selected.size} 个对象`;
    menu.appendChild(head);
    paletteEntry();
    menuItem("打开提示词编辑库", () => {
      closeMenu();
      openPromptEditor();
    });
    menuItem("编辑库设置（通用 / 数据与存档）", () => {
      closeMenu();
      setState.tab = "common";
      openEditorSettings();
    });
    // 菜单里显示的“对象名”，复制 / 复制并粘贴都用它
    const first = [...S.selected][0];
    const selLabel = itemLabel(first) + (S.selected.size > 1 ? ` 等 ${S.selected.size} 个` : "");

    menuItem("删除选中（点两次）", (item) => {
      if (item.dataset.armed === "1") {
        closeMenu();
        deleteSelected();
        return;
      }
      item.dataset.armed = "1";
      item.textContent = `确认删除 ${S.selected.size} 个?`;
      item.classList.add("yx-menu-armed");
    }, { danger: true });

    // 隐藏选中：同样是两次确认，避免误点把画好的框藏起来；框和背景图都支持
    menuItem("隐藏选中（点两次）", (item) => {
      if (item.dataset.armed === "1") {
        closeMenu();
        hideSelected();
        return;
      }
      item.dataset.armed = "1";
      item.textContent = `确认隐藏 ${S.selected.size} 个?`;
      item.classList.add("yx-menu-armed");
    });

    const hasClipboard = !!clipboardItem;
    menuItem(`复制“${selLabel}”（Ctrl+C）`, () => {
      if (!copySelection()) return;
      closeMenu();
    });

    menuItem(`复制并粘贴“${selLabel}”`, () => {
      if (!copyAndPaste()) return;
      closeMenu();
    });

    menuItem(hasClipboard ? `粘贴“${clipboardLabel()}”（Ctrl+V）` : "粘贴（剪贴板是空的）", () => {
      if (pasteClipboard()) closeMenu();
    });

    if (boxes.length) {
      menu.appendChild(el("div", "yx-menu-sep", ""));
      const label = el("div", "yx-menu-label", "修改选中框的显示颜色（不输出）");
      menu.appendChild(label);
      const wrap = el("div", "yx-menu-colors");
      for (const hex of ["#4EA1FF", "#FFD166", "#3DDC97", "#FF6B6B", "#B18CFF", "#FF9F43", "#22CC88", "#FFFFFF"]) {
        const dot = el("button", "yx-menu-swatch");
        dot.type = "button";
        dot.style.background = hex;
        dot.title = hex;
        dot.addEventListener("click", (event) => {
          event.stopPropagation();
          applyColorToSelection(hex);
        });
        wrap.appendChild(dot);
      }
      const pick = el("input", "yx-color-in");
      pick.type = "color";
      pick.title = "自定义框色（不写入提示词）";
      pick.value = itemColor(boxes[0]);
      pick.addEventListener("input", () => applyColorToSelection(pick.value));
      wrap.appendChild(pick);
      menu.appendChild(wrap);

      menu.appendChild(el("div", "yx-menu-label", "修改框类型"));
      const types = el("div", "yx-menu-colors");
      for (const name of TYPES) {
        const button = el("button", "yx-menu-type", name);
        button.type = "button";
        button.style.borderColor = TYPE_COLOR[name] || "#3a3d4a";
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          applyTypeToSelection(name);
        });
        types.appendChild(button);
      }
      menu.appendChild(types);
    }
    if (bgs.length) {
      menu.appendChild(el("div", "yx-menu-sep", ""));
      menu.appendChild(el("div", "yx-menu-label", "背景图"));
      menuItem("填满画布（等比撑满，超出的裁掉）", () => {
        let changed = false;
        for (const bg of selectedBgs()) {
          if (fillBgIntoCanvas(bg)) changed = true;
        }
        if (changed) {
          syncRows();
          layout();
          commit();
          paint();
        }
        closeMenu();
      });
      menuItem("按原比例放进画布（左下角对齐）", () => {
        let changed = false;
        for (const bg of selectedBgs()) {
          if (!bg.natW || !bg.natH) continue;
          bg.lockedCanvas = false;
          bg.hidden = false;
          placeInitial(bg);
          changed = true;
        }
        if (changed) {
          syncRows();
          layout();
          commit();
          paint();
        }
        closeMenu();
      });
    }
  };

  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (state.skipMenu) {
      // 刚才用右键拖动平移过画布：这次不弹菜单
      state.skipMenu = false;
      return;
    }
    if (state.drawOnly) return; // 只画框模式：右键不弹菜单
    if (state.editing) commitEdit();
    // 右键不改变选区。调色板可直接编辑指向的框，其它对象操作仍只针对选区。
    const emptyOnly = S.selected.size === 0;
    buildMenu(emptyOnly, hitTest(eventPoint(event)));
    placeMenu(event.clientX, event.clientY);
  });

  const onMenuOutsideDown = (event) => {
    if (menu.style.display === "none") return;
    if (event.target && menu.contains && menu.contains(event.target)) return;
    // 「选排版」的弹窗是粘住的：点到别的节点里也不关，几个节点可以同时弹着各选各的
    if (state.menuSticky && !(state.root && state.root.contains(event.target))) return;
    closeMenu();
  };
  document.addEventListener("pointerdown", onMenuOutsideDown, true);

  // 键盘：Delete / Backspace 删选中（两次确认），Ctrl+C / Ctrl+V 复制粘贴
  // 用 capture 阶段抢在 ComfyUI 自己处理之前，免得 Delete 被当成「删除整个节点」
  let nodeHot = false;
  const inTypingField = () => {
    const active = document.activeElement;
    const tag = String(active?.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || !!active?.isContentEditable;
  };
  const onNodeKeyDown = (event) => {
    if (event.target?.closest?.(".yx-pal-overlay")) return;
    if (event.altKey) return;
    if (state.editorOpen) return;   // 编辑库开着：Delete / Ctrl+C 这些留给编辑库自己处理
    if (inTypingField()) return;   // 输入框里：交给浏览器/输入框自己处理
    const key = String(event.key || "");
    if (event.ctrlKey || event.metaKey) {
      if (!nodeHot) return;
      if (key.toLowerCase() === "c") {
        if (copySelection()) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      if (key.toLowerCase() === "v") {
        if (pasteClipboard()) {
          event.preventDefault();
          event.stopPropagation();
        }
      }
      return;
    }
    if (key !== "Delete" && key !== "Backspace") return;
    if (!nodeHot) return;          // 鼠标不在这个节点上：Delete 仍然交回 ComfyUI（删节点）
    if (state.drawOnly) return;    // 只画框模式：Delete 不删东西
    if (!S.selected.size) return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    requestDelete();
  };
  window.addEventListener("keydown", onNodeKeyDown, true);
  state.nodeHot = false;
  state.markHot = (on) => {
    nodeHot = !!on;
    state.nodeHot = nodeHot;
  };

  state.activeType = TYPE_OBJ;
  state.grid = true;
  state.axes = true;
  state.hDivOn = false;
  state.hDiv = 3;
  state.hDivColor = "#ff8a8a";
  state.diagOn = false;
  state.diagColor = "#ff8a8a";
  state.vDivOn = false;
  state.vDiv = 3;
  state.vDivColor = "#ff8a8a";
  state.S = S;
  chips.get(TYPE_OBJ)?.classList.add("yx-active");

  // ---------------------------------------------------------------- geometry
  // 缩放/平移只影响「显示」，不改变画布尺寸与任何坐标值
  // 工作流整体缩放（ComfyUI 缩放视图）会给节点套 CSS transform：此时
  // getBoundingClientRect() 给的是「视觉像素」，clientWidth/Height 才是「布局像素」。
  // 画布内的一切坐标都必须用布局像素，否则一缩放视图，画布内容就会整体位移。
  const viewScale = (el) => {
    if (!el) return 1;
    const w = el.clientWidth || 0;
    if (!w) return 1;
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    const rw = rect?.width || 0;
    if (!rw) return 1;
    const k = rw / w;
    return Number.isFinite(k) && k > 0 ? k : 1;
  };

  const geo = () => {
    const rect = canvas.getBoundingClientRect();
    // 布局像素尺寸（不受工作流缩放影响）
    const cw = Math.max(1, canvas.clientWidth || rect.width || 1);
    const ch = Math.max(1, canvas.clientHeight || rect.height || 1);
    const k = viewScale(canvas);
    const fit = Math.min(cw / S.width, ch / S.height) || 1;
    const scale = fit * (state.zoom || 1);
    return {
      rect, cw, ch, k, fit, scale,
      ox: (cw - S.width * scale) / 2 + (state.panX || 0),
      oy: (ch - S.height * scale) / 2 + (state.panY || 0),
    };
  };

  // 画布几何缓存：paint() 里原来每次都要 getBoundingClientRect + 4 次 clientWidth/Height，
  // 那是强制同步布局（拖动/载入时每秒几百次，直接掉帧）。这里只在尺寸真的可能变时才重读一次。
  const stageMetrics = { cw: 0, ch: 0, k: 0, at: 0 };
  let metricsDirty = true;
  const refreshStageMetrics = () => {
    stageMetrics.cw = Math.max(1, canvas.clientWidth || 1);
    stageMetrics.ch = Math.max(1, canvas.clientHeight || 1);
    stageMetrics.k = Number(node?.graph?.canvas?.ds?.scale) || 1;
    stageMetrics.at = Date.now();
    metricsDirty = false;
    return stageMetrics;
  };
  // 只读缓存的几何：paint/绘制专用，不做任何 DOM 测量
  const paintGeo = () => {
    const m = metricsDirty || !stageMetrics.at ? refreshStageMetrics() : stageMetrics;
    const cw = m.cw || 1;
    const ch = m.ch || 1;
    const k = m.k || 1;
    const fit = Math.min(cw / S.width, ch / S.height) || 1;
    const scale = fit * (state.zoom || 1);
    return {
      rect: null, cw, ch, k, fit, scale,
      ox: (cw - S.width * scale) / 2 + (state.panX || 0),
      oy: (ch - S.height * scale) / 2 + (state.panY || 0),
    };
  };

  const eventPoint = (event) => {
    const g = geo();
    // 先把鼠标的视觉坐标换算回布局像素，再减去画布内偏移
    const k = g.k || 1;
    return {
      x: ((event.clientX - g.rect.left) / k - g.ox) / g.scale,
      y: ((event.clientY - g.rect.top) / k - g.oy) / g.scale,
    };
  };

  // 调试/自测钩子：控制台里可直接调用换算与重绘
  state.eventPointForTest = eventPoint;
  state.paint = () => paint();
  state.paintSync = () => paintSync();
  state.perfCalls = __yxPerfCalls;
  state.geo = geo;
  state.viewScale = viewScale;

  const numeric = (w, fallback) => {
    const value = Number(w?.value);
    return Number.isFinite(value) ? value : fallback;
  };

  const multiple = () => {
    const text = String(wMult?.value ?? "16");
    const value = parseInt(text, 10);
    return Number.isFinite(value) && value >= 2 ? value : 0;
  };

  const roundUp = (value, mult) => (mult ? Math.max(mult, Math.ceil(value / mult) * mult) : Math.round(value));
  const roundNear = (value, mult) => (mult ? Math.max(mult, Math.round(value / mult) * mult) : Math.round(value));

  // 画布宽高 / 画布缩放长度受「画布宽高取整倍数」约束：箭头一次走一个倍数，手输值吸附到倍数；
  // 倍数选「无」时两者都退回 1。列表里的框宽高 / x / y 不受这个参数管，箭头永远 ±1。
  const canvasStep = () => {
    const mult = multiple();
    return mult >= 2 ? mult : 1;
  };
  const snapCanvasValue = (value, minValue = 16) => {
    const raw = Math.round(Number(value));
    if (!Number.isFinite(raw)) return null;
    const step = canvasStep();
    const snapped = step >= 2 ? Math.round(raw / step) * step : raw;
    return clamp(snapped, minValue, MAX_SIZE);
  };
  // 原生数字控件：能拿到 DOM 输入框就把 step 写进去（上下箭头按 step 走），拿不到就退回 options.step
  const canvasInput = (w) => w?.inputEl || w?.element?.querySelector?.("input") || null;
  let lastCanvasStep = -1;
  // 把步长同时写到 widget.options.step（经典画布的上下箭头）、widget.step、以及真实 input 的 step
  // （Nodes 2.0 的「+ / −」按钮与浏览器数字框都读这几个），少写一处就会出现「改了倍数但还是按 16 走」
  const applyStep = (w, step) => {
    if (!w) return;
    try {
      if (w.options && w.options.step !== step) w.options.step = step;
      if (w.step !== step) w.step = step;
      const input = canvasInput(w);
      if (input && input.step !== String(step)) input.step = String(step);
    } catch (_error) {
      // 忽略
    }
  };
  const syncCanvasStep = (force = false) => {
    const step = canvasStep();
    if (!force && step === lastCanvasStep) return;
    lastCanvasStep = step;
    for (const w of [wWidth, wHeight, wLength]) applyStep(w, step);
  };
  // 手输的值吸附到倍数后再回填控件与输入框
  const snapCanvasWidget = (w, minValue = 16) => {
    if (!w) return false;
    const snapped = snapCanvasValue(w.value, minValue);
    if (snapped == null) return false;
    const changed = Math.round(Number(w.value)) !== snapped;
    if (changed) {
      w.value = snapped;
      const input = canvasInput(w);
      if (input) input.value = String(snapped);
    }
    return changed;
  };

  // ComfyUI 后端给 INT 控件写死的默认步长（画布宽 / 画布高是 16，画布缩放长度是 1）。
  // 前端 2.0 的「+ / −」和经典画布的上下箭头都可能按这个默认值走，改 options.step 不一定生效，
  // 所以这里再兜一层：把点出来的值重新归一到「画布宽高取整倍数」上。
  const CANVAS_ARROW_STEP = 16;
  const canvasPrev = new Map();
  const rememberCanvasValue = (w) => {
    if (w) canvasPrev.set(w, Number(w.value));
  };
  const normalizeCanvasValue = (w, minValue = 16) => {
    if (!w) return false;
    const raw = Number(w.value);
    if (!Number.isFinite(raw)) return false;
    const step = canvasStep();
    const prev = canvasPrev.get(w);
    const diff = prev == null ? 0 : raw - prev;
    const dir = Math.sign(diff);
    const abs = Math.abs(diff);
    let value = raw;
    if (step >= 2 && dir && (abs === CANVAS_ARROW_STEP || abs < step)) {
      // 箭头 / 加减号只走了后端默认的那一小步（或走不到我们的步长）：按我们的步长走一格
      value = prev + dir * step;
    } else if (step >= 2) {
      // 手输：吸附到最近的倍数
      value = Math.round(raw / step) * step;
    }
    value = clamp(Math.round(value), minValue, MAX_SIZE);
    canvasPrev.set(w, value);
    if (value !== raw) {
      w.value = value;
      const input = canvasInput(w);
      if (input && input.value !== String(value)) input.value = String(value);
    }
    return value !== raw;
  };
  const normalizeCanvasWidget = (w, minValue = 16) => normalizeCanvasValue(w, minValue);

  // 「第一张背景图」只算真正的背景图，原图那一行不算（它有自己的尺寸来源开关）
  const activeBg = () => S.bgs.find((bg) => bg && bg.image && !isSourceBg(bg)) || null;

  // 当前画布比例指向的那张图（按原图 / 按背景图N / 自动项）；固定比例返回 null
  function aspectBgOf(aspect) {
    const text = String(aspect ?? "");
    const sized = (item) => !!item && Number(item.natW) > 0 && Number(item.natH) > 0;
    if (text === ASPECT_SOURCE) {
      return sized(sourceBg()) ? sourceBg() : null;
    }
    const hit = ASPECT_BG_RE.exec(text);
    if (hit) {
      const slot = Number(hit[1]) - 1;
      const bg = S.bgs.find((item) => item && item.kind !== SOURCE_KIND && Number(item.slot) === slot);
      return sized(bg) ? bg : null;
    }
    if (text === ASPECT_AUTO || text === ASPECT_LEGACY) {
      const source = sourceBg();
      if (sized(source)) return source;
      return activeBg();
    }
    return null;
  }

  // 画布比例下拉的可选项：原图 + 每个已接上的背景图；一张图都没有时只留「自动项」
  function aspectOptions() {
    const list = [];
    const known = (item) => !!item && (Number(item.natW) > 0 || Number(item.natH) > 0
      || !!item.url || !!item.image);
    const source = sourceBg();
    if (known(source)) list.push(ASPECT_SOURCE);
    const entries = S.bgs
      .filter((bg) => bg && bg.kind !== SOURCE_KIND && Number(bg.slot) >= 0 && known(bg))
      .slice()
      .sort((a, b) => Number(a.slot) - Number(b.slot));
    for (const bg of entries) list.push(`按背景图${Number(bg.slot) + 1}`);
    if (!list.length) list.push(ASPECT_AUTO);
    for (const fixed of ASPECT_FIXED) list.push(fixed);
    return list;
  }

  // 选项跟着图变：
  //   没有图 → 只有「按导入的原图或接入的背景图比例」
  //   接上第一张图 / 导入原图 → 自动项换成「按背景图1」「按原图」等
  //   已经选了某一张 → 接新图不改它，只是下拉里多出「按背景图N」
  //   选中的那张图断线了 → 退到第一张还能用的图，都没有就退回自动项
  function syncAspectOptions() {
    if (!wAspect) return;
    const list = aspectOptions();
    const key = list.join("|");
    const imageOptions = list.filter((v) => v === ASPECT_SOURCE || ASPECT_BG_RE.test(v));
    const current = String(wAspect.value ?? "");
    if (key !== state.aspectKey) {
      state.aspectKey = key;
      try {
        if (wAspect.options) {
          wAspect.options.values = list;
          wAspect.options.max = Math.max(0, list.length - 1);
        }
      } catch (_error) {
        // 框架偶尔不允许改 options，忽略（下一张图接入时还会再试一次）
      }
    }
    if (!list.includes(String(wAspect.value ?? ""))) {
      wAspect.value = imageOptions[0] || ASPECT_AUTO;
    }
    try {
      node.setDirtyCanvas?.(true, true);
      node.graph?.setDirtyCanvas?.(true, true);
      app?.canvas?.setDirty?.((true), true);
    } catch (_error) {
      // 忽略
    }
  }

  const aspectRatio = () => {
    const aspect = String(wAspect?.value ?? ASPECT_AUTO);
    if (aspect === "自定义") {
      return Math.max(1, numeric(wPropW, 1)) / Math.max(1, numeric(wPropH, 1));
    }
    const bg = aspectBgOf(aspect);
    const iw = Number(bg?.natW) || 0;
    const ih = Number(bg?.natH) || 0;
    if (iw > 0 && ih > 0) return iw / ih;
    // 还没有图（或那张图断开了）：先沿用画布当前比例，等图接上来再按它重算
    if (ASPECT_BG_RE.test(aspect) || aspect === ASPECT_SOURCE
      || aspect === ASPECT_AUTO || aspect === ASPECT_LEGACY) {
      return S.width / Math.max(1, S.height);
    }
    const parts = String(aspect).split(":");
    const a = parseInt(parts[0], 10);
    const b = parseInt(parts[1], 10);
    return a > 0 && b > 0 ? a / b : 1;
  };

  const scaledSize = (iw, ih) => {
    const ratio = aspectRatio();
    const basis = String(wBasis?.value ?? "长边");
    const length = Math.max(4, numeric(wLength, 1024));
    if (basis === "不缩放") return [iw, ih];
    let width = 0;
    let height = 0;
    if (basis === "宽度") {
      width = length;
      height = width / ratio;
    } else if (basis === "高度") {
      height = length;
      width = height * ratio;
    } else if (basis === "总像素(千像素)") {
      width = Math.sqrt(ratio * length * 1000);
      height = width / ratio;
    } else if (basis === "短边") {
      if (ratio >= 1) {
        height = length;
        width = height * ratio;
      } else {
        width = length;
        height = width / ratio;
      }
    } else {
      if (ratio >= 1) {
        width = length;
        height = width / ratio;
      } else {
        height = length;
        width = height * ratio;
      }
    }
    return [Math.round(width), Math.round(height)];
  };

  // ---------------------------------------------------------------- state io
  // 编辑库的文字预览留在画布对象中，输出、快照和工作流一律使用确认前的值。
  const committedText = (box) => state.editorOriginals?.get(box) ?? box;
  const serialize = (includeView = true) => {
    const payload = {
      // 画布宽高：后端出图/预览/提示词一律按这个尺寸算，
      // 这样「画布上看到的几乘几」就是生成图的几乘几，不管尺寸是从哪里来的。
      width: Math.round(S.width),
      height: Math.round(S.height),
      // 随节点的「画布数据」发给后端。默认完整时省略，兼容旧工作流。
      boxPromptMode: includeView && state.boxPromptMode !== "full" ? state.boxPromptMode : undefined,
      exportLayoutSize: includeView ? state.exportLayoutSize : undefined,
      keepLayoutSize: includeView ? state.keepLayoutSize : undefined,
      layoutInputStamp: includeView ? state.layoutInputStamp : undefined,
      // 布局 JSON 之外的前后提示词（空字符串表示没有）
      prefix: String(state.prefix || ""),
      suffix: String(state.suffix || ""),
      summaryPalette: S.summaryPalette,
      boxes: S.boxes.map((box) => ({
        no: Number(box.__no) || 0,
        type: box.type,
        x: Math.round(box.x),
        y: Math.round(box.y),
        w: Math.round(box.w),
        h: Math.round(box.h),
        text: committedText(box).text,
        desc: committedText(box).desc,
        displayColor: box.displayColor || "",
        palette: [...(box.palette || [])],
        hidden: !!box.hidden,
        lock: { ...box.lock },
      })),
      bgs: S.bgs.filter(Boolean).map((bg) => ({
        no: Number(bg.__no) || 0,
        kind: bg.kind === SOURCE_KIND ? SOURCE_KIND : "bg",
        slot: bg.slot,
        x: Math.round(bg.x),
        y: Math.round(bg.y),
        w: Math.round(bg.w),
        h: Math.round(bg.h),
        hidden: !!bg.hidden,
        desc: bg.desc || "",
        url: bg.url || "",
        dim: clamp(Number(bg.dim) || 45, 1, 100),
        lockedCanvas: !!bg.lockedCanvas,
        lockAll: !!bg.lockAll,
        lock: { ...bg.lock },
      })),
    };
    return JSON.stringify(payload);
  };

  const commit = () => {
    if (state.suppress || state.disposed) return;
    const data = serialize();
    if (wData && wData.value !== data) wData.value = data;
    node.graph?.setDirtyCanvas?.(true, true);
    // 显示及导入导出选项不参与编辑撤销，不清空重做记录。
    rememberStep(serialize(false));
  };

  // ---------------------------------------------------------------- undo
  // 每次真正改动画布都留一份快照；快照只是几 KB 的 JSON，只在“提交”时生成，
  // 不做逐帧记录，所以对性能与显存基本没有影响。
  const UNDO_LIMIT = 60;
  const undoStack = [];
  const redoStack = [];          // 撤销掉的那些步，可以按「重做」再走回来
  let lastSnap = null;
  let lastKey = null;

  const captureSnapshot = (data = serialize(false)) => ({
    width: S.width, height: S.height, data, caption: readCaption(),
    sizeMode: wMode?.value, customW: wWidth?.value, customH: wHeight?.value,
  });
  const snapshotKey = (snap) => snap.caption.length + ":" + snap.caption + snap.data;

  const rememberStep = (data) => {
    const snap = captureSnapshot(data);
    const key = snapshotKey(snap);
    if (state.restoring) {
      lastKey = key;
      lastSnap = snap;
      return;
    }
    if (key === lastKey) return;
    if (lastKey !== null && lastSnap) {
      undoStack.push(lastSnap);
      if (undoStack.length > UNDO_LIMIT) undoStack.shift();
      redoStack.length = 0;      // 重新动手之后，之前撤销掉的分支就作废了
    }
    lastKey = key;
    lastSnap = snap;
    refreshUndoButton();
  };

  const resetUndo = () => {
    undoStack.length = 0;
    redoStack.length = 0;
    try {
      lastSnap = captureSnapshot();
      lastKey = snapshotKey(lastSnap);
    } catch {
      lastKey = null;
      lastSnap = null;
    }
    refreshUndoButton();
  };

  const refreshUndoButton = () => {
    if (state.undoBtn) {
      const count = undoStack.length;
      state.undoBtn.textContent = count ? `撤销 ${count}` : "撤销";
      state.undoBtn.classList.toggle("yx-on", count > 0);
      state.undoBtn.disabled = count === 0;
      state.undoBtn.title = count
        ? `撤销上一步操作（还能撤销 ${count} 步）`
        : "没有可以撤销的操作了";
    }
    if (state.redoBtn) {
      const count = redoStack.length;
      state.redoBtn.textContent = count ? `重做 ${count}` : "重做";
      state.redoBtn.classList.toggle("yx-on", count > 0);
      state.redoBtn.disabled = count === 0;
      state.redoBtn.title = count
        ? `重做刚才撤销的那一步（还能重做 ${count} 步）`
        : "没有可以重做的操作了";
    }
  };

  const restoreSnapshot = (snap) => {
    let payload;
    try {
      payload = JSON.parse(snap.data || "{}");
    } catch {
      return;
    }
    const prevBgs = S.bgs.filter(Boolean);
    state.restoring = true;
    state.suppress = true;
    try {
      S.width = clampSize(snap.width);
      S.height = clampSize(snap.height);
      if (snap.restoreSizeMode) {
        if (wMode) wMode.value = snap.sizeMode;
        if (wWidth) wWidth.value = snap.customW;
        if (wHeight) wHeight.value = snap.customH;
      }
      if (typeof snap.caption === "string") writeCaption(snap.caption);
      // 撤销 / 重做也要把前置、后置提示词一起回到那一步（它们同样存在画布数据里）
      setSideProse(
        typeof payload.prefix === "string" ? payload.prefix : "",
        typeof payload.suffix === "string" ? payload.suffix : "",
      );
      S.summaryPalette = readSummaryPalette(payload);
      S.boxes = (payload.boxes || []).map((box) => ({
        type: box.type,
        x: Number(box.x) || 0,
        y: Number(box.y) || 0,
        w: Number(box.w) || 16,
        h: Number(box.h) || 16,
        text: box.text || "",
        desc: box.desc || "",
        ...readBoxColors(box, true),
        hidden: !!box.hidden,
        lock: { ...(box.lock || {}) },
        __no: Number(box.no) || 0,
      }));
      S.bgs = (payload.bgs || []).map((bg) => {
        const old = prevBgs.find((item) => item.slot === bg.slot) ||
          prevBgs.find((item) => bg.url && item.url === bg.url);
        return {
          isBg: true,
          kind: bg.kind === SOURCE_KIND ? SOURCE_KIND : "bg",
          slot: bg.slot,
          x: Number(bg.x) || 0,
          y: Number(bg.y) || 0,
          w: Number(bg.w) || 16,
          h: Number(bg.h) || 16,
          hidden: !!bg.hidden,
          desc: bg.desc || "",
          url: bg.url || "",
          lockedCanvas: !!bg.lockedCanvas,
          lock: { ...(bg.lock || {}) },
          dim: clamp(Number(bg.dim) || 45, 1, 100),
          lockAll: !!bg.lockAll,
          __no: Number(bg.no) || 0,
          image: old?.image || null,
          natW: old?.natW,
          natH: old?.natH,
        };
      });
      S.selected.clear();
    } finally {
      state.suppress = false;
    }
    syncSizeWidgets();
    refreshRows();
    layout();
    commit();
    state.restoring = false;
    // 快照里只存 URL，图片本体从上游重新挂一次
    for (const bg of S.bgs) {
      if (!bg || bg.kind === SOURCE_KIND) continue;
      if (bg.image || !bg.url || !(Number(bg.slot) >= 0)) continue;
      try {
        state.attachBackgroundByURL?.(Number(bg.slot), bg.url);
      } catch {
        /* 忽略 */
      }
    }
    refreshUndoButton();
    paint();
  };

  const undoStep = () => {
    if (state.cancelPalette && !state.cancelPalette.canSwitch()) return false;
    if (state.editorOpen) { editorUndo(); return true; }
    if (!undoStack.length) return false;
    const snap = undoStack.pop();
    let now = null;
    try {
      now = captureSnapshot();
    } catch {
      now = null;
    }
    if (now && snap.restoreSizeMode) now.restoreSizeMode = true;
    restoreSnapshot(snap);
    // 把「撤销之前的样子」放进重做栈，重做就能一步走回来
    if (now) {
      redoStack.push(now);
      if (redoStack.length > UNDO_LIMIT) redoStack.shift();
    }
    refreshUndoButton();
    return true;
  };

  const redoStep = () => {
    if (state.cancelPalette && !state.cancelPalette.canSwitch()) return false;
    if (state.editorOpen) { editorRedo(); return true; }
    if (!redoStack.length) return false;
    const snap = redoStack.pop();
    let now = null;
    try {
      now = captureSnapshot();
    } catch {
      now = null;
    }
    if (now && snap.restoreSizeMode) now.restoreSizeMode = true;
    restoreSnapshot(snap);
    if (now) {
      undoStack.push(now);
      if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    }
    refreshUndoButton();
    return true;
  };

  const syncSizeWidgets = () => {
    // 画布宽 / 画布高 只在「自定义尺寸」模式下才等于画布实际尺寸；
    // 按图片原始尺寸 / 按缩放规则 时，这两个数字是用户自己的设定值，
    // 换图时不能跟着图片变（否则显示和实际就打架了）。
    if (String(wMode?.value ?? "自定义尺寸") !== "自定义尺寸") return;
    state.suppress = true;
    try {
      if (wWidth) wWidth.value = S.width;
      if (wHeight) wHeight.value = S.height;
    } finally {
      state.suppress = false;
    }
  };

  // 只读来源，不回填原生控件。切换两张同尺寸图时 applyCanvasSize 不会重新布局。
  const refreshSizeInfo = () => {
    const mode = String(wMode?.value ?? MODE_CUSTOM);
    const match = MODE_BG_RE.exec(mode);
    const source = match ? `背景图${match[1]}` : mode === MODE_SOURCE ? "原图" : mode === MODE_SCALED ? "缩放规则" : "自定义";
    const size = `${Math.round(S.width)}×${Math.round(S.height)}`;
    if (canvasDimensions.textContent !== size) canvasDimensions.textContent = size;
    const label = ` · ${source}`;
    if (canvasSource.textContent !== label) canvasSource.textContent = label;
    let detail = mode;
    if (mode === MODE_SCALED) {
      const basis = wBasis?.value ?? "长边";
      if (basis === "不缩放") {
        const ref = activeBg() || sourceBg();
        const name = ref?.natW && ref?.natH ? (isSourceBg(ref) ? "原图" : bgSlotName(Number(ref.slot))) : "自定义宽高";
        detail += ` · 不缩放 · ${name}`;
      } else {
        detail += ` · ${basis} ${wLength?.value} · ${wAspect?.value}`;
      }
    }
    const tip = `实际画布 ${size} · ${detail}。上方画布宽、高是自定义尺寸的设定值。`;
    if (canvasInfo.title !== tip) canvasInfo.title = tip;
  };
  const refreshInfo = () => {
    syncAspectOptions();
    refreshSizeInfo();
    const images = imageCounts();
    if (bgInfo.textContent !== images) bgInfo.textContent = images;
  };

  const applyCanvasSize = (width, height, rescale) => {
    const w = clampSize(width);
    const h = clampSize(height);
    if (w === S.width && h === S.height) return false;
    const oldW = S.width;
    const oldH = S.height;
    const rx = oldW > 0 ? w / oldW : 1;
    const ry = oldH > 0 ? h / oldH : 1;
    // 画布长宽比没变：整组内容按同一个比例缩放（背景图也不会被拉变形）
    const sameRatio = Math.abs(rx - ry) <= Math.max(Math.abs(rx), 1e-9) * 1e-6;
    // 先写画布尺寸：下面按填充方式重贴背景图时要用新画布算矩形
    S.width = w;
    S.height = h;
    if (rescale && oldW > 0 && oldH > 0) {
      for (const box of S.boxes) {
        box.x *= rx;
        box.y *= ry;
        box.w *= rx;
        box.h *= ry;
      }
      for (const bg of S.bgs) {
        if (!bg) continue;
        if (bg.lockedCanvas) {
          // 已经当画布用的那张：始终铺满新画布
          bg.x = 0;
          bg.y = 0;
          bg.w = w;
          bg.h = h;
        } else if (sameRatio) {
          // 比例没变：位置和尺寸一起等比缩放，画面内容不变形
          bg.x *= rx;
          bg.y *= ry;
          bg.w *= rx;
          bg.h *= ry;
        } else {
          // 比例变了：旧矩形已经不匹配新画布，按「背景图填充方式」重新贴一次
          fitBgToCanvas(bg);
        }
      }
    }
    // 立刻把新尺寸写进「画布数据」，别等下一次编辑：
    // 用户可能改完尺寸直接点运行，队列表里拿的是控件当前值。
    if (wData) wData.value = serialize();
    syncSizeWidgets();
    refreshInfo();
    refreshRows();
    layout();
    return true;
  };

  // 画布尺寸模式：只决定画布大小，不重新摆放背景图
  const applyModeSize = (rescale = true) => {
    const mode = String(wMode?.value ?? MODE_CUSTOM);
    if (mode === MODE_CUSTOM) {
      applyCanvasSize(numeric(wWidth, S.width), numeric(wHeight, S.height), true);
      return;
    }
    const picked = modeBgNat(mode);
    if (picked) {
      // 按原图尺寸：这一档不取整，画布精确等于原图像素（导出尺寸必须和原图一致）
      if (picked.exact) {
        applyCanvasSize(Math.round(picked.natW), Math.round(picked.natH), rescale);
      } else {
        const mult = multiple();
        applyCanvasSize(roundNear(picked.natW, mult), roundNear(picked.natH, mult), rescale);
      }
      return;
    }
    // 选的是「按原图 / 按背景图N」，但那张图还没接上：画布先不动（别退到别的图上）
    if (mode === MODE_SOURCE || MODE_BG_RE.test(mode)) return;
    // 按缩放规则：尺寸 = 画布比例 + 基准边长度，本来就不需要一张图；
    // 只有「不缩放」要一张基准图的原始宽高（基准图：第一张背景图，没有就用原图）。
    const bg = activeBg() || sourceBg();
    const mult = multiple();
    const usesBase = String(wBasis?.value ?? "长边") === "不缩放";
    if (usesBase && (!bg || !Number(bg.natW) || !Number(bg.natH))) {
      // 一张图都没有：退回「画布宽 / 画布高」两个数字
      applyCanvasSize(numeric(wWidth, S.width), numeric(wHeight, S.height), rescale);
      return;
    }
    const [w, h] = scaledSize(Number(bg?.natW) || 0, Number(bg?.natH) || 0);
    applyCanvasSize(roundUp(w, mult), roundUp(h, mult), rescale);
  };

  // 切到「自定义尺寸」之前，把画布宽 / 画布高 对齐当前画布：
  // 否则画布会被上一次留下的旧数字顶回去，看着像「什么都没改，画布却变了」
  const alignCustomWidgets = () => {
    state.suppress = true;
    try {
      if (wWidth) wWidth.value = Math.round(S.width);
      if (wHeight) wHeight.value = Math.round(S.height);
    } finally {
      state.suppress = false;
    }
  };

  // ---------------------------------------------------------------- clamping
  // 框：必须完整待在画布里（x/w 不能超出画布）
  const clampBox = (box) => {
    box.w = clamp(box.w, MIN_BOX, MAX_SIZE);
    box.h = clamp(box.h, MIN_BOX, MAX_SIZE);
    box.x = clamp(box.x, 0, Math.max(0, S.width - box.w));
    box.y = clamp(box.y, 0, Math.max(0, S.height - box.h));
  };

  // 背景图：比画布小的，完整待在画布里；比画布大的，只能在「盖住画布」的范围内挪
  const clampBgAxis = (value, size, canvas) => {
    if (size <= canvas) return clamp(value, 0, canvas - size);
    return clamp(value, canvas - size, 0);
  };
  const clampBg = (bg) => {
    bg.w = clamp(bg.w, MIN_BOX, MAX_SIZE);
    bg.h = clamp(bg.h, MIN_BOX, MAX_SIZE);
    bg.x = clampBgAxis(bg.x, bg.w, S.width);
    bg.y = clampBgAxis(bg.y, bg.h, S.height);
  };

  const clampItem = (item) => (item.isBg ? clampBg(item) : clampBox(item));

  // 背景图按「背景图填充方式」算出的目标矩形：
  //   填充 = 画布本身（拉伸铺满）、裁切 = 等比放大到盖住画布、锁比例 / 留白 = 等比缩小到放进画布
  const bgFitRect = (bg) => {
    const natW = Number(bg?.natW) || 0;
    const natH = Number(bg?.natH) || 0;
    if (!natW || !natH) return { w: S.width, h: S.height };
    const fit = String(wFit?.value ?? "锁比例");
    if (fit === "填充") return { w: S.width, h: S.height };
    const scale = fit === "裁切"
      ? Math.max(S.width / natW, S.height / natH)
      : Math.min(S.width / natW, S.height / natH);
    return { w: Math.max(1, Math.round(natW * scale)), h: Math.max(1, Math.round(natH * scale)) };
  };

  // 把一张背景图重新贴到当前画布上：按填充方式给矩形、居中，锁住的字段不动
  const fitBgToCanvas = (bg) => {
    if (!bg) return false;
    const rect = bgFitRect(bg);
    const natW = Number(bg.natW) || 0;
    const natH = Number(bg.natH) || 0;
    if (!bg.lock?.w) bg.w = rect.w;
    if (!bg.lock?.h) bg.h = rect.h;
    // 只锁住一边时，另一边跟着这一边走，别把图片比例弄坏
    if (natW > 0 && natH > 0) {
      if (bg.lock?.w && !bg.lock?.h) bg.h = Math.max(1, Math.round(bg.w * natH / natW));
      else if (bg.lock?.h && !bg.lock?.w) bg.w = Math.max(1, Math.round(bg.h * natW / natH));
    }
    if (!bg.lock?.x) bg.x = Math.round((S.width - bg.w) / 2);
    if (!bg.lock?.y) bg.y = Math.round((S.height - bg.h) / 2);
    bg.lockedCanvas = false;
    clampBg(bg);
    return true;
  };

  // ---------------------------------------------------------------- rows
  // 整体锁：一次把这一行所有字段全部锁上 / 全部解开（任何一项还锁着就显示成锁住）
  const lockAllButton = (item, fields, title) => {
    const button = el("button", "yx-lock yx-lock-all");
    button.type = "button";
    button.title = `${title}：点一下全锁 / 再点全解锁`;
    const sync = () => {
      const lockedCount = fields.filter((field) => !!item.lock?.[field]).length;
      const all = lockedCount === fields.length;
      button.textContent = lockedCount ? "🔒" : "🔓";
      button.classList.toggle("yx-on", lockedCount > 0);
      button.title = all
        ? `${title}：已全部锁定，点这里全部解锁`
        : `${title}：点一下把这一行所有字段都锁上`;
    };
    button.addEventListener("click", () => {
      const all = fields.every((field) => !!item.lock?.[field]);
      item.lock = item.lock || {};
      for (const field of fields) item.lock[field] = !all;
      syncRows();
      paint();
      commit();
    });
    sync();
    button.__sync = sync;
    return button;
  };

  const lockButton = (item, field, title) => {
    const button = el("button", "yx-lock");
    button.type = "button";
    button.title = `${title}：点击上锁 / 解锁`;
    const sync = () => {
      const locked = !!item.lock?.[field];
      button.textContent = locked ? "🔒" : "🔓";
      button.classList.toggle("yx-on", locked);
    };
    button.addEventListener("click", () => {
      item.lock = item.lock || {};
      item.lock[field] = !item.lock[field];
      sync();
      syncRows();
      paint();
      commit();
    });
    sync();
    button.__sync = sync;
    return button;
  };

  // 编号格 = 小锁 +（背景图才有 B 前缀）+ 数字框。
  // 单击这一格仍然是「选中这一行」（多选开着就是加选/减选），双击才进编辑；
  // 平时数字框 readonly，点一下连焦点都不给，免得和选行抢点击。
  const makeNumEditor = (item, which) => {
    const cell = el("div", "yx-num yx-num-cell");
    const input = el("input", "yx-no-input");
    input.type = "text";
    input.inputMode = "numeric";
    input.readOnly = true;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.title = which === "bg"
      ? "背景图编号（B1、B2…）：单击这一格是选中这张图；双击可以改编号（1–999，不能和其他背景图重复）"
      : "框编号（01、02…）：单击这一格是选中这个框；双击可以改编号（1–999，不能和其他框重复）";
    const lock = lockButton(item, "num", "编号");
    cell.appendChild(lock);
    cell.appendChild(input);
    const shown = () => {
      const n = Number(item.__no) || 0;
      if (n <= 0) return "";
      // 两个区都是「字母 + 数字」全在框里：背景图 B1、B2…，框 01、02…
      return which === "bg" ? "B" + n : String(n).padStart(2, "0");
    };
    const sync = (force) => {
      // 正在打字时别把用户输入刷回去（列表有定时刷新）；
      // force=true 用在「编辑结束」时——这时焦点可能还在框里，但必须把值刷回真正的编号
      if (!force && document.activeElement === input) return;
      input.readOnly = true;
      input.value = shown();
    };
    // 平时只读：按下不聚焦、不选中文本，让点击继续往上传给「选行」
    input.addEventListener("mousedown", (event) => {
      if (input.readOnly) event.preventDefault();
    });
    const sameZone = () => (which === "bg" ? S.bgs : S.boxes);
    const beginEdit = () => {
      if (isSourceBg(item) || item.lock?.num) return;
      // 双击 = 两次单击，第一次选中、第二次会取消选中；进编辑时把这一行重新选中，
      // 免得「正在改编号的那一行反而是没选中的」
      if (!S.selected.has(item)) {
        if (!state.multi) S.selected.clear();
        S.selected.add(item);
        syncRows();
        paint();
      }
      input.readOnly = false;
      input.focus();
      input.select();
    };
    const endEdit = (restore) => {
      if (input.readOnly) return;
      input.readOnly = true;
      if (restore) {
        sync(true);
        return;
      }
      // 背景图的框里显示的是「B1」，手改时带不带 B 都认（B7 / b7 / 7 都行）
      const text = String(input.value || "").trim().replace(/^[Bb]\s*/, "");
      const n = /^\d{1,3}$/.test(text) ? Number(text) : NaN;
      if (!(n >= 1 && n <= 999)) {
        showToast("编号只接受 1–999 的整数");
        sync(true);
        return;
      }
      const dup = sameZone().some((other) => other && other !== item
        && !isSourceBg(other) && (Number(other.__no) || 0) === n);
      if (dup) {
        showToast("编号 " + n + " 已经有别的图层在用了");
        sync(true);
        return;
      }
      if ((Number(item.__no) || 0) !== n) {
        item.__no = n;
        if (which === "bg") item.label = "B" + n;
        refreshRows();
        paint();
        commit();
      }
      sync(true);
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        endEdit(false);
      } else if (event.key === "Escape") {
        event.preventDefault();
        endEdit(true);
      }
    });
    input.addEventListener("blur", () => endEdit(false));
    cell.addEventListener("dblclick", (event) => {
      if (event.target && event.target.closest && event.target.closest("button")) return;
      event.preventDefault();
      event.stopPropagation();
      beginEdit();
    });
    sync();
    return { cell, input, sync, beginEdit, endEdit };
  };

  const foldToggle = (button, area) => {
    const open = area.style.display === "none";
    area.style.display = open ? "block" : "none";
    button.classList.toggle("yx-open", open);
    button.textContent = open ? "▴" : "▾";
    layout();
  };

  // 行里的「宽松选中带」：从勾选框到 stopAt 这一格之前，点中间任何非控件的地方都算选中这一行
  // （绘框区到「编号」为止，背景图区到「备注」之前为止）
  const pickZone = (line, stopAt, item) => {
    line.addEventListener("click", (event) => {
      const target = event.target;
      if (!target || target.closest("input, textarea, select, button, .yx-drag")) return;
      // 「编号」格子有自己的点击处理（点一下切换选中），这里再走一遍会一开一关、等于没反应
      if (target.closest(".yx-num")) return;
      if (!stopAt || !stopAt.getBoundingClientRect) return;
      const edge = Number(stopAt.getBoundingClientRect().left) || 0;
      if (!(edge > 0) || event.clientX >= edge) return;
      // 勾选框那格是 <label>：不拦掉浏览器自带的勾选动作，会和这里的切换互相抵消
      if (target.closest("label")) event.preventDefault();
      // 已经选中的再点一次 = 取消选中（和画布上「再点一下取消」保持一致）
      if (S.selected.has(item)) {
        S.selected.delete(item);
      } else {
        if (!state.multi) S.selected.clear();
        S.selected.add(item);
      }
      syncRows();
      paint();
    });
  };

  const rowForBox = (box) => {
    const row = el("div", "yx-table yx-item-wrap");
    row.__item = box;
    row.__isBg = false;
    row.style.display = "flex";
    row.style.flexDirection = "column";
    const line = el("div", "yx-row yx-item yx-box-grid");
    const drag = el("div", "yx-drag", "☰");
    drag.title = "拖动排序：越靠上 = 画面里越上层";
    const check = el("input", "yx-check");
    check.type = "checkbox";
    check.title = "选中这个框（和画布上点击同步）";
    const numEditor = makeNumEditor(box, "box");
    const num = numEditor.cell;

    const lockType = lockButton(box, "type", "类型");
    // 选中带：勾选框 → 编号，这一段的空白处点一下也能选中
    pickZone(line, lockType, box);
    const type = el("select", "yx-sel-type");
    for (const name of TYPES) {
      const option = el("option", null, name);
      option.value = name;
      type.appendChild(option);
    }

    const lockText = lockButton(box, "text", "文字");
    const textWrap = el("div", "yx-field");
    const text = el("input", "yx-in");
    text.placeholder = "框内文字";
    const foldText = el("button", "yx-fold", "▾");
    foldText.type = "button";
    foldText.title = "展开大输入框";
    textWrap.appendChild(text);
    textWrap.appendChild(foldText);

    const lockDesc = lockButton(box, "desc", "描述");
    const descWrap = el("div", "yx-field");
    const desc = el("input", "yx-in");
    desc.placeholder = "描述";
    const foldDesc = el("button", "yx-fold", "▾");
    foldDesc.type = "button";
    foldDesc.title = "展开大输入框";
    descWrap.appendChild(desc);
    descWrap.appendChild(foldDesc);

    const lockW = lockButton(box, "w", "宽");
    const wInput = el("input", "yx-in");
    wInput.type = "number";
    wInput.step = "1";
    const lockH = lockButton(box, "h", "高");
    const hInput = el("input", "yx-in");
    hInput.type = "number";
    hInput.step = "1";

    const lockColor = lockButton(box, "color", "框色");
    const color = el("input", "yx-color");
    color.type = "color";
    color.title = HEAD_HINT.框色;
    const lockPalette = lockButton(box, "palette", "提示词调色板");
    const paletteButton = makePaletteButton("yx-pal-row", () => box);

    const lockX = lockButton(box, "x", "x 坐标");
    const xInput = el("input", "yx-in");
    xInput.type = "number";
    xInput.step = "1";
    xInput.title = "框左下角在画布里的 x 坐标（左下角为原点）";
    const lockY = lockButton(box, "y", "y 坐标");
    const yInput = el("input", "yx-in");
    yInput.type = "number";
    yInput.step = "1";
    yInput.title = "框左下角在画布里的 y 坐标（左下角为原点，向上为正）";

    const eye = el("button", "yx-icon", "👁");
    eye.type = "button";
    eye.title = "隐藏 / 显示这个框（隐藏后不参与提示词编译）";
    const lockAll = lockAllButton(box, BOX_FIELDS, "整体锁");
    const del = el("button", "yx-icon", "✕");
    del.type = "button";
    del.title = "删除这个框";

    // 整体锁放在拖拽手柄右边第二格（和背景图区一致）；列间竖线按 BOX_SEP 的列位插入
    appendCells(line, [drag, lockAll, check, num, lockType, type, lockText, textWrap, lockDesc, descWrap,
      lockW, wInput, lockH, hInput, lockColor, color, lockPalette, paletteButton, lockX, xInput, lockY, yInput,
      eye, del], BOX_SEP);
    row.appendChild(line);

    const bigWrap = el("div", "yx-table");
    bigWrap.style.display = "flex";
    bigWrap.style.flexDirection = "column";
    bigWrap.style.gap = "3px";
    const expandText = el("textarea", "yx-big");
    const expandDesc = el("textarea", "yx-big");
    expandText.title = text.title = HEAD_HINT.文字;
    expandText.placeholder = "框内文字（大输入区）";
    expandDesc.placeholder = "这个框的画面描述（大输入区）";
    expandText.style.display = "none";
    expandDesc.style.display = "none";
    bigWrap.appendChild(expandText);
    bigWrap.appendChild(expandDesc);
    row.appendChild(bigWrap);

    const locked = (field) => !!box.lock?.[field];
    const edit = () => {
      paint();
      commit();
    };

    const syncRow = () => {
      const selected = S.selected.has(box);
      line.classList.toggle("yx-sel", selected);
      line.classList.toggle("yx-hidden-row", !!box.hidden);
      check.checked = selected;
      eye.classList.toggle("yx-off", !!box.hidden);
      eye.textContent = box.hidden ? "🚫" : "👁";
      type.value = box.type;
      const textHint = box.type === TYPE_TEXT ? "框内文字" : "不输出";
      if (text.placeholder !== textHint) {
        text.placeholder = textHint;
        expandText.placeholder = textHint;
      }
      color.value = itemColor(box);
      paletteButton.syncPalette();
      wInput.value = Math.round(box.w);
      hInput.value = Math.round(box.h);
      xInput.value = Math.round(box.x);
      xInput.title = coordXTips();
      yInput.value = yShown(box);
      yInput.title = coordYTips();
      if (document.activeElement !== text) text.value = box.text || "";
      if (document.activeElement !== desc) desc.value = box.desc || "";
      if (document.activeElement !== expandText) expandText.value = box.text || "";
      if (document.activeElement !== expandDesc) expandDesc.value = box.desc || "";
      numEditor.sync();

      type.disabled = locked("type");
      text.disabled = locked("text");
      desc.disabled = locked("desc");
      expandText.disabled = locked("text");
      expandDesc.disabled = locked("desc");
      wInput.disabled = locked("w");
      hInput.disabled = locked("h");
      color.disabled = locked("color");
      xInput.disabled = locked("x");
      yInput.disabled = locked("y");
      for (const button of line.querySelectorAll(".yx-lock")) button.__sync?.();
    };

    check.addEventListener("change", () => {
      if (check.checked) {
        if (!state.multi) S.selected.clear(); // 没开多选：勾一个就只选这一个
        S.selected.add(box);
      } else {
        S.selected.delete(box);
      }
      syncRows();
      paint();
    });

    num.addEventListener("click", (event) => {
      // 点编号格：没选中就选中，已经选中就取消。
      // 多选开着时是加选 / 减选，不再把其它已选对象清掉（以前这里会清成单选）
      if (event.target && event.target.closest && event.target.closest("button")) return;
      event.stopPropagation();
      if (S.selected.has(box)) {
        S.selected.delete(box);
      } else {
        if (!state.multi) S.selected.clear();
        S.selected.add(box);
      }
      syncRows();
      paint();
    });

    type.addEventListener("change", () => {
      if (locked("type")) return;
      box.type = type.value;
      syncRow();
      edit();
    });

    const bind = (input, field, expand) => {
      input.addEventListener("input", () => {
        if (locked(field)) return;
        if (expand && document.activeElement !== expand) expand.value = input.value;
        // 编辑库开着：节点上的改动只做预览，真正写入要等「应用并关闭」
        if (state.editorOpen) return editorNodeEdited(box, field, input.value);
        box[field] = input.value;
        commit();
        paint();
      });
    };
    bind(text, "text", expandText);
    bind(desc, "desc", expandDesc);
    bind(expandText, "text", text);
    bind(expandDesc, "desc", desc);

    foldText.addEventListener("click", () => foldToggle(foldText, expandText));
    foldDesc.addEventListener("click", () => foldToggle(foldDesc, expandDesc));

    const applySize = (input, field) => {
      if (locked(field)) return;
      const value = clampSize(Number(input.value) || MIN_BOX);
      if (field === "w") box.w = clamp(value, MIN_BOX, S.width - box.x);
      else box.h = clamp(value, MIN_BOX, S.height - box.y);
      clampBox(box);
      syncRow();
      edit();
    };
    wInput.addEventListener("change", () => applySize(wInput, "w"));
    hInput.addEventListener("change", () => applySize(hInput, "h"));

    // 左下角原点坐标：x 向右、y 向上，输入后换算回内部左上角坐标
    xInput.addEventListener("change", () => {
      if (locked("x")) return;
      const value = Number(xInput.value);
      if (Number.isFinite(value)) box.x = clamp(value, 0, S.width - box.w);
      clampBox(box);
      syncRow();
      edit();
    });
    // 坐标按当前体系换算：左下原点（y 向上）或草稿 JSON（左上原点、y 向下），内部一律存左上原点的画布坐标
    yInput.addEventListener("change", () => {
      if (locked("y")) return;
      const value = Number(yInput.value);
      if (Number.isFinite(value)) box.y = yFromShown(box, value);
      clampBox(box);
      syncRow();
      edit();
    });

    color.addEventListener("input", () => {
      if (locked("color")) return;
      box.displayColor = String(color.value).toUpperCase();
      edit();
    });

    eye.addEventListener("click", () => {
      box.hidden = !box.hidden;
      syncPaletteTools();
      syncRow();
      edit();
    });

    del.addEventListener("click", () => {
      if (state.confirm !== box) {
        state.confirm = box;
        del.textContent = "确认?";
        del.classList.add("yx-danger");
        clearTimeout(state.confirmTimer);
        state.confirmTimer = setTimeout(() => {
          if (state.confirm === box) {
            state.confirm = null;
            del.textContent = "✕";
            del.classList.remove("yx-danger");
          }
        }, 3000);
        return;
      }
      state.confirm = null;
      clearTimeout(state.confirmTimer);
      const index = S.boxes.indexOf(box);
      if (index >= 0) S.boxes.splice(index, 1);
      S.selected.delete(box);
      S.rows.delete(box);
      refreshRows();
      edit();
    });

    bindReorder(drag, box, false);

    row.__item = box;
    row.__sync = syncRow;
    row.__palette = paletteButton;
    syncRow();
    return row;
  };

  const rowForBg = (bg) => {
    const row = el("div", "yx-table yx-item-wrap");
    row.__item = bg;
    row.__isBg = true;
    // 这一行是不是「导入原图」进来的原图（原图有独立身份：伪槽位、不占 B 编号）
    const source = isSourceBg(bg);
    row.style.display = "flex";
    row.style.flexDirection = "column";
    const line = el("div", source ? "yx-row yx-item yx-bg yx-item-src" : "yx-row yx-item yx-bg");

    const drag = el("div", "yx-drag", "☰");
    drag.title = source
      ? "拖动排序：原图在列表里的位置（列表越靠上越上层；原图默认排在最后＝最底层）"
      : "拖动排序：背景图之间的前后关系（永远在所有绘制框下面）";
    const check = el("input", "yx-check");
    check.type = "checkbox";
    let numEditor = null;
    let num = null;
    if (source) {
      // 原图没有 B 编号：只显示「原图」，不能编辑、也没有编号锁
      num = el("div", "yx-num yx-num-src", "原图");
      num.title = "这张是「导入原图」进来的原图：不占背景图编号，也不占背景图输入口";
    } else {
      numEditor = makeNumEditor(bg, "bg");
      num = numEditor.cell;
    }

    const lockType = el("div", null, "");
    const type = el("div", "yx-bg-type", source ? "原图" : bgSlotName(Number(bg.slot)));
    type.title = source ? "导入原图（不占背景图输入口）" : `对应输入口「${type.textContent}」，与可编辑的 B 编号无关`;
    type.style.fontSize = "12px";
    type.style.color = source ? SOURCE_COLOR : BG_COLOR;

    const lockDesc = lockButton(bg, "desc", "备注");
    // 选中带：勾选框 → 备注之前，这一段的空白处点一下也能选中这张背景图
    pickZone(line, lockDesc, bg);
    const descWrap = el("div", "yx-field");
    const desc = el("input", "yx-in");
    desc.placeholder = "备注（不参与提示词）";
    const foldDesc = el("button", "yx-fold", "▾");
    foldDesc.type = "button";
    descWrap.appendChild(desc);
    descWrap.appendChild(foldDesc);

    const lockW = lockButton(bg, "w", "宽");
    const wInput = el("input", "yx-in");
    wInput.type = "number";
    wInput.step = "1";
    const lockH = lockButton(bg, "h", "高");
    const hInput = el("input", "yx-in");
    hInput.type = "number";
    hInput.step = "1";

    // 背景图没有「颜色」，这一格改成「压暗百分比」：1~100，越大越暗（100 = 全黑）
    const lockDim = el("div", null, "");
    const dimInput = el("input", "yx-in yx-dim-in");
    dimInput.type = "number";
    dimInput.step = "1";
    dimInput.min = "1";
    dimInput.max = "100";
    dimInput.title = "压暗百分比：1~100，越大越暗（100 就是全黑）。只影响这张背景图在画布和生成预览里的明暗";

    const lockX = lockButton(bg, "x", "x 坐标");
    const xInput = el("input", "yx-in");
    xInput.type = "number";
    xInput.title = "背景图左下角在画布里的 x 坐标";
    const lockY = lockButton(bg, "y", "y 坐标");
    const yInput = el("input", "yx-in");
    yInput.type = "number";
    yInput.title = "背景图左下角在画布里的 y 坐标（向上为正）";

    const eye = el("button", "yx-icon", "👁");
    eye.type = "button";
    eye.title = "隐藏 / 显示这张背景图";
    const reset = el("button", "yx-chip", "重置");
    reset.type = "button";
    reset.style.padding = "0 2px";
    reset.style.fontSize = "10px";
    reset.style.lineHeight = "16px";
    reset.title = source
      ? "按原图像素尺寸放回画布左下角（超出画布的部分会显示在画布外并被裁掉）"
      : "按图片原始尺寸放回画布左下角（超出画布的部分会显示在画布外并被裁掉）";
    const del = el("button", "yx-icon", "✕");
    del.type = "button";
    del.title = source
      ? "删掉这一行，同时把这张原图从画布上撤掉（框和其它参数都不动）"
      : "移除这张背景图";

    // 直接作为画布（二次确认）＋ 整体锁
    const canvasBtn = el("button", "yx-chip", "作画布");
    canvasBtn.type = "button";
    canvasBtn.style.padding = "0 2px";
    canvasBtn.style.fontSize = "10px";
    canvasBtn.style.lineHeight = "16px";
    canvasBtn.title = source
      ? "直接作为画布：画布尺寸＝这张原图的原始尺寸（不取整），图片铺满画布并整体锁定"
      : "直接作为画布：画布尺寸＝这张图的原始尺寸，图片铺满画布并整体锁定（点右侧「锁」列解锁）";
    const lockAll = el("button", "yx-icon yx-lock-all", "🔓");
    lockAll.type = "button";

    // 整体锁放在拖拽手柄右边第二格；列间竖线按 BG_SEP 的列位插入
    appendCells(line, [drag, lockAll, check, num, lockType, type, lockDesc, descWrap,
      lockW, wInput, lockH, hInput, lockDim, dimInput, lockX, xInput, lockY, yInput,
      eye, reset, canvasBtn, del], BG_SEP);
    row.appendChild(line);

    const bigWrap = el("div", "yx-table");
    const expandDesc = el("textarea", "yx-big");
    expandDesc.style.display = "none";
    expandDesc.placeholder = "备注";
    bigWrap.appendChild(expandDesc);
    row.appendChild(bigWrap);

    const locked = (field) => !!bg.lock?.[field] || !!bg.lockAll || (!!bg.lockedCanvas && field !== "desc");
    const edit = () => {
      paint();
      commit();
    };

    let confirmTimer = null;
    const resetConfirm = () => {
      canvasBtn.textContent = "作画布";
      canvasBtn.classList.remove("yx-danger");
    };
    canvasBtn.addEventListener("click", () => {
      if (canvasBtn.dataset.confirm === "1") {
        canvasBtn.dataset.confirm = "0";
        clearTimeout(confirmTimer);
        resetConfirm();
        useAsCanvas(bg);
        return;
      }
      canvasBtn.dataset.confirm = "1";
      canvasBtn.textContent = "确认?";
      canvasBtn.classList.add("yx-danger");
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(() => {
        canvasBtn.dataset.confirm = "0";
        resetConfirm();
      }, 3000);
    });

    lockAll.addEventListener("click", () => {
      // 整体锁：只锁「能不能改」，绝不动这张图的位置和尺寸
      bg.lockAll = !bg.lockAll;
      syncRow();
      edit();
    });

    const syncRow = () => {
      const selected = S.selected.has(bg);
      line.classList.toggle("yx-sel", selected);
      line.classList.toggle("yx-hidden-row", !!bg.hidden);
      check.checked = selected;
      eye.classList.toggle("yx-off", !!bg.hidden);
      eye.textContent = bg.hidden ? "🚫" : "👁";
      if (numEditor) numEditor.sync();
      else num.textContent = bg.label || "B";
      wInput.value = Math.round(bg.w);
      hInput.value = Math.round(bg.h);
      xInput.value = Math.round(bg.x);
      xInput.title = coordBgXTips();
      yInput.value = yShown(bg);
      yInput.title = coordBgYTips();
      if (document.activeElement !== dimInput) dimInput.value = String(Math.round(Number(bg.dim) || 45));
      lockAll.textContent = bg.lockAll ? "🔒" : "🔓";
      lockAll.title = bg.lockAll
        ? "整体已锁：宽 / 高 / x / y / 备注 / 压暗都不能改，也不能在画布上拖动缩放；点这里解锁"
        : "整体锁：一键锁住这张图的宽 / 高 / x / y / 备注 / 压暗";
      line.classList.toggle("yx-canvas-row", !!bg.lockedCanvas);
      if (document.activeElement !== desc) desc.value = bg.desc || "";
      if (document.activeElement !== expandDesc) expandDesc.value = bg.desc || "";
      wInput.disabled = locked("w");
      hInput.disabled = locked("h");
      xInput.disabled = locked("x");
      yInput.disabled = locked("y");
      dimInput.disabled = locked("dim");
      desc.disabled = locked("desc");
      expandDesc.disabled = locked("desc");
      for (const button of line.querySelectorAll(".yx-lock")) button.__sync?.();
    };

    check.addEventListener("change", () => {
      if (check.checked) {
        if (!state.multi) S.selected.clear(); // 没开多选：勾一个就只选这一个
        S.selected.add(bg);
      } else {
        S.selected.delete(bg);
      }
      syncRows();
      paint();
    });
    num.addEventListener("click", (event) => {
      // 点编号格切换选中：已选中就取消（和绘框区保持一致）；
      // 多选开着时是加选 / 减选，不再清掉其它已选对象
      if (event.target && event.target.closest && event.target.closest("button")) return;
      event.stopPropagation();
      if (S.selected.has(bg)) {
        S.selected.delete(bg);
      } else {
        if (!state.multi) S.selected.clear();
        S.selected.add(bg);
      }
      syncRows();
      paint();
    });

    const applySize = (input, field) => {
      if (locked(field)) return;
      bg[field] = clamp(Number(input.value) || MIN_BOX, MIN_BOX, MAX_SIZE);
      // 适配方式 = 锁比例 时，手工改宽/高也让另一个方向跟着等比变化
      if (ratioLockEnabled(bg)) {
        const ratio = bgRatio(bg);
        if (field === "w" && !locked("h")) bg.h = clamp(Math.round(bg.w / ratio), MIN_BOX, MAX_SIZE);
        if (field === "h" && !locked("w")) bg.w = clamp(Math.round(bg.h * ratio), MIN_BOX, MAX_SIZE);
      }
      clampBg(bg);
      syncRow();
      edit();
    };
    wInput.addEventListener("change", () => applySize(wInput, "w"));
    hInput.addEventListener("change", () => applySize(hInput, "h"));

    xInput.addEventListener("change", () => {
      if (locked("x")) return;
      const value = Number(xInput.value);
      if (Number.isFinite(value)) bg.x = value;
      clampBg(bg);
      syncRow();
      edit();
    });
    yInput.addEventListener("change", () => {
      if (locked("y")) return;
      const value = Number(yInput.value);
      if (Number.isFinite(value)) bg.y = yFromShown(bg, value);
      clampBg(bg);
      syncRow();
      edit();
    });

    // 压暗百分比：1~100 的整数，步长 1（箭头一次改 1）
    const applyDim = () => {
      if (locked("dim")) {
        dimInput.value = String(Math.round(Number(bg.dim) || 45));
        return;
      }
      const raw = Number(dimInput.value);
      bg.dim = clamp(Number.isFinite(raw) ? Math.round(raw) : 45, 1, 100);
      dimInput.value = String(bg.dim);
      syncRow();
      edit();
    };
    dimInput.addEventListener("change", applyDim);
    dimInput.addEventListener("blur", applyDim);

    desc.addEventListener("input", () => {
      if (locked("desc")) return;
      bg.desc = desc.value;
      if (document.activeElement !== expandDesc) expandDesc.value = desc.value;
      commit();
    });
    expandDesc.addEventListener("input", () => {
      if (locked("desc")) return;
      bg.desc = expandDesc.value;
      if (document.activeElement !== desc) desc.value = expandDesc.value;
      commit();
    });
    foldDesc.addEventListener("click", () => foldToggle(foldDesc, expandDesc));

    eye.addEventListener("click", () => {
      bg.hidden = !bg.hidden;
      syncRow();
      edit();
    });

    reset.addEventListener("click", () => {
      if (!bg.natW || !bg.natH) return;
      if (!locked("w")) bg.w = bg.natW;
      if (!locked("h")) bg.h = bg.natH;
      if (!locked("x")) bg.x = 0;
      if (!locked("y")) bg.y = S.height - bg.h;
      clampBg(bg);
      syncRow();
      edit();
    });

    del.addEventListener("click", () => {
      if (state.confirm !== bg) {
        state.confirm = bg;
        del.textContent = "确认?";
        del.classList.add("yx-danger");
        clearTimeout(state.confirmTimer);
        state.confirmTimer = setTimeout(() => {
          if (state.confirm === bg) {
            state.confirm = null;
            del.textContent = "✕";
            del.classList.remove("yx-danger");
          }
        }, 3000);
        return;
      }
      state.confirm = null;
      clearTimeout(state.confirmTimer);
      if (isSourceBg(bg)) {
        dropSourceBg();
        return;
      }
      S.selected.delete(bg);
      S.rows.delete(bg);
      S.bgs = S.bgs.filter((item) => item !== bg);
      refreshRows();
      paint();
      commit();
    });

    bindReorder(drag, bg, true);

    row.__item = bg;
    row.__sync = syncRow;
    syncRow();
    return row;
  };

  // 拖拽排序：借鉴 VMNodes 的做法——拖动过程中只移动一条插入指示线，
  // 行本身不动（所以不需要每帧测量/重排 DOM），松手时才重排一次。
  function bindReorder(handle, item, isBg) {
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const row = handle.closest(".yx-item-wrap");
      const container = isBg ? bgRows : rows;
      if (!row || row.parentNode !== container) return;
      const startY = event.clientY;
      const pointerId = event.pointerId;
      let dragging = false;

      // 起手时只量一次几何：拖动期间行不动，这份数据一直有效
      const group = Array.from(container.children)
        .filter((child) => child.classList
          && child.classList.contains("yx-item-wrap")
          && !!child.__isBg === isBg
          && child.__item);
      const metas = group.map((child) => {
        const rect = child.getBoundingClientRect();
        return {
          item: child.__item,
          top: child.offsetTop,
          bottom: child.offsetTop + child.offsetHeight,
          mid: rect.top + rect.height / 2,
        };
      });
      const startIndex = metas.findIndex((meta) => meta.item === item);
      let target = startIndex;

      const line = el("div", "yx-drop-line");
      const place = (index) => {
        let top = 0;
        if (metas.length === 0) top = 0;
        else if (index <= 0) top = metas[0].top - 2;
        else if (index >= metas.length) top = metas[metas.length - 1].bottom;
        else top = metas[index].top - 2;
        line.style.top = `${Math.max(0, Math.round(top))}px`;
      };
      const indexAt = (clientY) => {
        let index = 0;
        for (const meta of metas) if (clientY > meta.mid) index += 1;
        return index;
      };

      const onMove = (moveEvent) => {
        if (!dragging) {
          if (Math.abs(moveEvent.clientY - startY) < 3) return;
          dragging = true;
          state.reorderActive = true;
          row.classList.add("yx-dragging");
          container.appendChild(line);
          place(target);
        }
        const index = indexAt(moveEvent.clientY);
        if (index !== target) {
          target = index;
          place(index);
        }
      };

      const onUp = (upEvent) => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
        try { handle.releasePointerCapture?.(pointerId); } catch (err) { /* 忽略 */ }
        if (upEvent && upEvent.type !== "pointercancel" && dragging) {
          target = indexAt(upEvent.clientY);
        }
        line.remove();
        row.classList.remove("yx-dragging");
        state.reorderActive = false;
        if (!dragging) return;
        dragging = false;
        if (target === startIndex || target === startIndex + 1) return;
        const list = isBg ? S.bgs.filter(Boolean) : S.boxes.slice();
        const [moved] = list.splice(startIndex, 1);
        if (!moved) return;
        list.splice(target > startIndex ? target - 1 : target, 0, moved);
        if (isBg) S.bgs = list.concat(S.bgs.filter((entry) => !entry));
        else S.boxes = list;
        refreshRows();
        layout();
        commit();
        paint();
      };

      try { handle.setPointerCapture(pointerId); } catch (err) { /* 忽略 */ }
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    });
  }

  function refreshRows() {
    syncPaletteTools();
    for (const [cells, labels, xTip, yTip] of [
      [boxHeadCells, BOX_LABELS, coordXTips, coordYTips],
      [bgHeadCells, LABELS, coordBgXTips, coordBgYTips],
    ]) {
      const x = cells[labels.indexOf("x")], y = cells[labels.indexOf("y")];
      if (x.title !== xTip()) x.title = xTip();
      if (y.title !== yTip()) y.title = yTip();
    }
    if (state.editorOpen) editorSyncFromNode();
    invalidateHeightCache();
    const __yxT0 = __yxNow();
    // 上一次的行数（数据条数，不是 DOM 行数：空列表时 DOM 里是一个占位行）：
    // refreshRows 末尾用它判断「行集合真的变了没有」，变了才去同步节点高度。
    // 载入工作流时它会被置空，保证「已存过的节点尺寸」不会被插件覆盖。
    const __prevRowCount = state.lastRowCount;
    // 背景图 / 原图有没有变动，决定「画布尺寸来源」下拉里有哪些选项
    syncSizeModeOptions();
    // 任何时候画列表，都先确认每个对象都有编号：一旦编上就跟着对象走，永不改号
    fillMissingNos(S.boxes);
    fillMissingNos(S.bgs);
    // 行变了就允许重新量一次行高（行的内容不同高度可能略有差别）
    state.rowMeasureRetry = 0;
    // 删除/撤销/换工作流之后，选中集合里可能残留已经不存在的对象，这里顺手清掉
    if (S.selected.size) {
      const alive = new Set([...S.boxes, ...S.bgs.filter(Boolean)]);
      for (const item of [...S.selected]) {
        if (!item || !alive.has(item)) S.selected.delete(item);
      }
    }
    const bgs = S.bgs.filter(Boolean);
    bgs.forEach((bg) => {
      // 编号用对象自己的号（新加的往后排），不再跟着列表顺序走；原图那行不编号
      bg.label = isSourceBg(bg) ? SOURCE_LABEL : `B${Number(bg.__no) || 0}`;
    });
    // 两个分区各自一行标题：背景图区在上、绘框区在下，颜色也不同
    // （标题行里除了文字还有本区的「显示行数」，所以只改文字，不重建整行）
    bgTitleNote.textContent = bgs.length ? `${imageCounts()} · 不写进提示词` : "暂未接入背景图";
    boxTitleNote.textContent = S.boxes.length ? `${S.boxes.length} 个框` : "还没有画框";
    // 没有背景图时整块收起，不白占高度
    const showBg = bgs.length > 0;
    for (const item of [bgTitle, bgScroll]) item.style.display = showBg ? "" : "none";
    // 行集合和顺序都没变（只是选中/数值/编号变了）时，不重建 DOM，只同步现有行的值。
    // 每行里有下拉框 + 多个输入框，重建一次的开销远大于同步，框一多差别很明显。
    const sameRows = (container, list) => {
      if (container.children.length !== list.length) return false;
      for (let i = 0; i < list.length; i += 1) {
        const row = S.rows.get(list[i]);
        if (!row || container.children[i] !== row) return false;
      }
      return true;
    };
    const emptyPlaceholder = () => rows.children.length === 1
      && rows.children[0]?.classList?.contains("yx-empty");
    const sameBoxRows = S.boxes.length === 0
      ? (emptyPlaceholder() || rows.children.length === 0)
      : sameRows(rows, S.boxes);
    if (sameBoxRows && sameRows(bgRows, bgs)) {
      // 直接同步，不调 syncRows()：后者声明在下面，初始化早期还没赋值（TDZ）
      for (const row of S.rows.values()) row.__sync?.();
      refreshInfo();
      state.syncBar?.();
      paint();
      state.lastRowCount = S.boxes.length + bgs.length;
      __yxAcc("refreshRows", __yxNow() - __yxT0);
      return;
    }
    rows.textContent = "";
    bgRows.textContent = "";
    S.rows.clear();
    if (S.boxes.length === 0 && bgs.length === 0) {
      rows.appendChild(el("div", "yx-empty", "在画布空白处按住拖动即可画框；接入图片后会自动出现在背景图区"));
    }
    for (const box of S.boxes) {
      const row = rowForBox(box);
      S.rows.set(box, row);
      rows.appendChild(row);
    }
    for (const bg of bgs) {
      const row = rowForBg(bg);
      S.rows.set(bg, row);
      bgRows.appendChild(row);
    }
    refreshInfo();
    state.syncBar?.();
    // 行数变了：重新量一遍列表高度，多了就出滚动条（layout 还没就绪时跳过）
    if (state.layoutReady) layout();
    // 行集合真的变了（加框 / 删框 / 删背景图 / 导入布局）→ 节点高度跟着「刚好装下」
    state.lastRowCount = S.boxes.length + bgs.length;
    fitNodeToContent(__prevRowCount);
    __yxAcc("refreshRows", __yxNow() - __yxT0);
  }

  // 编号重排：按当前列表顺序重排成 01…/B1…
  // 方向＝列表最下面那行（最早画的、画面最下层）拿 01，往上依次 02、03…；
  // 原图不参与；编号被锁住的行保留原来的号，其余行按顺序取「没被占用的最小号」，
  // 这样既不会两行同号，也不会把锁住的那一行顶掉。
  function renumberZone(which) {
    const isBg = which === "bg";
    const items = (isBg ? S.bgs : S.boxes).filter(Boolean).filter((item) => !isSourceBg(item));
    if (!items.length) {
      showToast(isBg ? "背景图区还没有背景图，没什么可重排的" : "绘框区还没有框，没什么可重排的");
      return;
    }
    const locked = new Set();
    for (const item of items) {
      const n = Number(item.__no) || 0;
      if (item.lock?.num && n > 0) locked.add(n);
    }
    // 从列表最下面往上走：最下面那行拿 1，越往上号越大
    let cursor = 1;
    let changed = 0;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      if (item.lock?.num) continue; // 锁住编号的行不动
      while (locked.has(cursor)) cursor += 1;
      if ((Number(item.__no) || 0) !== cursor) {
        item.__no = cursor;
        if (isBg) item.label = "B" + cursor;
        changed += 1;
      }
      cursor += 1;
    }
    if (!changed) {
      showToast("编号已经是按顺序排好的");
      return;
    }
    refreshRows();
    paint();
    commit();
    showToast(isBg
      ? "已重排 " + changed + " 个背景图编号：列表最下面＝B1，往上递增（可 Ctrl+Z 撤销）"
      : "已重排 " + changed + " 个框编号：列表最下面＝01，往上递增（可 Ctrl+Z 撤销）");
  }

  const syncRows = () => {
    syncPaletteTools();
    if (state.editorOpen) editorSyncFromNode();
    for (const row of S.rows.values()) row.__sync?.();
    state.syncBar?.();
  };

  // ---------------------------------------------------------------- layout
  // 这里的每个数字都必须是「算出来的、定的」，绝不去量容器的实时高度：
  // 一旦测量结果反过来影响高度，就会和 flex / 前端布局互相拉扯（抽搐、行被裁）。
  const layoutWidth = () => Math.max(240, stage.clientWidth || 480);

  const LIST_GAP = 3; // 列表里的行间距（.yx-table 的 gap）
  // 两个分区底部留出来的横向滚动条带：节点压窄时内容会溢出，横滚条会盖住最后一行，
  // 所以面板高度里固定把这 10px 算进去（CSS 里 .yx-scroll 的 padding-bottom 同值）。
  const PANEL_SCROLL_PAD = 10;
  const LIST_DEFAULT_ROWS = 20; // 默认显示行数（只数带编号的行）
  const LIST_ROW_LIMIT = 999; // 「显示行数」输入框允许的最大值
  // 行高不写死：行里有 26px 的下拉框，一行其实是 34px 左右，写死 32px 就会少露两行。
  // 这里的值只作首帧的估值，真正的高度由 measureRowHeights() 量出来。
  const FALLBACK_ROW_H = 34;

  // 只数「带编号的行」：空的提示行也算一行（它也占高度），拖拽指示线不算
  const countRows = (container) => {
    if (!container || !container.children) return 0;
    let count = 0;
    for (const child of container.children) {
      if (!child || !child.classList) continue;
      if (child.classList.contains("yx-item-wrap") || child.classList.contains("yx-empty")) count += 1;
    }
    return count;
  };
  const firstRow = (container) => {
    if (!container || !container.children) return null;
    for (const child of container.children) {
      if (!child || !child.classList) continue;
      if (child.classList.contains("yx-item-wrap") || child.classList.contains("yx-empty")) return child;
    }
    return null;
  };

  const bgRowCount = () => countRows(bgRows);
  const boxRowCount = () => countRows(rows);
  const bgRowHeight = () => state.bgRowH || FALLBACK_ROW_H;
  const boxRowHeight = () => state.boxRowH || FALLBACK_ROW_H;
  const bgShowRows = () => readRows(state.bgShowRows);
  const boxShowRows = () => readRows(state.boxShowRows);

  // 量一遍真实行高：行是固定结构（下拉框 26px + 上下 padding + 边框），量一次就够
  const measureRowHeights = () => {
    if (state.lodOn) return false;
    let changed = false;
    try {
      const bgH = Number(firstRow(bgRows)?.offsetHeight) || 0;
      if (bgH > 0 && Math.abs(bgH - (state.bgRowH || 0)) > 0.5) {
        state.bgRowH = bgH;
        changed = true;
      }
      const boxH = Number(firstRow(rows)?.offsetHeight) || 0;
      if (boxH > 0 && Math.abs(boxH - (state.boxRowH || 0)) > 0.5) {
        state.boxRowH = boxH;
        changed = true;
      }
    } catch (_error) {
      // 忽略
    }
    return changed;
  };

  const headHeight = (head) => (Number(head?.offsetHeight) || 0) || 26;
  const groupHeight = (group) => (Number(group?.offsetHeight) || 0) || 22;

  // n 行内容需要的高度（行与行之间有 3px 间距）
  const rowsHeight = (count, rowH) => (count <= 0 ? 0 : count * rowH + (count - 1) * LIST_GAP);
  // 一块分区的高度：表头 + 露出来的那几行；行数超过「显示行数」就只算到上限
  const panelHeight = (head, count, show, rowH) => {
    const headH = headHeight(head);
    if (count <= 0) return Math.round(headH);
    const visible = Math.min(count, Math.max(0, Math.round(show)));
    if (visible <= 0) return Math.round(headH);
    // 末尾那 10px 是横滚条的位置：不加的话横滚条会把最后一行压掉一截
    return Math.round(headH + LIST_GAP + rowsHeight(visible, rowH) + PANEL_SCROLL_PAD);
  };

  // 列表总高度 = 背景图区标题 + 背景图区面板 + 绘框区标题 + 绘框区面板
  const listSections = () => {
    // 交互期间列表是隐藏的，沿用上一次量到的值，别把 0 写进高度缓存
    if (state.lodOn && state.lodSections > 0) return state.lodSections;
    const parts = [];
    if (bgRowCount() > 0) {
      parts.push(groupHeight(bgTitle), panelHeight(bgHead, bgRowCount(), bgShowRows(), bgRowHeight()));
    }
    parts.push(groupHeight(boxTitle), panelHeight(tableHead, boxRowCount(), boxShowRows(), boxRowHeight()));
    const sum = parts.reduce((total, value) => total + value, 0);
    const total = Math.round(8 + sum + (parts.length - 1) * LIST_GAP);
    state.lodSections = total;
    return total;
  };
  // 把两个分区的行全部露出来需要的高度
  const listNeeded = () => {
    const parts = [];
    if (bgRowCount() > 0) {
      parts.push(groupHeight(bgTitle), headHeight(bgHead) + LIST_GAP + rowsHeight(bgRowCount(), bgRowHeight()) + PANEL_SCROLL_PAD);
    }
    parts.push(groupHeight(boxTitle), headHeight(tableHead) + LIST_GAP + rowsHeight(boxRowCount(), boxRowHeight()) + PANEL_SCROLL_PAD);
    const sum = parts.reduce((total, value) => total + value, 0);
    return Math.round(8 + sum + (parts.length - 1) * LIST_GAP);
  };
  // 按两个「显示行数」算出来的列表高度
  const listBaseline = () => listSections();
  // 列表能显示的最大高度 —— 只由两个显示行数决定，节点拉长拉短都不参与
  const listCap = () => listBaseline();

  // 画布区高度（v1.0.3 之前的老算法，已按要求还原）：
  // 只按「画布长宽比 + 窗口预算」算出一个固定值，不跟节点高度联动，拉长压短都不影响它。
  // 例外：「只画框」那一行最右边的「画布区高度」填了数字，就按那个数字显示（留空 = 老算法）。
  const stageHeight = () => {
    const fixed = Math.round(Number(state.stageH) || 0);
    if (fixed > 0) return Math.round(clamp(fixed, 140, 2600));
    const budget = clamp(Math.round((window.innerHeight || 900) * 0.34), 220, 460);
    const natural = Math.round((layoutWidth() * S.height) / Math.max(1, S.width));
    return Math.round(clamp(Math.min(natural, budget), 180, 520));
  };
  // 兼容旧探针：老算法没有「基础 + 额外」两段
  const stageBaseHeight = () => stageHeight();
  const stageExtraHeight = () => 0;

  // 整块 DOM 界面在节点内部的实际起始高度（各控件自然高度之和；量 offsetTop 会被挤压后的布局带偏）
  const domWidgetTop = () => Math.round(nativeTop());

  // 画布区以外被固定占用的高度：列表 + 顶部按钮行/工具条 + 描述框 + 内边距与留白
  const stageReservedHeight = () => Math.round(listBaseline() + chromeHeight() + proseTotalHeight() + 38 + 12);

  // 整块 DOM 界面需要的高度 = 顶部按钮行 + 工具条 + 画布 + 列表（全部是定值，杜绝互相拉扯）
  // chrome 只量顶部两条小按钮行（它们的高度只由文字决定，跟画布/列表无关，量了也不会回路）
  const chromeHeight = () => {
    const now = Date.now();
    if (chromeCacheAt && now - chromeCacheAt < HEIGHT_CACHE_MS && chromeCacheValue > 20) return chromeCacheValue;
    if (state.lodOn && chromeCacheValue > 20) return chromeCacheValue;
    const heights = [];
    try {
      for (const item of [topBar, head, toolsRow, tableBar, statusBar]) heights.push(Number(item?.offsetHeight) || 0);
    } catch (_error) {
      // 忽略
    }
    const measured = heights.reduce((sum, value) => sum + value, 0);
    // 量不到（还没挂到 DOM）时按经验值；量到就把间距/内边距一并加足
    chromeCacheValue = Math.round(measured > 20 ? measured + 38 : 92);
    chromeCacheAt = now;
    return chromeCacheValue;
  };

  // 「显示行数」档时整块界面的高度 —— 也是节点能缩到的最小高度
  // 注意用「理想高度」而不是 stageHeight()：这个值要写进 --comfy-widget-min-height，
  // 一旦把「拉长节点多出来的画布高度」也算进来，节点就再也缩不回去了。
  // +38 = 上下内边距 + 状态栏下面留出的空白（旧渲染会裁掉最底部十几个像素）
  const baseTotalHeight = () => Math.round(stageBaseHeight() + listBaseline() + chromeHeight() + proseTotalHeight() + 38);

  // 节点能缩到的最小高度（与 baseTotalHeight 一致）
  const minTotalHeight = () => baseTotalHeight();

  // 整个节点在「刚好够用」时的高度（只作显示用，不参与行数计算）
  const nodeBaseline = () => Math.round(nativeTop() + baseTotalHeight() + 12);

  // 列表高度：只由「显示行数」决定。拉长 / 缩短节点都不再影响它。
  const listHeight = () => Math.round(listBaseline());

  // 整块 DOM 界面的实际高度（列表按当前显示上限算，画布按理想高度 + 拉长多出来的空间）
  const domDesiredHeight = () => {
    const now = Date.now();
    if (desiredCacheAt && now - desiredCacheAt < HEIGHT_CACHE_MS) return desiredCacheValue;
    if (state.lodOn && desiredCacheValue > 0) return desiredCacheValue;
    desiredCacheValue = Math.round(stageHeight() + listHeight() + chromeHeight() + proseTotalHeight() + 38);
    desiredCacheAt = now;
    return desiredCacheValue;
  };

  // ComfyUI 两套前端（经典画布 / Nodes 2.0）都读这个高度：
  // 2.0 走 computeLayoutSize / --comfy-widget-min-height，经典画布走 computeSize 与元素自身高度
  // 前端计算这块 DOM 控件高度时会读它自己元素上的 --comfy-widget-* 变量，
  // 而那个容器是 root 的父节点，所以变量要同时写到父节点上才生效
  const domHosts = () => {
    const hosts = [root];
    try {
      if (root.parentElement) hosts.push(root.parentElement);
      const element = state.domWidget?.element;
      if (element && element.style) hosts.push(element);
    } catch (_error) {
      // 忽略
    }
    return hosts;
  };

  // 「画布区高度」输入框：留空 = 自动；填数字 = 固定高度（140–2600），
  // 填得比节点剩下的空间还高时，把节点调到刚好装下（按当前行数整体收放）
  function applyStageHeightInput() {
    const input = state.stageHInput;
    if (!input) return;
    const digits = String(input.value || "").replace(/[^0-9]/g, "").slice(0, 4);
    const parsed = digits ? parseInt(digits, 10) || 0 : 0;
    const value = parsed > 0 ? Math.round(clamp(parsed, 140, 2600)) : 0;
    state.stageH = value;
    input.value = value ? String(value) : "";
    node.properties = node.properties || {};
    // 0 也要存下来：存过 0 才是「明确要自动」，没存过按默认 600
    node.properties.yxStageH = value;
    layout();
    // 画布区高度改小（或改回自动）时也要把节点收回来：强制贴合，既撑高也压矮。
    if (typeof state.fitNodeToContent === "function") state.fitNodeToContent(0, true);
    else {
      try {
        const need = Math.round(neededNodeHeight());
        const current = Math.round(Number(node?.size?.[1]) || 0);
        if (need > current && node?.setSize) node.setSize([node.size[0], need]);
      } catch (_error) {
        // 忽略
      }
    }
    commit();
  }
  state.applyStageHeightInput = applyStageHeightInput;

  const applyPanelSizes = () => {
    try {
      const bgPx = panelHeight(bgHead, bgRowCount(), bgShowRows(), bgRowHeight()) + "px";
      const boxPx = panelHeight(tableHead, boxRowCount(), boxShowRows(), boxRowHeight()) + "px";
      if (bgScroll.style.height !== bgPx) bgScroll.style.height = bgPx;
      if (boxScroll.style.height !== boxPx) boxScroll.style.height = boxPx;
    } catch (_error) {
      // 忽略
    }
  };

  const applyDomLayoutSize = () => {
    applyPanelSizes();
    const height = domDesiredHeight() + "px";
    // 最小高度按「画布区压到 140」算：节点被拉高时它不跟着长，所以能再缩回来，
    // 也不会出现「拉长 → 最小高度变大 → 再也缩不动」的死循环。
    const minHeight = minTotalHeight() + "px";
    if (root.style.height !== height) root.style.height = height;
    if (root.style.minHeight !== minHeight) root.style.minHeight = minHeight;
    for (const host of domHosts()) {
      try {
        if (host.style.getPropertyValue("--comfy-widget-min-height") !== minHeight) {
          host.style.setProperty("--comfy-widget-min-height", minHeight);
        }
        if (host.style.getPropertyValue("--comfy-widget-max-height") !== "4000px") {
          host.style.setProperty("--comfy-widget-max-height", "4000px");
        }
      } catch (_error) {
        // 极老的浏览器没有 CSS 变量，忽略
      }
    }
  };

  // 上方那些原生参数控件大约占多高（兜底估算，测不到 offsetTop 时用）
  // proseMode：'actual' 用当前描述框高度；'auto' 用文字需要的高度；'min' 用最小高度
  const widgetStackHeight = (proseMode = "actual") => {
    let sum = 0;
    for (const item of node.widgets || []) {
      if (state.domWidget && item === state.domWidget) continue;
      if (item.hidden) continue;
      // 「整体描述」的高度单独控制
      if (proseWidget && item === proseWidget) {
        sum += proseMode === "min" ? PROSE_MIN : proseMode === "auto" ? proseAutoPx : proseHeight();
        continue;
      }
      let height = 24;
      if (typeof item.computeSize === "function") {
        try {
          const size = item.computeSize();
          const value = Array.isArray(size) ? Number(size[1]) : NaN;
          if (Number.isFinite(value) && value > 0) height = value;
        } catch (_error) {
          // 忽略个别控件算不出尺寸的情况
        }
      }
      // 上限 96：多行文本框在某些前端会被拉成几百像素，绝不能让它反过来把节点撑长
      sum += clamp(height, 18, 96);
    }
    return sum;
  };

  // DOM 控件在整个节点里的起始高度。
  // 一律用「各控件自然高度之和」估算：直接量 offsetTop 会被挤压后的布局带偏，
  // 反而形成「量到得越矮→节点越矮→挤得越狠」的死循环。
  const nativeTop = () => widgetStackHeight() + 46;
  // 「刚好够用」的节点高度：只算基础高度（不含拉长节点多给画布的那部分），
  // 否则每次载入都会把节点又撑高一点点
  const baseNodeHeight = () => Math.round(widgetStackHeight("auto") + 46 + baseTotalHeight() + 14);
  const neededNodeHeight = () => baseNodeHeight();

  let fitPending = false;
  // 节点高度现在会跟着列表行数自动收放（见 fitNodeToContent）：行数变了就调到刚好装下，行数没变时不碰节点尺寸。
  // 拉高、压回、贴长文、删长文都只影响文本框内部的滚动条。
  const syncNodeHeight = () => {};
  const fitNode = () => {};

  // 首次加载：如果工作流里没存过尺寸（还是默认的小方块），一次性撑到「刚好够用」；
  // 已经存过自定义尺寸就保持原样——你调过的尺寸下次打开还在
  const fitNodeInitial = () => {
    if (!node.setSize) return;
    const need = Math.round(neededNodeHeight());
    const current = node.size || [980, need];
    const width0 = Math.round(current[0] || 0);
    const height0 = Math.round(current[1] || 0);
    const isDefault = !width0 || !height0 || width0 < 480 || height0 < 320;
    // 宽度：初次加载就保证列表整行能完整露出来（列多、窄了会把右边的按钮挤掉），
    // 用户此前存过更窄的尺寸也先撑到最小可视宽度，之后再自己拉宽/压窄都随你
    const width = Math.max(980, requiredNodeWidth(), width0 || 980);
    const height = isDefault ? Math.max(need, 560) : height0;
    if (width !== width0 || height !== height0) {
      node.setSize([width, height]);
    }
  };

  // 行集合真的变了（加框 / 删框 / 删背景图 / 导入布局）之后，把节点高度同步到「刚好装下」。
  // 目标高度直接沿用「画布区高度输入框」那条已经在用的公式 neededNodeHeight()，
  // 它把原生控件高度 + 46 + 列表/画布/描述/状态栏 + 14 全算在内，不会把底部裁掉。
  // 只在「行数变化」时触发：手动拉高 / 压矮节点不会触发，所以不会和用户调尺寸打架。
  // fitBusy 是重入锁：setSize 可能立刻引起前端 onResize → 重排，期间挡住重复调整。
  const fitNodeToContent = (prevRowCount, force = false) => {
    if (!state.ready || !node || typeof node.setSize !== "function" || state.fitBusy) return;
    if (state.lodOn && force) return;
    const rowCount = S.boxes.length + S.bgs.filter(Boolean).length;
    if (!force) {
      if (!Number.isFinite(prevRowCount)) return;
      if (rowCount === prevRowCount) return;
    }
    const need = Math.round(neededNodeHeight());
    const current = Math.round(Number(node.size?.[1]) || 0);
    if (!need || !current || Math.abs(need - current) <= 6) return;
    state.fitBusy = true;
    try {
      node.setSize([Math.round(Number(node.size?.[0]) || 980), need]);
      if (node.graph && typeof node.graph.setDirtyCanvas === "function") {
        node.graph.setDirtyCanvas(true, true);
      }
    } catch (_error) {
      // 忽略
    } finally {
      setTimeout(() => {
        state.fitBusy = false;
      }, 80);
    }
  };
  state.fitNodeToContent = fitNodeToContent;

  // 工作流重新挂载时，宿主可能晚于首轮布局才写回旧高度。只在恢复阶段校正，
  // 不把节点自身高度用于计算内容高度，也不在普通拖动/缩放时持续收缩。
  let loadFitTimer = 0;
  const scheduleLoadFit = (onlyExcess = false) => {
    clearTimeout(loadFitTimer);
    const delays = [120, 240, 420, 900];
    let pass = 0;
    const run = () => {
      loadFitTimer = 0;
      if (state.disposed) return;
      if (!root.isConnected || !root.offsetWidth || state.lodOn || !state.layoutReady) {
        state.fitOnMount = true;
        return;
      }
      state.fitOnMount = false;
      if (app.canvas?.resizing_node === node) return;
      invalidateHeightCache();
      // 晚到的校正只处理明显多出来的空间，不跟手工微调争夺高度。
      if ((!onlyExcess && pass < 2) || node.size?.[1] - neededNodeHeight() > 180) {
        fitNodeToContent(0, true);
      }
      if (pass < delays.length) loadFitTimer = setTimeout(run, delays[pass++]);
    };
    run();
  };
  state.scheduleLoadFit = scheduleLoadFit;

  const layout = () => {
    // 交互降级期间元素是 display:none，量出来的高度全是 0，会把缓存写坏。
    // 这时只记一个待办，等松手（LOD 关闭）再统一排一次。
    if (state.lodOn) {
      state.lodPending = true;
      return;
    }
    invalidateHeightCache();
    metricsDirty = true;
    // 画布宽高的数字控件可能晚于这里才挂到 DOM 上（2.0 还会重建输入框），
    // 每次布局都强制重写一遍箭头步长，保证「倍数改了箭头立刻按新步长走」
    syncCanvasStep(true);
    // 先按当前文本估一下描述框该多高（MIN~MAX），再排全景
    syncProseAuto();
    // 描述框高度：只跟节点高度走（拉高节点就变高，压回就变矮）
    applyProseHeight();
    // 画布高度：定值，不依赖容器
    const height = stageHeight() + "px";
    if (stage.style.height !== height) stage.style.height = height;
    // 行高是量出来的：第一帧可能还没量到，量到真实行高后再补一次布局，
    // 保证「显示行数」算出来的高度刚好装下那么多行（不会出现最后一行只露半截）
    if (measureRowHeights() && (state.rowMeasureRetry || 0) < 3) {
      state.rowMeasureRetry = (state.rowMeasureRetry || 0) + 1;
      const token = state.rowMeasureRetry;
      setTimeout(() => {
        if (state.rowMeasureRetry !== token) return;
        try {
          layout();
        } catch (_error) {
          // 忽略
        }
      }, 60);
    }
    applyDomLayoutSize();
    // 载入工作流后第一次布局：节点如果比「当前显示行数」需要的高度还矮，
    // 一次性撑到刚好够用（只做一次；之后你拉长压短都不再碰节点尺寸）
    if (state.pendingGrow && node?.setSize) {
      state.pendingGrow = false;
      try {
        const need = Math.round(neededNodeHeight());
        const current = Math.round(Number(node.size?.[1]) || 0);
        if (need > current) node.setSize([node.size[0], need]);
      } catch (_error) {
        // 忽略
      }
    }
    fitNode();
    state.layoutReady = true;
    state.updateStatus?.();
    paint();
  };

  // 节点被拉宽 / 压窄时，画布盒子跟着变，但 canvas 的背板尺寸只在 paint() 里才更新。
  // 不重绘就会出现「旧位图被 CSS 100% 拉伸铺满新盒子」——看起来就是画布比例变了、
  // 背景图被横向拉宽。这里在盒子尺寸真的变化时补一次布局+重绘（同一帧内合并）。
  const relayoutSoon = () => {
    if (state.relayoutPending) return;
    state.relayoutPending = true;
    const run = () => {
      state.relayoutPending = false;
      try {
        layout();
      } catch (_error) {
        // 忽略
      }
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  };
  if (typeof ResizeObserver === "function") {
    try {
      state.stageObserver = new ResizeObserver(() => {
        const width = Math.round(stage.clientWidth);
        const height = Math.round(stage.offsetHeight);
        const last = state.lastStageBox;
        if (last && last[0] === width && last[1] === height) return;
        state.lastStageBox = [width, height];
        relayoutSoon();
      });
      state.stageObserver.observe(stage);
    } catch (_error) {
      // 极老浏览器没有 ResizeObserver，靠下面的 node.onResize 兜底
    }
  }
  const originalNodeOnResize = node.onResize;
  node.onResize = function (...args) {
    if (typeof originalNodeOnResize === "function") {
      try {
        originalNodeOnResize.apply(this, args);
      } catch (_error) {
        // 忽略
      }
    }
    relayoutSoon();
  };

  // ---------------------------------------------------------------- drawing
  // 重绘合帧：一帧内几十次 paint() 只会真绘一次。拖动、载入、批量改数据时
  // 以前是「每次改都同步重绘」，一次重绘上百毫秒就直接把界面拖死。
  // 退出交互降级：恢复显示，并把交互期间攒下的布局补上（一次就好）
  const resumeFromLod = () => {
    if (!state.lodOn && !state.lodPending) return;
    state.lodOn = false;
    try {
      root.classList.remove("yx-lod");
    } catch (error) {
      // 忽略
    }
    invalidateHeightCache();
    if (state.lodPending) {
      state.lodPending = false;
      try {
        layout();
      } catch (error) {
        // 忽略
      }
    }
  };
  state.lodResume = () => resumeFromLod();

  let paintRaf = 0;
  let paintDirty = false;
  function paintSync() {
    paintDirty = false;
    if (paintRaf) {
      const id = paintRaf;
      paintRaf = 0;
      try { cancelAnimationFrame(id); } catch (error) {}
    }
    paintNow();
  }
  function paint() {
    paintDirty = true;
    __yxPerfCalls.paint += 1;
    if (paintRaf) return;
    paintRaf = requestAnimationFrame(() => {
      paintRaf = 0;
      if (!paintDirty) return;
      paintDirty = false;
      paintNow();
    });
  }
  function paintNow() {
    if (!ctx) return;
    __yxPerfCalls.draw += 1;
    const __yxT0 = __yxNow();
    const g = paintGeo();
    const __yxTG = __yxNow();
    __yxAcc("paint.geo", __yxTG - __yxT0);
    const dpr = window.devicePixelRatio || 1;
    // 背板分辨率按「视觉像素」给足（工作流放大时也清晰），但绘制坐标系统一用布局像素，
    // 于是 q = 背板像素 / 布局像素；上限 4096 防止放大过头把显存打爆。
    const k = g.k || 1;
    const rawW = g.cw * k * dpr;
    const rawH = g.ch * k * dpr;
    const cap = 4096;
    const shrink = Math.min(1, cap / Math.max(rawW, rawH));
    const bw = Math.max(1, Math.round(rawW * shrink));
    const bh = Math.max(1, Math.round(rawH * shrink));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    {
      const __yxT = __yxNow();
      __yxAcc("paint.alloc", __yxT - __yxTG);
    }
    const q = bw / g.cw || dpr;
    ctx.setTransform(q, 0, 0, q, 0, 0);
    ctx.clearRect(0, 0, g.cw, g.ch);

    ctx.fillStyle = "#111218";
    ctx.fillRect(0, 0, g.cw, g.ch);

    const left = g.ox;
    const top = g.oy;
    const cw = S.width * g.scale;
    const chh = S.height * g.scale;

    // 画布区域
    ctx.fillStyle = "#0b0c10";
    ctx.fillRect(left, top, cw, chh);

    // 背景图：列表越靠上越上层，所以倒着画
    const bgs = S.bgs.filter(Boolean);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, cw, chh);
    ctx.clip();
    for (let i = bgs.length - 1; i >= 0; i -= 1) {
      const bg = bgs[i];
      if (!bg.image || bg.hidden) continue;
      drawBackground(ctx, bg, g, left, top, String(wFit?.value ?? "锁比例"), true);
    }
    // 同一左上角的背景图只错开编号牌，不移动图片。优先显示上层编号。
    const tagEnds = new Map();
    for (const bg of bgs) {
      if (!bg.image || bg.hidden) continue;
      const no = Number(bg.__no) || (Number(bg.slot) || 0) + 1;
      const tag = isSourceBg(bg) ? SOURCE_LABEL : `B${no}`;
      const origin = `${bg.x},${bg.y}`;
      const x = tagEnds.get(origin) ?? (left + bg.x * g.scale);
      const label = drawTag(ctx, tag, x, top + bg.y * g.scale, itemColor(bg));
      tagEnds.set(origin, x + label.width + 2);
    }
    ctx.restore();
    {
      const __yxT = __yxNow();
      __yxAcc("paint.bg", __yxT - __yxTG);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, cw, chh);
    ctx.clip();

    if (state.axes !== false) drawThirds(ctx, g, left, top, cw, chh);
    if (state.hDivOn) drawDivisors(ctx, "h", state.hDiv, left, top, cw, chh, state.hDivColor);
    if (state.diagOn) drawDiagonals(ctx, left, top, cw, chh, state.diagColor);
    if (state.vDivOn) drawDivisors(ctx, "v", state.vDiv, left, top, cw, chh, state.vDivColor);
    if (state.grid !== false) drawGrid(ctx, g, left, top, cw, chh);
    if (state.axes !== false) drawAxes(ctx, g, left, top, cw, chh);
    

    {
      const __yxT = __yxNow();
      __yxAcc("paint.grid", __yxT - __yxTG);
    }

    // 框：列表越靠上 = 越上层，所以从后往前画
    for (let i = S.boxes.length - 1; i >= 0; i -= 1) {
      drawBox(ctx, S.boxes[i], i, g, left, top);
    }

    // 选中的背景图描边（背景图在框下面，选中框仍然画在最上面）
    for (const bg of bgs) {
      if (!S.selected.has(bg) || bg.hidden) continue;
      const bx = left + bg.x * g.scale;
      const by = top + bg.y * g.scale;
      const bwid = bg.w * g.scale;
      const bhei = bg.h * g.scale;
      ctx.save();
      ctx.strokeStyle = BG_COLOR;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(bx + 1, by + 1, Math.max(1, bwid - 2), Math.max(1, bhei - 2));
      ctx.restore();
      drawHandles(ctx, bg, g, left, top);
    }

    ctx.restore();

    {
      const __yxT = __yxNow();
      __yxAcc("paint.box", __yxT - __yxTG);
    }

    // 画布边框
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, cw - 1, chh - 1);

    __yxAcc("paint", __yxNow() - __yxT0);
    // 底部状态栏跟着画布一起刷新（内部有字符串比较，重复调用不写 DOM）
    state.updateStatus?.();
  }

  function drawBackground(c, bg, g, left, top, fit, dim = true) {
    const bx = left + bg.x * g.scale;
    const by = top + bg.y * g.scale;
    const bwid = bg.w * g.scale;
    const bhei = bg.h * g.scale;
    c.save();
    c.beginPath();
    c.rect(bx, by, bwid, bhei);
    c.clip();
    drawFitted(c, bg.image, bx, by, bwid, bhei, fit);
    c.restore();
    if (dim) {
      // 每张背景图自己的「压暗百分比」：1~100，数字越大越暗（100 就是全黑）
      const alpha = clamp(Number(bg.dim) || 45, 0, 100) / 100;
      if (alpha > 0) {
        c.fillStyle = `rgba(0,0,0,${alpha})`;
        c.fillRect(bx, by, bwid, bhei);
      }
    }
  }

  // 画布上的编号小牌子（框用 01、02…，背景图用 B1、B2…）。
  // 字号只跟「画布缩放」走：滚轮放大画布时牌子跟着变大；工作流整体缩放不影响它（那样会越小越糊）。
  function drawTag(c, text, px, py, color) {
    const zoom = Math.max(1, Number(state.zoom) || 1);
    const fs = Math.round(clamp(14 * zoom, 14, 64));
    const pad = Math.round(fs * 0.38);
    c.save();
    c.font = `600 ${fs}px ui-monospace, monospace`;
    c.textAlign = "left";
    c.textBaseline = "middle";
    const lw = c.measureText(text).width + pad * 2;
    const lh = Math.round(fs * 1.45);
    c.fillStyle = color;
    c.fillRect(px, py, lw, lh);
    c.fillStyle = "#0d0e12";
    c.fillText(text, px + pad, py + lh / 2 + 0.5);
    c.restore();
    return { width: lw, height: lh };
  }

  // 画图和换图时还原的框共用同一套变换，包括留白、裁切和锁定的矩形。
  function fittedImageRect(image, x, y, w, h, fit) {
    const iw = image.naturalWidth || image.width || 1;
    const ih = image.naturalHeight || image.height || 1;
    if (fit === "填充") return { x, y, w, h };
    const scale = fit === "裁切" ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    return { x: x + (w - dw) / 2, y: y + (h - dh) / 2, w: dw, h: dh };
  }

  function drawFitted(c, image, x, y, w, h, fit) {
    const rect = fittedImageRect(image, x, y, w, h, fit);
    c.drawImage(image, rect.x, rect.y, rect.w, rect.h);
  }

  function drawGrid(c, g, left, top, cw, chh) {
    // 网格：先按 16 画线；画得太密就自动抽稀，保证任何缩放级别都能看清
    let lineStep = GRID;
    while (lineStep * g.scale < 7) lineStep *= 2;
    // 点阵：点间距至少 6 个屏幕像素，否则抽稀（永远是 16 的整数倍）
    let dotStep = GRID;
    while (dotStep * g.scale < 6) dotStep *= 2;

    c.save();
    c.beginPath();
    c.rect(left, top, cw, chh);
    c.clip();

    c.strokeStyle = "rgba(255,255,255,0.08)";
    c.lineWidth = 1;
    c.beginPath();
    for (let x = 0; x <= S.width; x += lineStep) {
      const px = Math.round(left + x * g.scale) + 0.5;
      c.moveTo(px, top);
      c.lineTo(px, top + chh);
    }
    for (let y = 0; y <= S.height; y += lineStep) {
      const py = Math.round(top + y * g.scale) + 0.5;
      c.moveTo(left, py);
      c.lineTo(left + cw, py);
    }
    c.stroke();

    // 16 像素点阵
    c.fillStyle = "rgba(255,255,255,0.3)";
    for (let x = 0; x <= S.width; x += dotStep) {
      const px = Math.round(left + x * g.scale);
      for (let y = 0; y <= S.height; y += dotStep) {
        c.fillRect(px, Math.round(top + y * g.scale), 1, 1);
      }
    }
    c.restore();
  }

  // 三分线：构图参考，不影响提示词
  function drawThirds(c, g, left, top, cw, chh) {
    c.save();
    c.beginPath();
    c.rect(left, top, cw, chh);
    c.clip();
    c.strokeStyle = "rgba(255,214,102,0.22)";
    c.lineWidth = 1;
    c.setLineDash([6, 5]);
    c.beginPath();
    for (const ratio of [1 / 3, 2 / 3]) {
      const px = Math.round(left + cw * ratio) + 0.5;
      const py = Math.round(top + chh * ratio) + 0.5;
      c.moveTo(px, top);
      c.lineTo(px, top + chh);
      c.moveTo(left, py);
      c.lineTo(left + cw, py);
    }
    c.stroke();
    c.restore();
  }

  // 自定义等分线：dir="h" 画横向线（把高度等分），dir="v" 画竖向线
  function drawDivisors(c, dir, count, left, top, cw, chh, color) {
    const n = Math.max(2, Math.round(Number(count) || 2));
    c.save();
    c.beginPath();
    c.rect(left, top, cw, chh);
    c.clip();
    c.strokeStyle = color || "#ff8a8a";
    c.lineWidth = 1;
    c.setLineDash([]);
    c.beginPath();
    for (let i = 1; i < n; i += 1) {
      const ratio = i / n;
      if (dir === "h") {
        const py = Math.round(top + chh * ratio) + 0.5;
        c.moveTo(left, py);
        c.lineTo(left + cw, py);
      } else {
        const px = Math.round(left + cw * ratio) + 0.5;
        c.moveTo(px, top);
        c.lineTo(px, top + chh);
      }
    }
    c.stroke();
    c.restore();
  }

  function drawDiagonals(c, left, top, cw, chh, color) {
    c.save();
    c.beginPath();
    c.rect(left, top, cw, chh);
    c.clip();
    c.strokeStyle = color || "#ff8a8a";
    c.lineWidth = 1;
    c.setLineDash([]);
    c.beginPath();
    c.moveTo(left + 0.5, top + 0.5);
    c.lineTo(left + cw - 0.5, top + chh - 0.5);
    c.moveTo(left + cw - 0.5, top + 0.5);
    c.lineTo(left + 0.5, top + chh - 0.5);
    c.stroke();
    c.restore();
  }

  function niceStep(total) {
    const steps = [16, 32, 64, 128, 256, 512, 1024, 2048];
    const g = geo();
    for (const step of steps) {
      if (step * g.scale >= 44) return step;
    }
    return steps[steps.length - 1];
  }

  function drawAxes(c, g, left, top, cw, chh) {
    // 左下角为原点：x 向右、y 向上
    const step = niceStep(Math.max(S.width, S.height));
    c.save();
    c.beginPath();
    c.rect(left, top, cw, chh);
    c.clip();
    c.strokeStyle = "rgba(120,190,255,0.5)";
    c.fillStyle = "rgba(150,200,255,0.85)";
    c.lineWidth = 1;
    c.font = "10px ui-monospace, monospace";
    if (coordIsDraft()) {
      // 草稿 JSON 坐标：左上角为原点，x 向右、y 向下（和导入/导出的草稿 JSON 完全一致）
      // 横轴在上边、纵轴在左边：分成两条独立的线画。
      // 千万别连成一条折线——那样会从底边左端斜拉到顶边右端，多出一条对角线。
      c.beginPath();
      c.moveTo(left + 0.5, top + 0.5);
      c.lineTo(left + cw, top + 0.5);
      c.stroke();
      c.beginPath();
      c.moveTo(left + 0.5, top + 0.5);
      c.lineTo(left + 0.5, top + chh - 0.5);
      c.stroke();
      c.textAlign = "center";
      c.textBaseline = "top";
      for (let x = 0; x <= S.width; x += step) {
        const px = left + x * g.scale;
        c.beginPath();
        c.moveTo(Math.round(px) + 0.5, top + 1);
        c.lineTo(Math.round(px) + 0.5, top + 5);
        c.stroke();
        c.fillText(String(x), clamp(px, left + 12, left + cw - 12), top + 6);
      }
      c.textAlign = "left";
      c.textBaseline = "middle";
      for (let y = 0; y <= S.height; y += step) {
        const py = top + y * g.scale;
        c.beginPath();
        c.moveTo(left + 1, Math.round(py) + 0.5);
        c.lineTo(left + 5, Math.round(py) + 0.5);
        c.stroke();
        if (y !== 0) c.fillText(String(y), left + 6, clamp(py, top + 8, top + chh - 8));
      }
      c.restore();
      return;
    }
    c.textBaseline = "bottom";
    c.beginPath();
    c.moveTo(left + 0.5, top);
    c.lineTo(left + 0.5, top + chh - 0.5);
    c.lineTo(left + cw, top + chh - 0.5);
    c.stroke();
    c.textAlign = "center";
    for (let x = 0; x <= S.width; x += step) {
      const px = left + x * g.scale;
      c.beginPath();
      c.moveTo(Math.round(px) + 0.5, top + chh - 1);
      c.lineTo(Math.round(px) + 0.5, top + chh - 5);
      c.stroke();
      c.fillText(String(x), clamp(px, left + 12, left + cw - 12), top + chh - 6);
    }
    c.textAlign = "left";
    c.textBaseline = "middle";
    for (let y = 0; y <= S.height; y += step) {
      const py = top + chh - y * g.scale;
      c.beginPath();
      c.moveTo(left + 1, Math.round(py) + 0.5);
      c.lineTo(left + 5, Math.round(py) + 0.5);
      c.stroke();
      // 原点只留 x 轴那一个 0，避免左下角出现两个 0
      if (y !== 0) c.fillText(String(y), left + 6, clamp(py, top + 8, top + chh - 8));
    }
    c.restore();
  }

  // 只量一小段前缀；拖动或平移时复用摘录，避免对长描述整段断行。
  const briefCache = new WeakMap();
  const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;
  function briefExcerpt(c, box, source, limit) {
    const cached = briefCache.get(box);
    if (cached?.source === source && cached.limit === limit) return cached;
    const text = source.trim().replace(/\s+/g, " ");
    const parts = [];
    for (const part of graphemes ? graphemes.segment(text) : text) {
      parts.push(graphemes ? part.segment : part);
      if (parts.length === 32) break;
    }
    let line = parts.join("");
    if (line.length < text.length || c.measureText(line).width > limit) {
      let lo = 0, hi = parts.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (c.measureText(parts.slice(0, mid).join("") + "…").width <= limit) lo = mid;
        else hi = mid - 1;
      }
      line = parts.slice(0, lo).join("").trimEnd();
      const space = line.lastIndexOf(" ");
      if (space >= line.length * 0.65 && /[a-z]/i.test(parts[lo] || "")) line = line.slice(0, space);
      line += "…";
    }
    const result = { source, limit, line, width: c.measureText(line).width };
    briefCache.set(box, result);
    return result;
  }

  function drawBriefPrompt(c, box, x, y, w, h, tag) {
    const source = box.type === TYPE_TEXT && box.text?.trim() ? box.text : box.desc;
    if (!source) return;
    // 优先和编号共用一行，窄而高的框改放在编号下方。
    const below = w - tag.width < 58 && h >= tag.height + 20;
    const dx = below ? 2 : Math.ceil(tag.width);
    const dy = below ? tag.height : 4;
    const limit = Math.min(132, Math.floor(w - dx - 10));
    if (limit < 12 || h - dy < 16) return;
    c.save();
    c.font = "12px system-ui, sans-serif";
    c.textBaseline = "middle";
    const excerpt = briefExcerpt(c, box, source, limit);
    if (excerpt.line && excerpt.width <= limit) {
      c.fillStyle = "rgba(12,16,24,0.78)";
      c.fillRect(x + dx, y + dy, Math.ceil(excerpt.width) + 8, 16);
      c.fillStyle = "#f0f3fa";
      c.fillText(excerpt.line, x + dx + 4, y + dy + 8);
    }
    c.restore();
  }

  function drawBox(c, box, index, g, left, top) {
    const x = left + box.x * g.scale;
    const y = top + box.y * g.scale;
    const w = Math.max(1, box.w * g.scale);
    const h = Math.max(1, box.h * g.scale);
    const color = itemColor(box);
    const selected = S.selected.has(box);

    if (box.hidden) {
      c.save();
      c.setLineDash([4, 3]);
      c.strokeStyle = "rgba(160,160,170,0.5)";
      c.lineWidth = 1;
      c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      c.restore();
      return;
    }

    c.fillStyle = rgba(color, selected ? 0.2 : 0.12);
    c.fillRect(x, y, w, h);
    c.strokeStyle = color;
    c.lineWidth = selected ? 2 : 1;
    c.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));

    // 编号标签（用自己的编号：新画的往后排，不受列表顺序影响）
    const label = String(Number(box.__no) || index + 1).padStart(2, "0");
    const tag = drawTag(c, label, x, y, color);
    if (state.boxPromptMode === "brief") {
      drawBriefPrompt(c, box, x, y, w, h, tag);
    } else if (state.boxPromptMode === "full" && (box.desc || (box.type === TYPE_TEXT && box.text))) {
      const tagH = tag.height;
      const lines = [];
      if (box.type === TYPE_TEXT && box.text) lines.push(box.text);
      if (box.desc) lines.push(box.desc);
      const fontSize = Math.round(clamp(Math.min(w, h) * 0.32, 9, 14));
      const lineHeight = fontSize + 3;
      c.save();
      c.beginPath();
      c.rect(x + 2, y + tagH + 2, Math.max(1, w - 4), Math.max(1, h - tagH - 6));
      c.clip();
      c.fillStyle = "rgba(240,240,245,0.92)";
      c.font = `${fontSize}px system-ui, sans-serif`;
      c.textBaseline = "top";
      // 从编号牌子下沿再留 4px 开始排，避免牌子变大后把第一行文字的上半截裁掉
      let ty = Math.round(y + tagH + 4);
      const wrapped = __yxWrapLines(c, lines.join("\n"), Math.max(4, w - 8), fontSize);
      for (const line of wrapped) {
        if (ty >= y + h - 2) break;
        c.fillText(line, x + 4, ty);
        ty += lineHeight;
      }
      c.restore();
    }

    // 色条只读提示词调色板。超过画面像素数时只采样显示，不改变实际色号。
    const palette = visiblePalette(box);
    if (palette.length) {
      const segments = Math.min(palette.length, Math.ceil(w));
      for (let i = 0; i < segments; i++) {
        const start = Math.round(x + w * i / segments);
        const end = Math.round(x + w * (i + 1) / segments);
        c.fillStyle = palette[Math.floor(i * palette.length / segments)];
        c.fillRect(start, y, end - start, Math.min(4, h));
      }
    }

    if (selected) drawHandles(c, box, g, left, top);
  }

  function drawHandles(c, item, g, left, top) {
    const x = left + item.x * g.scale;
    const y = top + item.y * g.scale;
    const w = Math.max(1, item.w * g.scale);
    const h = Math.max(1, item.h * g.scale);
    c.save();
    c.fillStyle = "#ffffff";
    c.strokeStyle = "#3f78ff";
    c.lineWidth = 1;
    const size = HANDLE_SIZE;
    for (const handle of HANDLES) {
      const hx = x + w * handle.fx - size / 2;
      const hy = y + h * handle.fy - size / 2;
      c.fillRect(hx, hy, size, size);
      c.strokeRect(hx + 0.5, hy + 0.5, size - 1, size - 1);
    }
    c.restore();
  }

  // ---------------------------------------------------------------- hit test
  const itemsInZOrder = () => [...S.boxes, ...S.bgs.filter(Boolean)];

  const hitTest = (point) => {
    for (const item of itemsInZOrder()) {
      if (item.hidden) continue;
      if (point.x >= item.x && point.x <= item.x + item.w
        && point.y >= item.y && point.y <= item.y + item.h) {
        return item;
      }
    }
    return null;
  };

  const handleHit = (item, point) => {
    const tol = Math.min(HANDLE_TOL / geo().scale, Math.max(3, Math.min(item.w, item.h) * 0.25));
    const right = item.x + item.w;
    const bottom = item.y + item.h;
    // 角优先于边，避免小框上「角」被「边」抢走
    for (const handle of HANDLES) {
      const hx = item.x + item.w * handle.fx;
      const hy = item.y + item.h * handle.fy;
      if (Math.abs(point.x - hx) <= tol && Math.abs(point.y - hy) <= tol) return handle.dir;
    }
    // 框太小时退化为「贴着某条边就算」，但必须落在该边的线段范围内，
    // 否则在框外很远的地方（同一水平/垂直线上）也会被误判成点到了手柄
    const insideX = point.x >= item.x - tol && point.x <= right + tol;
    const insideY = point.y >= item.y - tol && point.y <= bottom + tol;
    if (insideX && Math.abs(point.y - item.y) <= tol) return "n";
    if (insideX && Math.abs(point.y - bottom) <= tol) return "s";
    if (insideY && Math.abs(point.x - item.x) <= tol) return "w";
    if (insideY && Math.abs(point.x - right) <= tol) return "e";
    return null;
  };

  // 单击色条打开编辑；按住拖动仍按原有的移动/缩放逻辑走，白色手柄始终优先。
  function onPaletteStrip(box, point, scale) {
    if (!box || box.isBg || !visiblePalette(box).length || box.lock?.palette) return false;
    const dy = (point.y - box.y) * scale;
    if (dy < 0 || dy > Math.min(5, box.h * scale)) return false;
    if (!S.selected.has(box)) return true;
    const dx = (point.x - box.x) * scale, w = box.w * scale;
    return Math.min(dx, w - dx, Math.abs(dx - w / 2)) > HANDLE_SIZE / 2 + 1;
  }

  // ---------------------------------------------------------------- editing
  const beginEdit = (item) => {
    commitEdit();
    const box = item;
    const field = box.type === TYPE_TEXT ? "text" : "desc";
    if (box.lock?.[field]) return showToast("该字段已锁定，请先在绘框区解锁");
    const g = geo();
    const theCanvas = canvas.getBoundingClientRect();
    const theStage = stage.getBoundingClientRect();
    const ta = el("textarea", "yx-edit");
    ta.value = box.type === TYPE_TEXT ? (box.text || "") : (box.desc || "");
    ta.placeholder = box.type === TYPE_TEXT ? "框内文字…" : "描述…";
    ta.style.fontSize = "11px";
    // 用「画布矩形 + 居中留白」算绝对位置，输入框就会正好压在框上
    ta.style.left = (theCanvas.left - theStage.left) + g.ox + box.x * g.scale + "px";
    ta.style.top = (theCanvas.top - theStage.top) + g.oy + box.y * g.scale + "px";
    ta.style.width = Math.max(24, box.w * g.scale) + "px";
    ta.style.height = Math.max(20, box.h * g.scale) + "px";
    ta.style.borderColor = itemColor(box);
    stage.appendChild(ta);
    state.editing = { item: box, ta };
    S.selected.clear();
    S.selected.add(box);
    syncRows();
    paint();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.addEventListener("pointerdown", (event) => event.stopPropagation());
    ta.addEventListener("input", () => {
      if (box.lock?.[field]) return;
      if (state.editorOpen) editorNodeEdited(box, field, ta.value);
      else box[field] = ta.value;
      syncRows();
      if (!state.editorOpen) commit();
      paint();
    });
    ta.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        commitEdit();
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        commitEdit();
      }
      event.stopPropagation();
    });
  };

  const commitEdit = () => {
    const editing = state.editing;
    if (!editing) return;
    state.editing = null;
    editing.ta.remove();
    syncRows();
    if (!state.editorOpen) commit();
  };

  // ---------------------------------------------------------------- pointer
  const startCreate = (point) => {
    const start = {
      x: snap(clamp(point.x, 0, S.width)),
      y: snap(clamp(point.y, 0, S.height)),
    };
    const box = newBox(state.activeType, clamp(start.x, 0, S.width - MIN_BOX), clamp(start.y, 0, S.height - MIN_BOX), 0, 0);
    box.x = clamp(start.x, 0, S.width - MIN_BOX);
    box.y = clamp(start.y, 0, S.height - MIN_BOX);
    box.w = 0;
    box.h = 0;
    state.pending = box;
    // 起点也一起夹进画布：否则从留白处落笔时，横向拖到画布内才会有反应
    state.drag = { kind: "create", item: box, start: start, created: false };
    paint();
  };
  // 点是否落在画布（那张图片）范围里；画布区两侧 / 上下的黑色留白不算
  const insideCanvas = (point) => point.x >= 0 && point.y >= 0 && point.x <= S.width && point.y <= S.height;

  const pointerDown = (event) => {
    if (event.button === 2) {
      // 右键按下：先记下来，拖动超过 4px 才算「平移画布」；没拖动就是普通右键菜单
      state.panDrag = {
        sx: event.clientX,
        sy: event.clientY,
        px: state.panX || 0,
        py: state.panY || 0,
        moved: false,
      };
      canvas.setPointerCapture?.(event.pointerId);
      state.panPointer = event.pointerId;
      return;
    }
    if (event.button !== 0) return;
    if (state.editing) commitEdit();
    state.bgTap = null;
    const point = eventPoint(event);
    const g = geo();

    // 「只画框」打开，或按住 Shift / Alt：跳过所有选中与拖动，直接在按下处开一个新框
    if (state.drawOnly || event.shiftKey || event.altKey) {
      // 画布两侧 / 上下的黑色留白不算画布：在那里落笔不画框（否则会出现「只能纵向拉、横向没反应」）
      if (!insideCanvas(point)) return;
      startCreate(point);
      capture(event);
      return;
    }

    let hit = hitTest(point);
    const paletteTap = onPaletteStrip(hit, point, g.scale)
      ? { box: hit, x: event.clientX, y: event.clientY } : null;
    // 1) 手柄：只对「已选中」的对象生效（未选中的对象不参与，避免点到附近就被选中）
    for (const item of itemsInZOrder()) {
      if (item.hidden) continue;
      if (item.lockedCanvas || item.lockAll) continue;
      if (!S.selected.has(item)) continue;
      const handle = handleHit(item, point);
      if (handle) {
        state.drag = { kind: "resize", item, handle, start: point, rect: { ...item },
          paletteTap: item === hit ? paletteTap : null };
        capture(event);
        return;
      }
    }

    // 2) 命中某个框 / 背景图
    if (hit && hit.isBg) {
      if (hit.lockedCanvas) {
        // 已经当画布用的背景图：整块让给画框，不能被选中 / 拖动
        hit = null;
      } else if (!S.selected.has(hit)) {
        // 普通背景图：单击即可选中。但按下去就拖动时仍然算「画新框」，
        // 所以先不急着选中——记下它，松手时如果没拖出框就选中这张图。
        state.bgTap = hit;
        hit = null;
      }
    }
    if (hit) {
      const wasSelected = S.selected.has(hit);
      if (!wasSelected) {
        if (!state.multi) S.selected.clear(); // 没开多选：只留这一个
        S.selected.add(hit);
        syncRows();
        paint();
      }
      const moving = [...S.selected].filter((item) => !item.hidden && !item.lockedCanvas && !item.lockAll);
      state.drag = {
        kind: "move",
        paletteTap,
        item: hit,
        start: point,
        origin: new Map(moving.map((item) => [item, { x: item.x, y: item.y }])),
        // 再点一下（不拖动）＝取消选中，与多选开关无关
        clickCandidate: wasSelected ? hit : null,
        moved: false,
      };
      capture(event);
      return;
    }

    // 3) 空白处：画新框（只认画布范围内的空白，画布外的留白不算）
    if (!insideCanvas(point)) {
      // 画布外的黑色留白：单击一下 = 取消所有选中
      state.deselectTap = true;
      return;
    }
    startCreate(point);
    capture(event);
  };

  const capture = (event) => {
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (_error) {
      /* 忽略：不支持指针捕获时退化为 document 监听 */
    }
  };

  const pointerMove = (event) => {
    const drag = state.drag;
    if (!drag) return;
    if (drag.paletteTap) {
      if (Math.hypot(event.clientX - drag.paletteTap.x, event.clientY - drag.paletteTap.y) < 4) return;
      drag.paletteTap = null;
    }
    const point = eventPoint(event);
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;

    if (drag.kind === "create") {
      const sx0 = clamp(snap(drag.start.x), 0, S.width);
      const sy0 = clamp(snap(drag.start.y), 0, S.height);
      const ex = clamp(snap(point.x), 0, S.width);
      const ey = clamp(snap(point.y), 0, S.height);
      const left = Math.min(sx0, ex);
      const top = Math.min(sy0, ey);
      const rect = {
        x: left,
        y: top,
        w: Math.max(0, Math.max(sx0, ex) - left),
        h: Math.max(0, Math.max(sy0, ey) - top),
      };
      if (!drag.created && (rect.w >= MIN_BOX || rect.h >= MIN_BOX)) {
        const candidate = newBox(state.activeType, rect.x, rect.y,
          Math.max(MIN_BOX, rect.w), Math.max(MIN_BOX, rect.h));
        clampBox(candidate);
        candidate.__no = nextLabelNo(S.boxes);
        S.boxes.unshift(candidate);
        S.selected.clear();
        S.selected.add(candidate);
        state.pending = null;
        drag.created = true;
        drag.item = candidate;
        refreshRows();
      } else if (drag.created) {
        const item = drag.item;
        item.x = rect.x;
        item.y = rect.y;
        item.w = Math.max(MIN_BOX, rect.w);
        item.h = Math.max(MIN_BOX, rect.h);
        clampBox(item);
        syncRows();
      }
      paint();
      return;
    }

    if (drag.kind === "move") {
      if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) drag.moved = true;
      for (const [item, origin] of drag.origin) {
        if (!item.lock?.x) item.x = origin.x + dx;
        if (!item.lock?.y) item.y = origin.y + dy;
        clampItem(item);
      }
      syncRows();
      paint();
      return;
    }

    if (drag.kind === "resize") {
      const item = drag.item;
      const rect = drag.rect;
      const dir = drag.handle || "se";
      const lock = item.lock || {};
      // 允许负坐标（背景图可以伸出画布），所以不能直接用 snap()
      const snapEdge = (value) => Math.round(value / GRID) * GRID;
      let left = rect.x;
      let top = rect.y;
      let right = rect.x + rect.w;
      let bottom = rect.y + rect.h;

      if (!lock.w) {
        if (WEST_DIRS.has(dir) && !lock.x) left = snapEdge(rect.x + dx);
        if (EAST_DIRS.has(dir)) right = snapEdge(rect.x + rect.w + dx);
      }
      if (!lock.h) {
        if (NORTH_DIRS.has(dir) && !lock.y) top = snapEdge(rect.y + dy);
        if (SOUTH_DIRS.has(dir)) bottom = snapEdge(rect.y + rect.h + dy);
      }

      let w = right - left;
      let h = bottom - top;

      // 背景图填充方式 = 锁比例：拖任意控制点都保持原图长宽比。
      // 拖动过程中用未吸附的原始位移（跟手），松手时再吸到 16 的整数倍。
      if (ratioLockEnabled(item)) {
        const ratio = bgRatio(item);
        const horizontal = WEST_DIRS.has(dir) || EAST_DIRS.has(dir);
        const vertical = NORTH_DIRS.has(dir) || SOUTH_DIRS.has(dir);
        // 方向在第一次移动时定死，避免拖动中途两个方向来回抢导致「卡顿、不跟手」
        if (!drag.axis) {
          const relX = Math.abs(dx) / Math.max(1, rect.w);
          const relY = Math.abs(dy) / Math.max(1, rect.h);
          drag.axis = horizontal && (!vertical || relX >= relY) ? "w" : "h";
        }
        const dw = EAST_DIRS.has(dir) ? dx : -dx; // 正数＝变宽
        const dh = SOUTH_DIRS.has(dir) ? dy : -dy; // 正数＝变高
        let nw;
        let nh;
        if (lock.w && lock.h) {
          nw = rect.w;
          nh = rect.h;
        } else if (lock.w) {
          nw = rect.w;
          nh = nw / ratio;
        } else if (lock.h) {
          nh = rect.h;
          nw = nh * ratio;
        } else if (drag.axis === "h") {
          nh = clamp(rect.h + dh, MIN_BOX, MAX_SIZE);
          nw = nh * ratio;
        } else {
          nw = clamp(rect.w + dw, MIN_BOX, MAX_SIZE);
          nh = nw / ratio;
        }
        nw = Math.round(clamp(nw, MIN_BOX, MAX_SIZE));
        nh = Math.round(clamp(nh, MIN_BOX, MAX_SIZE));
        // 固定对面那条边（角/边都是），另一方向保持原位
        const nx = WEST_DIRS.has(dir) ? (rect.x + rect.w) - nw
          : EAST_DIRS.has(dir) ? rect.x
            : rect.x + (rect.w - nw) / 2;
        const ny = NORTH_DIRS.has(dir) ? (rect.y + rect.h) - nh
          : SOUTH_DIRS.has(dir) ? rect.y
            : rect.y + (rect.h - nh) / 2;
        item.w = nw;
        item.h = nh;
        if (!lock.x) item.x = nx;
        if (!lock.y) item.y = ny;
        clampItem(item);
        syncRows();
        paint();
        return;
      }

      if (w < MIN_BOX) {
        w = MIN_BOX;
        if (WEST_DIRS.has(dir)) left = right - w;
        else right = left + w;
      }
      if (h < MIN_BOX) {
        h = MIN_BOX;
        if (NORTH_DIRS.has(dir)) top = bottom - h;
        else bottom = top + h;
      }

      if (!lock.w) item.w = clamp(w, MIN_BOX, MAX_SIZE);
      if (!lock.h) item.h = clamp(h, MIN_BOX, MAX_SIZE);
      if (!lock.x) item.x = WEST_DIRS.has(dir) ? left : rect.x;
      if (!lock.y) item.y = NORTH_DIRS.has(dir) ? top : rect.y;

      clampItem(item);
      syncRows();
      paint();
      return;
    }
  };

  const pointerUp = (event) => {
    if (state.panDrag) {
      const moved = state.panDrag.moved;
      state.panDrag = null;
      try { canvas.releasePointerCapture?.(state.panPointer); } catch (error) { /* 忽略 */ }
      state.panPointer = null;
      // 拖动过就在紧接着的 contextmenu 事件里吃掉菜单；没拖动照常弹菜单
      state.skipMenu = moved;
      canvas.style.cursor = "crosshair";
      if (moved) paint();
      return;
    }
    if (state.deselectTap) {
      // 在画布外的黑色留白里单击：取消选中（不画框、不动任何对象）
      state.deselectTap = false;
      if (!state.drag && S.selected.size) {
        S.selected.clear();
        syncRows();
        paint();
      }
    }
    const drag = state.drag;
    if (!drag) return;
    state.drag = null;
    if (drag.paletteTap && event && Math.hypot(event.clientX - drag.paletteTap.x, event.clientY - drag.paletteTap.y) < 4) {
      editPalette(drag.paletteTap.box);
      return;
    }
    if (drag.kind === "create") {
      const box = drag.item;
      if (!drag.created || box.w < MIN_BOX || box.h < MIN_BOX) {
        // 只是点了一下空白：理解为「取消所有选中」，方便随后在背景图上直接画框；
        // 如果按下的位置正好在没选中的背景图上，这一下就是「单击选中那张图」
        if (!drag.created) {
          const tapBg = state.bgTap;
          S.selected.clear();
          if (tapBg) S.selected.add(tapBg);
          syncRows();
          paint();
        }
        if (drag.created) {
          S.boxes = S.boxes.filter((item) => item !== box);
          S.selected.delete(box);
          refreshRows();
        }
      } else {
        clampBox(box);
        S.selected.clear();
        S.selected.add(box);
        state.bgTap = null;
        refreshRows();
        commit();
      }
      paint();
      return;
    }
    if (drag.kind === "move" && drag.clickCandidate && !drag.moved) {
      S.selected.delete(drag.clickCandidate);
      syncRows();
      paint();
      return;
    }
    if (drag.kind === "resize" && ratioLockEnabled(drag.item)) {
      // 松手时把尺寸吸到 16 的整数倍（拖动过程中不吸，才跟手），长宽比保持不变
      const item = drag.item;
      const dir = drag.handle || "";
      if (!item.lock?.w && !item.lock?.h) {
        const ratio = bgRatio(item);
        const wSnap = Math.max(GRID, Math.round(item.w / GRID) * GRID);
        const hSnap = Math.max(1, Math.round(wSnap / ratio));
        if (WEST_DIRS.has(dir)) item.x += item.w - wSnap;
        if (NORTH_DIRS.has(dir)) item.y += item.h - hSnap;
        item.w = wSnap;
        item.h = hSnap;
        clampItem(item);
        syncRows();
        paint();
      }
    }
    commit();
  };

  const pointerCancel = () => {
    state.drag = null;
    state.pending = null;
    state.deselectTap = false;
    paint();
  };

  canvas.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    pointerDown(event);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (state.panDrag) {
      const pan = state.panDrag;
      const k = viewScale(canvas) || 1;
      // 鼠标位移是视觉像素，平移量是布局像素 → 除以工作流缩放倍率
      const dx = (event.clientX - pan.sx) / k;
      const dy = (event.clientY - pan.sy) / k;
      if (!pan.moved && Math.hypot(dx, dy) < 4) return;
      pan.moved = true;
      if ((state.zoom || 1) <= 1.0005) {
        // 100% 时画布正好铺满，没有可平移的空间
        canvas.style.cursor = "crosshair";
        return;
      }
      state.panX = pan.px + dx;
      state.panY = pan.py + dy;
      canvas.style.cursor = "grabbing";
      paint();
      syncZoomBadge();
      return;
    }
    if (!state.drag) {
      if (state.drawOnly) {
        // 只画框：画布上一律十字，不给选中/缩放光标
        canvas.style.cursor = "crosshair";
        return;
      }
      // 悬停反馈：未选中任何东西时是画框十字；选中对象的控制点显示缩放光标，
      // 选中对象内部显示移动箭头
      const point = eventPoint(event);
      let cursor = "crosshair";
      for (const item of itemsInZOrder()) {
        if (item.hidden) continue;
        if (point.x >= item.x && point.x <= item.x + item.w && onPaletteStrip(item, point, geo().scale)) {
          cursor = "pointer";
          break;
        }
        if (S.selected.has(item)) {
          const dir = handleHit(item, point);
          if (dir) {
            cursor = HANDLE_CURSOR[dir] || "crosshair";
            break;
          }
        }
        if (point.x >= item.x && point.x <= item.x + item.w
          && point.y >= item.y && point.y <= item.y + item.h) {
          if (S.selected.has(item) && !item.lockedCanvas && !item.lockAll) cursor = "move";
          break;
        }
      }
      canvas.style.cursor = cursor;
      return;
    }
    // 拖动中：画框保持十字，移动/缩放用对应光标
    const drag = state.drag;
    if (drag.kind === "create") canvas.style.cursor = "crosshair";
    else if (drag.kind === "move") canvas.style.cursor = "move";
    else if (drag.kind === "resize") canvas.style.cursor = HANDLE_CURSOR[drag.handle] || "crosshair";
    event.preventDefault();
    pointerMove(event);
  });
  canvas.addEventListener("pointerup", (event) => {
    event.preventDefault();
    pointerUp(event);
  });
  canvas.addEventListener("pointercancel", pointerCancel);
  canvas.addEventListener("lostpointercapture", () => {
    if (state.drag) pointerUp();
    if (state.panDrag) pointerUp();
  });

  // 画布缩放角标（只有缩放/平移过才出现，点一下复位）
  const zoomBadge = el("button", "yx-zoombadge", "缩放 100%");
  zoomBadge.type = "button";
  zoomBadge.style.display = "none";
  zoomBadge.title = "点击复原：100%、回到居中";
  zoomBadge.addEventListener("pointerdown", (event) => event.stopPropagation());
  zoomBadge.addEventListener("click", (event) => {
    event.stopPropagation();
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    paint();
  });
  if (stage.appendChild) stage.appendChild(zoomBadge);

  const syncZoomBadge = () => {
    const zoom = state.zoom || 1;
    const offset = Math.abs(state.panX || 0) > 1 || Math.abs(state.panY || 0) > 1;
    const active = Math.abs(zoom - 1) > 0.001 || offset;
    if (zoomBadge.style) {
      zoomBadge.style.display = active ? "block" : "none";
      zoomBadge.textContent = `缩放 ${Math.round(zoom * 100)}%`;
    }
    state.updateStatus?.();
  };

  // 滚轮缩放：以鼠标位置为中心，只改显示不动数据
  const zoomByWheel = (event) => {
    const g = geo();
    const k = g.k || 1;
    const px = (event.clientX - g.rect.left) / k;
    const py = (event.clientY - g.rect.top) / k;
    const cx = (px - g.ox) / g.scale;
    const cy = (py - g.oy) / g.scale;
    const factor = Math.exp(-event.deltaY * 0.0018);
    const zoom = clamp((state.zoom || 1) * factor, 1, 8);
    if (Math.abs(zoom - (state.zoom || 1)) < 0.0005) return;
    state.zoom = zoom;
    if (zoom <= 1.0005) {
      // 最小就是 100%（居中）：不再缩小，也不再保留平移
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
      paint();
      syncZoomBadge();
      return;
    }
    const scale = g.fit * zoom;
    const limit = Math.max(g.cw, g.ch) * 2;
    state.panX = clamp(px - cx * scale - (g.cw - S.width * scale) / 2, -limit, limit);
    state.panY = clamp(py - cy * scale - (g.ch - S.height * scale) / 2, -limit, limit);
    paint();
    syncZoomBadge();
  };

  // 挂在 window 的捕获阶段：ComfyUI 自己的滚轮处理（图缩放）会比画布冒泡更早拿到事件，
  // 只有抢在捕获阶段处理，滚轮缩放才不会被前端吞掉。
  // 节点的屏幕矩形：用画布的缩放/位移（纯数字）算，不读 DOM 几何。
  // 只作「粗筛」用——指针明显不在这个节点上时，滚轮事件直接放过。
  let graphCanvasRectCache = null;
  const graphCanvasRect = () => {
    try {
      const el = node?.graph?.canvas?.canvas;
      if (!el || typeof el.getBoundingClientRect !== "function") return null;
      const now = Date.now();
      if (graphCanvasRectCache && now - graphCanvasRectCache.at < 500) return graphCanvasRectCache.rect;
      const rect = el.getBoundingClientRect();
      graphCanvasRectCache = { at: now, rect: { left: Number(rect.left) || 0, top: Number(rect.top) || 0 } };
      return graphCanvasRectCache.rect;
    } catch (_error) {
      return null;
    }
  };
  const nodeScreenRect = () => {
    try {
      const ds = node?.graph?.canvas?.ds;
      const base = graphCanvasRect();
      if (!ds || !base || !node?.pos || !node?.size) return null;
      const scale = Number(ds.scale) || 1;
      const ox = Number(ds.offset?.[0]) || 0;
      const oy = Number(ds.offset?.[1]) || 0;
      const left = base.left + (Number(node.pos[0]) + ox) * scale;
      const top = base.top + (Number(node.pos[1]) + oy) * scale;
      const right = left + (Number(node.size[0]) || 0) * scale;
      const bottom = top + (Number(node.size[1]) || 0) * scale;
      if (!(right > left && bottom > top)) return null;
      // 留一圈余量：宁可多做一次精确判断，也不要误把节点内的滚轮放走
      const pad = 24;
      return { left: left - pad, top: top - pad, right: right + pad, bottom: bottom + pad };
    } catch (_error) {
      return null;
    }
  };
  const pointOutsideNode = (event) => {
    const rect = nodeScreenRect();
    if (!rect) return false;
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
  };

  const onWheelZoom = (event) => {
    if (event.__yxZoomed) return;
    if ((state.modal && !state.editorOpen) || event.target?.closest?.(".yx-pal-overlay")) return;
    const target = event.target;
    if (target && target.closest && target.closest(".yx-menu,.yx-list,.yx-modal,.yx-editor,.yx-chat-box,.yx-set-box,.yx-tagact-box,.yx-pv-box,textarea,input,select")) return;
    // 粗筛：指针不在这个节点附近就直接放过（此时不需要任何 DOM 测量）
    if (pointOutsideNode(event)) return;
    const rect = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
    if (!rect) return;
    if (event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom) return;
    event.__yxZoomed = true;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (state.editing) commitEdit();
    zoomByWheel(event);
  };
  state.wheelZoomHandler = onWheelZoom;
  window.addEventListener?.("wheel", onWheelZoom, { capture: true, passive: false });
  // 画布自己再挂一份：万一前端把 window 上的事件拦掉了，鼠标直接落在画布上时仍然能缩放
  canvas.addEventListener("wheel", onWheelZoom, { passive: false });
  canvas.addEventListener("dblclick", (event) => {
    event.preventDefault();
    if (state.drawOnly) return; // 只画框模式：双击不进入文字编辑
    const point = eventPoint(event);
    for (const item of itemsInZOrder()) {
      if (item.hidden) continue;
      if (point.x >= item.x && point.x <= item.x + item.w
        && point.y >= item.y && point.y <= item.y + item.h) {
        if (item.isBg) {
          // 双击背景图（没有被别的框 / 背景图盖住的地方）＝选中它
          if (!item.lockedCanvas) {
            if (!state.multi) S.selected.clear();
            S.selected.add(item);
            syncRows();
            paint();
          }
        } else {
          beginEdit(item);
        }
        return;
      }
    }
  });

  // 点画布外任何位置都退出框内输入
  const onEditorOutsideDown = (event) => {
    if (state.editing && event.target !== state.editing.ta) commitEdit();
  };
  document.addEventListener("pointerdown", onEditorOutsideDown, true);

  // ---------------------------------------------------------------- background inputs
  const ensureBgInputs = () => {
    const inputs = node.inputs || [];
    const bgInputs = inputs.filter((slot) => bgSlotIndex(slot.name) >= 0);
    let connected = 0;
    while (connected < MAX_BG) {
      const name = bgSlotName(connected);
      const slot = bgInputs.find((item) => item.name === name);
      if (!slot || slot.link == null) break;
      connected += 1;
    }
    if (connected < MAX_BG) {
      const name = bgSlotName(connected);
      if (!bgInputs.some((item) => item.name === name)) {
        node.addInput(name, "IMAGE");
      }
    }
    // 删掉多出来的空位（只保留一个空位）
    for (const slot of node.inputs || []) {
      const index = bgSlotIndex(slot.name);
      if (index < 0) continue;
      if (index > connected && slot.link == null) {
        const at = node.inputs.indexOf(slot);
        if (at >= 0) node.removeInput(at);
      }
    }
  };

  const imageURL = (info) => {
    if (!info) return null;
    if (typeof info === "string") return info;
    if (!info.filename) return null;
    const params = new URLSearchParams({
      filename: info.filename,
      subfolder: info.subfolder || "",
      type: info.type || "temp",
    });
    return `/view?${params.toString()}`;
  };

  // LiteGraph 里 input.link 是「连线 id（数字）」，连线对象在 graph.links[id]；
  // 某些新版前端直接把连线对象挂在 input.link 上，所以两种都兼容。
  // 返回 { id: 上游节点 id, slot: 上游输出口下标 }：宽 / 高接的是哪个口，
  // 比「上游第几个数字参数」可信得多，宽高接反了也能纠正。
  const linkOrigin = (slot) => {
    const link = slot?.link;
    if (link == null) return null;
    const take = (record) => {
      const id = Number(record?.origin_id);
      if (!Number.isFinite(id)) return null;
      const at = Number(record?.origin_slot);
      return { id, slot: Number.isFinite(at) ? at : null };
    };
    if (typeof link === "object") return take(link);
    for (const graph of [node.graph, app?.graph].filter(Boolean)) {
      const table = graph?.links || graph?._links;
      let record = null;
      if (Array.isArray(table)) record = table[link] || null;
      else if (table && typeof table.get === "function") record = table.get(link) || null;
      else if (table && typeof table === "object") record = table[link] || null;
      if (!record) record = graph?.getLink?.(link) || null;
      if (record) return take(record);
    }
    return null;
  };
  const linkOriginId = (slot) => linkOrigin(slot)?.id ?? null;

  // ------------------------------------------------- 外部接入的画布尺寸
  // 「画布宽 / 画布高 / 画布缩放长度」一旦被转成输入接了上游，ComfyUI 只把上游的值送进后端，
  // 前端控件里留的还是接上那一刻的旧值 —— 表现就是「手动输入、点箭头都能实时变，接了线画布就不动了」。
  // 这里每帧（限流）去上游节点读它当前的参数，等价于「把上游的值当成你自己填的值」。
  const LINK_WIDTH_NAMES = ["画布宽", "宽", "宽度", "w", "width", "分辨率宽", "宽(px)", "宽 px", "宽px", "canvas_width"];
  const LINK_HEIGHT_NAMES = ["画布高", "高", "高度", "h", "height", "分辨率高", "高(px)", "高 px", "高px", "canvas_height"];
  const LINK_LENGTH_NAMES = ["画布缩放长度", "缩放长度", "长度", "长", "长边", "基准长度", "size", "length", "总长"];
  const inputSlot = (name) => (node.inputs || []).find((item) => String(item?.name || "") === name) || null;
  const widgetInt = (w) => {
    const raw = w?.value;
    if (raw == null || typeof raw === "boolean") return null;
    if (typeof raw === "string" && !raw.trim()) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.round(n) : null;
  };
  // 「预设分辨率」这类节点（例如 ZML_PresetResolution）或者顺手接个文本框时，参数就是一串文字，
  // 宽高并不单独占参数 —— 这里把字符串里的两个数字解出来，兼容常见写法：
  // 2048x1024 / 2048×1024 / 2048*1024 / 2048:1024 / 2048,1024 / 2048 1024
  const parseSizeText = (text) => {
    const raw = String(text || "");
    const patterns = [
      /(\d{2,5})\s*[x×*]\s*(\d{2,5})/i,
      /(\d{2,5})\s*[:：]\s*(\d{2,5})/,
      /(\d{2,5})\s*[,，/|]\s*(\d{2,5})/,
      /(\d{2,5})\s+(\d{2,5})/,
    ];
    for (const pattern of patterns) {
      const match = raw.match(pattern);
      if (!match) continue;
      const first = Number(match[1]);
      const second = Number(match[2]);
      if (first > 0 && second > 0) return [first, second];
    }
    return null;
  };
  // JS 的 Math.round 遇到 .5 一律进位，Python 的 round 是「四舍六入五成双」。
  // 要和后端真正执行出来的 width / height 逐像素一致，这里按 Python 来。
  const roundHalfToEven = (value) => {
    const low = Math.floor(value);
    return value - low === 0.5 ? (low % 2 === 0 ? low : low + 1) : Math.round(value);
  };
  // 「分辨率选择器」（核心节点 ResolutionSelector）：宽高是后端算出来的两个输出，
  // 节点身上只有宽高比 / 百万像素 / 倍数三个参数，没有一个现成的像素值可读 ——
  // 前端也拿不到纯数据输出（后端只回传 ui 输出）。所以只能照它自己的公式复算。
  const resolutionSelectorSize = (widgets) => {
    const value = (name) => widgets.find((w) => String(w?.name || "") === name)?.value;
    const ratio = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/.exec(String(value("aspect_ratio") ?? ""));
    const mega = Number(value("megapixels"));
    const multiple = Number(value("multiple"));
    if (!ratio || !(mega > 0) || !(multiple > 0)) return null;
    const rw = Number(ratio[1]);
    const rh = Number(ratio[2]);
    if (!(rw > 0) || !(rh > 0)) return null;
    const scale = Math.sqrt(mega * 1024 * 1024 / (rw * rh));
    return [
      roundHalfToEven(rw * scale / multiple) * multiple,
      roundHalfToEven(rh * scale / multiple) * multiple,
    ];
  };
  // 宽高只存在于输出口的节点：类型 -> 算法。以后再来一个尺寸选择器加一行就够。
  const SIZE_ALGOS = new Map([["ResolutionSelector", resolutionSelectorSize]]);
  // 输出口名字：认出来就以它为准，宽接成高、高接成宽也能纠正
  const OUT_WIDTH_NAMES = new Set(["width", "w", "宽", "宽度"]);
  const OUT_HEIGHT_NAMES = new Set(["height", "h", "高", "高度"]);

  // pick：要哪个方向。默认按调用方给的位置（0 宽 / 1 高 / null 长度）；
  // 线接的上游输出口叫 width / height 时以输出口为准。
  const linkedInt = (slot, names, position) => {
    if (!slot || slot.link == null) return null;
    const origin = linkOrigin(slot);
    if (!origin) return null;
    const up = (node.graph || app.graph)?.getNodeById?.(origin.id);
    if (!up || up === node) return null;
    const widgets = (up.widgets || []).filter(Boolean);
    const outName = String(up.outputs?.[origin.slot]?.name || "").trim().toLowerCase();
    const pick = OUT_HEIGHT_NAMES.has(outName) ? 1 : OUT_WIDTH_NAMES.has(outName) ? 0 : position;
    // 0) 「算尺寸」节点：照它自己的公式复算，和点运行拿到的值一致
    const algo = SIZE_ALGOS.get(String(up.type ?? up.comfyClass ?? ""));
    if (algo) {
      const size = algo(widgets);
      if (size) return pick === 1 ? size[1] : pick === 0 ? size[0] : Math.max(size[0], size[1]);
    }
    // 1) 参数名直接对得上（宽 / 宽度 / 高 / 高度 / 长度 …）
    for (const w of widgets) {
      const name = String(w.name || "").trim().toLowerCase();
      if (!names.includes(name)) continue;
      const value = widgetInt(w);
      if (value != null) return value;
    }
    // 2) 「2048x1024」这种分辨率字符串：宽高取对应的一半，长度取长边
    for (const w of widgets) {
      if (typeof w.value !== "string") continue;
      const size = parseSizeText(w.value);
      if (!size) continue;
      const swapped = widgets.some((item) => /互换|交换|swap/i.test(String(item?.name || "")) && !!item.value);
      const pair = swapped ? [size[1], size[0]] : size;
      if (pick === 0) return pair[0];
      if (pick === 1) return pair[1];
      return Math.max(pair[0], pair[1]);
    }
    // 3) 整个节点只有一个数字参数（INT 原语 / Primitive 之类）：就是它。
    //    不按「两个数字的先后」猜 —— 分辨率选择器这种参数比输出多的节点会被猜成
    //    megapixels / multiple，夹到 16 下限上就是 16×16。
    const values = widgets.map(widgetInt).filter((value) => value != null);
    if (values.length === 1) return values[0];
    return null;
  };
  // 返回 true 表示画布确实被改了（控件值、画布尺寸都算）
  const syncLinkedCanvas = () => {
    const width = linkedInt(inputSlot("画布宽"), LINK_WIDTH_NAMES, 0);
    const height = linkedInt(inputSlot("画布高"), LINK_HEIGHT_NAMES, 1);
    const length = linkedInt(inputSlot("画布缩放长度"), LINK_LENGTH_NAMES, null);
    if (width == null && height == null && length == null) return false;
    const mode = String(wMode?.value ?? "自定义尺寸");
    if (mode === "自定义尺寸") {
      const nextW = width == null ? S.width : clampSize(width);
      const nextH = height == null ? S.height : clampSize(height);
      if (nextW === S.width && nextH === S.height) return false;
      applyCanvasSize(nextW, nextH, true);
      return true;
    }
    if (length == null) return false;
    const nextLength = Math.round(clamp(length, 4, MAX_SIZE));
    if (Math.round(Number(wLength?.value)) === nextLength) return false;
    if (wLength) wLength.value = nextLength;
    applyModeSize();
    return true;
  };

  const upstreamImageURL = (slotIndex) => {
    const slot = (node.inputs || []).find((item) => bgSlotIndex(item.name) === slotIndex);
    if (!slot || slot.link == null) return null;
    const originId = linkOriginId(slot);
    // 1) 上游执行结果（ComfyUI 把上一次执行的可视化结果挂在 app.nodeOutputs）
    const output = originId == null ? null : app.nodeOutputs?.[originId];
    const pool = output?.images || output?.gifs || [];
    if (Array.isArray(pool)) {
      for (const info of pool) {
        const url = imageURL(info);
        if (url) return url;
      }
    }
    // 2) 上游节点的缩略图（LoadImage 之类会把图挂到 node.imgs）
    const origin = originId == null ? null : (node.graph || app.graph)?.getNodeById?.(originId);
    const imgs = origin?.imgs || origin?.images || [];
    for (const info of imgs) {
      const url = imageURL(info);
      if (url) return url;
    }
    // 3) 上游是「加载图像 / LoadImage」这类节点：直接读它的图像参数拼地址，
    //    不用等执行一次也能立刻显示
    const widgets = origin?.widgets || [];
    for (const widget of widgets) {
      const name = String(widget?.name || "").toLowerCase();
      if (!["image", "图像", "图片", "filename"].includes(name)) continue;
      const value = typeof widget.value === "string" ? widget.value.trim() : "";
      if (!value) continue;
      const match = value.match(/^(.*?)\s*\[([^\]]+)\]$/);
      const filename = match ? match[1] : value;
      const type = match ? match[2] : "input";
      return imageURL({ filename, subfolder: widget.subfolder || "", type });
    }
    return null;
  };

  // 已解码图片缓存：切走再切回同一个工作流时，同一张背景图不必重新下载 + 解码一次。
  // 只留最近 6 张，避免把大图堆在内存里。
  const imageCache = new Map();
  const cacheImage = (url, image) => {
    try {
      // 临时文件（同一轮换一张图）不进缓存，避免下次同名却显示旧图
      if (!url || /(^|[\\/])(temp|comfy\.bboxes\.background_temp)/i.test(String(url))) return;
      imageCache.set(url, image);
      while (imageCache.size > 6) {
        const oldest = imageCache.keys().next();
        if (oldest.done) break;
        imageCache.delete(oldest.value);
      }
    } catch (error) {
      // 忽略
    }
  };
  const loadImage = (url) => new Promise((resolve) => {
    try {
      const hit = url ? imageCache.get(url) : null;
      if (hit) {
        resolve(hit);
        return;
      }
    } catch (error) {
      // 忽略
    }
    if (!url) {
      resolve(null);
      return;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    // 让浏览器把解码丢到别的线程：载入工作流时一次贴好几张大图，同步解码会直接卡住界面
    try { image.decoding = "async"; } catch (error) {}
    image.onload = () => {
      const done = () => {
        cacheImage(url, image);
        resolve(image);
      };
      if (typeof image.decode === "function") {
        image.decode().then(done, done);
      } else {
        done();
      }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });

  // fresh = true 时总是新建一条（同一个输入口可以被复制出多份），否则按 slot 复用
  // atTop = true：新接进来的图放到最前面（列表最上方 + 画布最上层）；恢复工作流时按存档顺序 push
  const ensureBgEntry = (slotIndex, fresh = false, atTop = true) => {
    let bg = fresh ? null : S.bgs.find((item) => item && item.slot === slotIndex);
    if (!bg) {
      bg = {
        slot: slotIndex,
        image: null,
        natW: 0,
        natH: 0,
        x: 0, y: 0,
        w: S.width, h: S.height,
        hidden: false,
        desc: "",
        dim: 45,
        lockAll: false,
        lock: emptyLocks(["w", "h", "x", "y", "desc", "dim", "num"]),
        isBg: true,
        kind: "bg",
        label: "",
      };
      bg.__no = nextLabelNo(S.bgs);
      bg.label = `B${bg.__no}`;
      if (atTop) S.bgs.unshift(bg);
      else S.bgs.push(bg);
    }
    return bg;
  };

  // ---------------------------------------------------------------- 原图
  // 用 function 声明（会提升），这样初始化早期的 refreshRows 也能安全调用。
  function sourceBg() {
    return S.bgs.find((bg) => bg && bg.kind === SOURCE_KIND) || null;
  }

  function isSourceBg(item) {
    return !!item && item.kind === SOURCE_KIND;
  }

  function ensureSourceBg(atTop = true) {
    let bg = sourceBg();
    if (bg) return bg;
    bg = {
      slot: -1,
      kind: SOURCE_KIND,
      image: null,
      natW: 0,
      natH: 0,
      x: 0, y: 0,
      w: S.width, h: S.height,
      hidden: false,
      desc: "",
      dim: 45,
      lockAll: false,
      lock: emptyLocks(["w", "h", "x", "y", "desc", "dim", "num"]),
      isBg: true,
      label: SOURCE_LABEL,
      __no: 0,
    };
    // 默认和新接进来的背景图一样放在列表最上面（画布最上层）：
    // 之后接的背景图会再叠在它上面；恢复工作流时按存档顺序 push，位置照旧
    if (atTop) S.bgs.unshift(bg);
    else S.bgs.push(bg);
    return bg;
  }

  // 原图那一行的删除：撤掉这一行、把图从画布上拿掉，框和其它参数都不动
  function dropSourceBg() {
    const bg = sourceBg();
    if (!bg) return false;
    S.selected.delete(bg);
    S.rows.delete(bg);
    S.bgs = S.bgs.filter((item) => item !== bg);
    // 尺寸来源正指着这张原图时，退到「自定义尺寸」（画布本身保持不变）
    if (wMode && String(wMode.value ?? "") === MODE_SOURCE) {
      wMode.value = MODE_CUSTOM;
      syncSizeWidgets();
    }
    refreshRows();
    layout();
    commit();
    paint();
    showToast("已移除原图那一行（画布尺寸保持不变）");
    return true;
  }

  // 画布尺寸来源可选项：只列真实存在的来源（原图 / 已接上且拿到尺寸的背景图）
  function sizeModeOptions() {
    const list = [MODE_CUSTOM, MODE_SCALED];
    const source = sourceBg();
    // 恢复工作流时两张图可能先后才解码完成，暂时保留存档里选中的来源。
    const available = (bg, mode) => (Number(bg.natW) > 0 && Number(bg.natH) > 0)
      || (bg.restoringImage && wMode?.value === mode);
    if (source && available(source, MODE_SOURCE)) list.push(MODE_SOURCE);
    const entries = S.bgs
      .filter((bg) => bg && bg.kind !== SOURCE_KIND && Number(bg.slot) >= 0
        && available(bg, `按背景图${Number(bg.slot) + 1}的原始尺寸`))
      .slice()
      .sort((a, b) => Number(a.slot) - Number(b.slot));
    for (const bg of entries) list.push(`按背景图${Number(bg.slot) + 1}的原始尺寸`);
    return list;
  }

  function syncSizeModeOptions() {
    if (!wMode) return;
    const list = sizeModeOptions();
    const key = list.join("|");
    if (key === state.sizeModeKey) return;
    state.sizeModeKey = key;
    try {
      if (wMode.options) {
        wMode.options.values = list;
        wMode.options.max = Math.max(0, list.length - 1);
      }
      const current = String(wMode.value ?? "");
      if (current && !list.includes(current)) {
        wMode.value = list[0] || MODE_CUSTOM;
        // 回落时画布尺寸保持不变，但「画布宽/高」控件必须跟着画布走，
        // 否则界面显示「自定义尺寸 + 旧数字」，和画布对不上。
        syncSizeWidgets();
      }
    } catch (_error) {
      // 框架偶尔不允许改 options，忽略（改下一张图时还会再试一次）
    }
    try {
      node.setDirtyCanvas?.(true, true);
      node.graph?.setDirtyCanvas?.(true, true);
      app?.canvas?.setDirty?.(true, true);
    } catch (_error) {
      // 忽略
    }
  }

  // 当前尺寸来源指向的那张图（原图 / 按背景图N）：拿不到就返回 null
  function modeBgNat(mode) {
    const text = String(mode || "");
    if (text === MODE_SOURCE) {
      const source = sourceBg();
      if (!source || !Number(source.natW) || !Number(source.natH)) return null;
      return { bg: source, natW: Number(source.natW), natH: Number(source.natH), exact: true };
    }
    const hit = MODE_BG_RE.exec(text);
    if (!hit) return null;
    const slot = Number(hit[1]) - 1;
    const bg = S.bgs.find((item) => item && item.kind !== SOURCE_KIND && Number(item.slot) === slot);
    if (!bg || !Number(bg.natW) || !Number(bg.natH)) return null;
    return { bg, natW: Number(bg.natW), natH: Number(bg.natH), exact: false };
  }

  function setSizeMode(mode) {
    if (!wMode) return false;
    syncSizeModeOptions();
    syncAspectOptions();
    const next = String(mode || MODE_CUSTOM);
    if (next === MODE_CUSTOM) alignCustomWidgets();
    wMode.value = next;
    applyModeSize(false);
    refreshInfo();
    refreshRows();
    layout();
    commit();
    return true;
  }

  // 老工作流里存的是「按图片原始尺寸」：迁移成「按背景图1的原始尺寸」（没有就退原图档 / 自定义）
  function normalizeSizeMode() {
    if (!wMode) return;
    const current = String(wMode.value ?? "");
    if (!current) {
      wMode.value = MODE_CUSTOM;
      return;
    }
    if (current === MODE_IMAGE_OLD) {
      const firstBg = S.bgs.find((bg) => bg && bg.kind !== SOURCE_KIND && Number(bg.slot) === 0 && Number(bg.natW) > 0);
      if (firstBg) wMode.value = "按背景图1的原始尺寸";
      else if (sourceBg()) wMode.value = MODE_SOURCE;
      else wMode.value = MODE_CUSTOM;
      return;
    }
    const list = sizeModeOptions();
    if (current !== MODE_SOURCE && !MODE_BG_RE.test(current) && !list.includes(current)) {
      wMode.value = MODE_CUSTOM;
    }
  }

  // 第一次接上图片时的初始矩形：保持原图长宽比，缩到刚好填满画布的一条边，
  // 不超出画布，并让左下角对齐画布原点（x=0、左下角 y=0）
  const placeInitial = (bg) => {
    const natW = Number(bg.natW) || 0;
    const natH = Number(bg.natH) || 0;
    if (natW <= 0 || natH <= 0) {
      bg.x = 0;
      bg.y = 0;
      bg.w = S.width;
      bg.h = S.height;
      return;
    }
    const s = Math.min(S.width / natW, S.height / natH) || 1;
    let w = Math.max(1, Math.round(natW * s));
    let h = Math.max(1, Math.round(natH * s));
    // 取整后可能各多出 1 像素，夹回画布内
    w = Math.min(S.width, w);
    h = Math.min(S.height, h);
    bg.w = w;
    bg.h = h;
    bg.x = 0;
    bg.y = S.height - h; // 内部坐标以画布顶部为 0，对齐左下角
  };

  // 填满画布（cover）：保持原图长宽比，以画布中心对齐，缩放到刚好盖住画布，
  // 哪一边超出画布就把超出部分裁掉（画布外不显示）。
  const fillBgIntoCanvas = (bg) => {
    const natW = Number(bg?.natW) || 0;
    const natH = Number(bg?.natH) || 0;
    if (!natW || !natH) return false;
    const scale = Math.max(S.width / natW, S.height / natH);
    if (!bg.lock?.w) bg.w = Math.max(1, Math.round(natW * scale));
    if (!bg.lock?.h) bg.h = Math.max(1, Math.round(natH * scale));
    if (!bg.lock?.x) bg.x = Math.round((S.width - bg.w) / 2);
    if (!bg.lock?.y) bg.y = Math.round((S.height - bg.h) / 2);
    bg.lockedCanvas = false;
    bg.hidden = false;
    clampBg(bg);
    return true;
  };

  // 换图之后：按图片原始尺寸 / 按缩放规则 时，画布要立刻跟着这张新图变；
  // 自定义尺寸时画布不动（那两个数字本来就是用户自己填的值）。
  // 接图 / 换图只负责把这张图等比放进「当前画布」：画布尺寸只由「画布尺寸来源」决定，
  // 只有当前来源正好选中这张图时画布才跟着它走（别的图接入不改画布）。
  const followImageCanvas = (bg, first) => {
    if (!bg || !bg.natW || !bg.natH) return;
    const mode = String(wMode?.value ?? MODE_CUSTOM);
    const picked = modeBgNat(mode);
    if (picked && picked.bg === bg) {
      // 尺寸来源正指着这张图：画布先按它重算，再把图放进新画布（顺序反了图就会停在旧尺寸）
      applyModeSize(false);
    } else if (mode === MODE_SCALED && aspectBgOf(wAspect?.value) === bg) {
      // 画布比例正指着这张图（自动项＝第一张接上的图 / 按背景图N / 按原图）：
      // 这张图一到，画布就按它的比例重算一次，否则会一直停在接入前的比例上
      applyModeSize(false);
    }
    placeInitial(bg);
    refreshInfo();
  };

  // 工作流恢复、上游预览和执行结果可能同时解码同一行；只采用最新请求。
  const bgLoads = new WeakMap();
  const loadForRow = async (bg, url) => {
    const ticket = {};
    bgLoads.set(bg, ticket);
    const image = await loadImage(url);
    if (state.disposed || bgLoads.get(bg) !== ticket || !S.bgs.includes(bg)) return null;
    return image;
  };
  const attachBackground = async (slotIndex, force = false) => {
    const url = upstreamImageURL(slotIndex);
    if (!url) return;
    const bg = ensureBgEntry(slotIndex);
    if (!force && bg.url === url && bg.image) return;
    const image = await loadForRow(bg, url);
    if (!image || upstreamImageURL(slotIndex) !== url) return;
    const first = !bg.image;
    bg.image = image;
    bg.url = url;
    bg.natW = image.naturalWidth || image.width || 0;
    bg.natH = image.naturalHeight || image.height || 0;
    if (first) placeInitial(bg);
    followImageCanvas(bg, first);
    refreshRows();
    layout();
    commit();
  };

  const syncBackgrounds = async () => {
    if (state.disposed) return;
    // 载入工作流时连线会一条一条恢复，原来每恢复一条就整轮重算一遍（ensureBgInputs + 逐张加载图 + 重建列表 + layout + commit），
    // 节点越多、连的输入越多就越卡，还会互相打断。这里加一把锁 + 末尾补跑一次，保证同一时刻只有一轮在跑。
    if (state.bgSyncBusy) {
      state.bgSyncAgain = true;
      return;
    }
    state.bgSyncBusy = true;
    state.bgSyncAgain = false;
    try {
      ensureBgInputs();
      const slots = new Set();
      for (const slot of node.inputs || []) {
        const index = bgSlotIndex(slot.name);
        if (index >= 0 && slot.link != null) slots.add(index);
      }
      for (const index of slots) {
        if (state.disposed) return;
        await attachBackground(index);
      }
      if (state.disposed) return;
      refreshRows();
      layout();
      commit();
    } finally {
      state.bgSyncBusy = false;
    }
    if (state.bgSyncAgain) {
      state.bgSyncAgain = false;
      return syncBackgrounds();
    }
  };

  // 连线变化很密（载入工作流时一次几十个），统一压成一次：80ms 内多次变化只跑最后一轮
  let syncBgTimer = 0;
  const scheduleSyncBackgrounds = (delay = 80) => {
    if (state.disposed) return;
    clearTimeout(syncBgTimer);
    syncBgTimer = setTimeout(() => {
      syncBgTimer = 0;
      syncBackgrounds().catch(() => {});
    }, delay);
  };

  // 上游换图 / 刚连上线时，不执行也能立刻把背景图挂上去：
  // 轻量轮询（只比字符串，300ms 一次），比依赖各种回调更可靠
  let bgWatchTimer = 0;
  let bgWatchKey = "";
  let resumeTickOnMount = false;
  const backgroundKey = () => {
    const parts = [];
    for (const slot of node.inputs || []) {
      const index = bgSlotIndex(slot.name);
      if (index < 0) continue;
      const url = slot.link == null ? "" : String(upstreamImageURL(index) || "");
      parts.push(index + ":" + url);
    }
    return parts.join("|");
  };
  const startBackgroundWatch = () => {
    if (bgWatchTimer) return;
    bgWatchKey = backgroundKey();
    bgWatchTimer = setInterval(() => {
      if (!state.ready || state.disposed) return;
      // 复用已有轮询：暂时离开页面时不空转，重新挂载后只启动一条同步循环。
      if (resumeTickOnMount && canvas.isConnected) {
        resumeTickOnMount = false;
        state.fitOnMount = true;
        requestAnimationFrame(tick);
      }
      const key = backgroundKey();
      if (key === bgWatchKey) return;
      bgWatchKey = key;
      syncBackgrounds().catch(() => {});
    }, 300);
  };
  const stopBackgroundWatch = () => {
    if (!bgWatchTimer) return;
    clearInterval(bgWatchTimer);
    bgWatchTimer = 0;
  };

  // 把某张背景图直接变成画布：画布尺寸＝图片原始尺寸，图片铺满并整体锁定
  const useAsCanvas = (bg) => {
    const natW = Number(bg?.natW) || 0;
    const natH = Number(bg?.natH) || 0;
    if (!natW || !natH) return;
    const mult = isSourceBg(bg) ? 0 : multiple();
    S.width = clampSize(mult ? (roundNear(natW, mult) || natW) : Math.round(natW));
    S.height = clampSize(mult ? (roundNear(natH, mult) || natH) : Math.round(natH));
    syncSizeWidgets();
    bg.x = 0;
    bg.y = 0;
    bg.w = S.width;
    bg.h = S.height;
    bg.lockedCanvas = true;
    bg.hidden = false;
    S.selected.delete(bg);
    // 把「画布尺寸来源」也切到这张图上：否则下拉显示的还是别的档，
    // 之后任何“按来源重算”的动作（换图 / 改来源 / 重新导入）都会把画布改回去。
    syncSizeModeOptions();
    if (isSourceBg(bg)) {
      // 原图当画布：切到「按导入原图的原始尺寸」，之后换原图也和它保持一致
      if (wMode) wMode.value = MODE_SOURCE;
    } else {
      const want = `按背景图${Number(bg.slot) + 1}的原始尺寸`;
      if (wMode) wMode.value = sizeModeOptions().includes(want) ? want : MODE_CUSTOM;
      // 落到「自定义尺寸」时把算好的画布数字写进控件，界面和画布保持一致
      syncSizeWidgets();
    }
    refreshInfo();
    refreshRows();
    layout();
    commit();
  };

  // 某个背景图输入口被断开：把这一张从列表里撤掉
  const dropBackground = (slotIndex) => {
    // 粘贴出来的副本会沿用同一个 slot（后端拿同一张图画两遍），
    // 所以断线时要把这个 slot 的行全撤掉：留一条只会显示旧图，后端却拿不到图。
    const victims = S.bgs.filter((item) => item && item.slot === slotIndex);
    if (!victims.length) return;
    for (const bg of victims) {
      S.selected.delete(bg);
      S.rows.delete(bg);
    }
    S.bgs = S.bgs.filter((item) => !victims.includes(item));
    // 来源指着这张图时，选项会少一档；顺便把「画布宽/高」控件跟画布对齐
    syncSizeModeOptions();
    refreshRows();
    layout();
    commit();
    paint();
  };

  // ---------------------------------------------------------------- restore
  // 打开工作流时几张背景图会同时加载完；原来每张图各自重排 + 重绘一次，图多就是一轮接一轮的强制重排。
  // 这里把同一批压成一次（60ms 内多次请求只跑最后一遍）。
  let restoredImgTimer = 0;
  const scheduleRestoredImageRefresh = () => {
    clearTimeout(restoredImgTimer);
    restoredImgTimer = setTimeout(() => {
      restoredImgTimer = 0;
      try {
        refreshRows();
        layout();
        paint();
      } catch (_error) {
        // 忽略
      }
    }, 60);
  };
  // 把一份 {boxes, bgs} 数据灌进画布（打开工作流 / 载入预设都走这里）
  const restoreCanvas = (data) => {
    S.summaryPalette = readSummaryPalette(data);
    S.boxes = [];
    S.bgs = [];
    S.selected.clear();
    // 前置 / 后置跟着画布数据走（老工作流没有这两个字段 → 清空，不会留上一份的残渣）
    setSideProse(
      typeof data?.prefix === "string" ? data.prefix : "",
      typeof data?.suffix === "string" ? data.suffix : "",
    );
    if (data && Array.isArray(data.boxes)) {
      for (const item of data.boxes) {
        if (!item || typeof item !== "object") continue;
        const box = newBox(TYPES.includes(item.type) ? item.type : TYPE_OBJ,
          Number(item.x) || 0, Number(item.y) || 0);
        box.w = Math.max(MIN_BOX, Number(item.w) || MIN_BOX);
        box.h = Math.max(MIN_BOX, Number(item.h) || MIN_BOX);
        box.text = textValue(item.text);
        box.desc = String(item.desc || "");
        Object.assign(box, readBoxColors(item, true));
        box.hidden = !!item.hidden;
        for (const field of FIELDS) box.lock[field] = !!item.lock?.[field];
        if (item.lock?.palette == null && BOX_FIELDS.every((key) => key === "palette" || box.lock[key])) box.lock.palette = true;
        box.__no = Number(item.no) || 0;
        S.boxes.push(box);
      }
    }
    if (data && Array.isArray(data.bgs)) {
      const usedSlots = new Set();
      for (const item of data.bgs) {
        if (!item || typeof item !== "object") continue;
        const slot = Number.isFinite(Number(item.slot)) ? Number(item.slot) : S.bgs.length;
        // 原图那一行是独立身份：不占背景图编号，也不占「背景图N」输入口
        const isSource = item.kind === SOURCE_KIND;
        const bg = isSource ? ensureSourceBg(false) : ensureBgEntry(slot, usedSlots.has(slot), false);
        if (!isSource) usedSlots.add(slot);
        bg.x = Number(item.x) || 0;
        bg.y = Number(item.y) || 0;
        bg.w = Math.max(MIN_BOX, Number(item.w) || S.width);
        bg.h = Math.max(MIN_BOX, Number(item.h) || S.height);
        bg.hidden = !!item.hidden;
        bg.desc = String(item.desc || "");
        bg.lockedCanvas = !!item.lockedCanvas;
        if (!isSource) bg.__no = Number(item.no) || 0;
        bg.dim = clamp(Number(item.dim) || 45, 1, 100);
        bg.lockAll = !!item.lockAll;
        for (const field of ["w", "h", "x", "y", "desc", "dim"]) bg.lock[field] = !!item.lock?.[field];
        // 打开工作流时先用上次记住的地址把图显示出来，不必等执行
        const url = typeof item.url === "string" ? item.url : "";
        if (url && !bg.image) {
          bg.url = url;
          bg.restoringImage = true;
          loadForRow(bg, url).then((image) => {
            bg.restoringImage = false;
            if (state.disposed || !S.bgs.includes(bg)) return;
            scheduleRestoredImageRefresh();
            if (!image) return;
            bg.image = image;
            bg.natW = bg.natW || image.naturalWidth || image.width || 0;
            bg.natH = bg.natH || image.naturalHeight || image.height || 0;
          });
        }
      }
    }
    // 画布数据里的宽高才是画布真正的尺寸（后端出图也按它算）：非「自定义尺寸」档时，
    // 画布宽/高 控件只是用户自己填的参数，不能拿来当画布尺寸，否则重开工作流画布会跳。
    const storedW = Number(data && data.width);
    const storedH = Number(data && data.height);
    S.width = clampSize(storedW > 0 ? storedW : numeric(wWidth, S.width));
    S.height = clampSize(storedH > 0 ? storedH : numeric(wHeight, S.height));
    // 老工作流没有编号：按列表顺序补 01、02…（新画的接着往后排）
    fillMissingNos(S.boxes);
    fillMissingNos(S.bgs);
    normalizeSizeMode();
    syncSizeModeOptions();
    syncAspectOptions();
    refreshRows();
    layout();
  };

  const configure = (info) => {
    if (!info) return;
    // 这次布局会检查节点是否矮到装不下当前显示行数，装不下就一次性撑高
    state.pendingGrow = true;
    const raw = Array.isArray(info.widgets_values) ? info.widgets_values : [];
    const index = (node.widgets || []).indexOf(wData);
    const value = index >= 0 ? raw[index] : undefined;
    let data = null;
    if (typeof value === "string" && value.trim()) {
      try {
        data = JSON.parse(value);
      } catch (_error) {
        data = null;
      }
    }
    const linkedLayout = info.inputs?.find(slot => slot?.name === LAYOUT_INPUT_NAME && slot.link != null)
      ?? layoutSlot();
    const linked = linkedLayout?.link != null;
    lastLayoutText = null;
    lastLayoutOk = lastLayoutHadText = false;
    state.layoutInputStamp = linked ? (data?.layoutInputStamp || "pending") : undefined;
    // 老档没有来源标记：恢复连线时先采集原文本作为基准，不用它冲掉已存的手动排版。
    state.restoreLayoutLink = linked ? linkedLayout.link : null;
    state.adoptLayoutInput = linked && !data?.layoutInputStamp && !!(data?.boxes?.length || readCaption().trim() || data?.summaryPalette?.length);
    setLayoutOption("exportLayoutSize", data?.exportLayoutSize);
    setLayoutOption("keepLayoutSize", data?.keepLayoutSize ?? linked);
    syncBoxPromptMode(data?.boxPromptMode);
    restoreCanvas(data);
    if (wData) wData.value = serialize();
    // 已有的接口原图随工作流恢复时，继续使用存档中的尺寸来源和比例。
    state.socketImageApplied = !!sourceBg()?.url && (inputSlot("导入原图")?.link != null
      || !!info.inputs?.some(slot => slot?.name === "导入原图" && slot.link != null));
    // 坐标体系跟着工作流走：存过 draft 就按草稿 JSON 显示（老工作流没有这个值 → 维持左下原点）
    try {
      state.coordMode = String(node.properties?.yxCoordMode || "canvas") === "draft" ? "draft" : "canvas";
      syncCoordButtons();
    } catch (_error) {
      // 忽略
    }
    // 恢复两个分区的「显示行数」与描述框高度（都存在 node.properties 里，跨会话生效）
    try {
      state.bgShowRows = readRows(node.properties?.yxBgRows);
      state.boxShowRows = readRows(node.properties?.yxBoxRows);
      if (state.bgRowsInput) state.bgRowsInput.value = String(state.bgShowRows);
      if (state.boxRowsInput) state.boxRowsInput.value = String(state.boxShowRows);
      // 画布区高度：存过就回填；老工作流没存过按默认 600；存了 0 才是「自动」
      state.stageH = clamp(Math.round(Number(node.properties?.yxStageH ?? 600) || 0), 0, 2600);
      if (state.stageHInput) {
        state.stageHInput.value = state.stageH ? String(state.stageH) : "";
      }
    } catch (_error) {
      // 忽略
    }
    try {
      state.proseH = clamp(Math.round(Number(node.properties?.yxProseH) || 64), 48, 1200);
      applyProseBoxHeight();
      displayCaption(readCaption());
    } catch (_error) {
      // 忽略
    }
    // 刚载入工作流时清空撤销记录，让“撤销”从这之后的第一步算起
    state.restoring = true;
    try {
      resetUndo();
    } finally {
      state.restoring = false;
    }
  };

  const applyOutputs = (message) => {
    const images = message?.background_images;
    if (Array.isArray(images)) {
      images.forEach((group, slotIndex) => {
        const info = Array.isArray(group) ? group[0] : group;
        const url = imageURL(info);
        if (!url) return;
        // 后端回传的是运行产物（临时拷件），文件名每次执行都会变：
        // 只拿去给画布当底图，绝不能写回存档里的 url —— 写回去等于每轮都在改
        // 「画布数据」，下游节点的缓存签名全会被撞掉（反推提示词节点就会每轮重跑）。
        attachBackgroundByURL(slotIndex, url, /background_temp_|type=temp/i.test(url));
      });
    }
  };

  const attachBackgroundByURL = async (slotIndex, url, transient = false) => {
    const bg = ensureBgEntry(slotIndex);
    const image = await loadForRow(bg, url);
    if (!image) return;
    const first = !bg.image;
    bg.image = image;
    // 运行产物（临时拷件）只用来更新画面，地址留在存档里不动：
    // 写回去会让「画布数据」每轮都变，下游节点的缓存签名跟着全变
    if (!transient) bg.url = url;
    bg.natW = image.naturalWidth || image.width || 0;
    bg.natH = image.naturalHeight || image.height || 0;
    if (first) {
      // 只有「这张图第一次接到这个槽位」才摆位置 / 重算画布；
      // 运行结束时后端会回传一份临时拷件，那只用来刷新画面，
      // 一旦重新摆位置，用户在画布上挪过、缩过的背景图就会被复位。
      placeInitial(bg);
      followImageCanvas(bg, first);
    }
    refreshRows();
    layout();
    commit();
  };

  const originalExecuted = node.onExecuted;

  node.onExecuted = function (message) {
    if (state.disposed) return originalExecuted?.call?.(this, message);
    try {
      applyOutputs(message);
      const sync = message?.layout_sync?.[0];
      if (sync && typeof sync.text === "string" && sync.previous === state.layoutInputStamp && layoutSlot()?.link != null) {
        // 没有文本控件的执行型上游也会从后端回传。不要把较早排队的结果盖到新输入上。
        state.adoptLayoutInput = false;
        state.pendingLayoutSync = sync;
        syncLayoutSocket();
      }
      if (message?.dims && !sync) {
        const [w, h] = message.dims;
        // 只有「自定义尺寸」这档才让后端的尺寸结果改画布。
        // 其它档（按图片原始尺寸 / 按缩放规则）画布由图片和规则算，
        // 而后端在没有接背景图时会退回用「画布宽 / 画布高」两个参数算 ——
        // 一旦照它改，刚「导入原图」进来的画布就会被那两个旧数字顶掉（点一下运行就变）。
        const custom = String(wMode?.value ?? "自定义尺寸") === "自定义尺寸";
        if (custom && Number.isFinite(w) && Number.isFinite(h) && (w !== S.width || h !== S.height)) {
          applyCanvasSize(w, h, false);
        }
      }
    } catch (error) {
      console.error("[MOSS YXBOX] 处理执行结果失败", error);
    }
    originalExecuted?.call?.(this, message);
  };

  const originalConfigure = node.onConfigure;
  node.onConfigure = function (info) {
    const __yxT0 = (globalThis.performance?.now?.() || Date.now());
    const result = originalConfigure?.call?.(this, info);
    try {
      // 载入工作流：先把「上一次行数」清空，后面 refreshRows 就不会拿旧行数对比，
      // 也就不会把工作流里存过的节点尺寸覆盖掉；恢复完成后重新记下行数。
      state.lastRowCount = null;
      configure(info);
      // 工作流里存下来的尺寸可能比列表需要的还窄（编号列加宽过，老档更容易窄）：
      // 载入完再撑一次宽度，保证「编号 / 重命名 / 各把锁 / 画布 / 删除」这些按钮全露出来。
      fitNodeInitial();
      // 高度：切到别的工作流再切回来时，存档里的高度可能已经和当前列表行数对不上，
      // 载入后强制贴合一次（行数没变也贴合），这样切回来就是「刚好装下」的状态。
      state.scheduleLoadFit?.();
    } catch (error) {
      console.error("[MOSS YXBOX] 恢复画布数据失败", error);
    }
    try {
      const ms = (globalThis.performance?.now?.() || Date.now()) - __yxT0;
      state.perfConfigureMs = Math.round(ms);
      if (state.yxPerf) state.yxPerf.configureMs = Math.round(ms);
    } catch (_error) {
      // 忽略
    }
    return result;
  };

  const connectionTimers = new Set();
  const afterConnection = (fn, delay) => {
    const timer = setTimeout(() => {
      connectionTimers.delete(timer);
      if (!state.disposed) fn();
    }, delay);
    connectionTimers.add(timer);
  };
  const invalidateImageImport = () => {
    state.imageImportSeq = (state.imageImportSeq || 0) + 1;
    state.imageImportBusy = false;
    state.imageImportSource = "";
    state.imageImportOk = false;
  };
  const originalRemoved = node.onRemoved;
  node.onRemoved = function () {
    state.cancelPalette?.();
    if (state.editorOpen) closePromptEditor(false);
    editorState.dom?.overlay.remove();
    setState.dom?.overlay.remove();
    previewStore.viewer?.remove();
    state.disposed = true;
    invalidateImageImport();
    for (const timer of connectionTimers) clearTimeout(timer);
    connectionTimers.clear();
    imageCache.clear();
    clearTimeout(sideCommitTimer);
    clearTimeout(syncBgTimer);
    clearTimeout(restoredImgTimer);
    clearTimeout(zoomPaintTimer);
    clearTimeout(loadFitTimer);
    clearTimeout(listRelayoutTimer);
    clearTimeout(toastTimer);
    if (paintRaf) cancelAnimationFrame(paintRaf);
    clearTimeout(tagActsHideTimer);
    tagActsFloat?.remove();
    socketEvents?.removeEventListener?.("executed", onUpstreamExecuted);
    socketEvents?.removeEventListener?.("executing", onExecutionState);
    socketEvents?.removeEventListener?.("execution_interrupted", onExecutionEnd);
    socketEvents?.removeEventListener?.("execution_error", onExecutionEnd);
    if (globalThis.__yxSpans) {
      globalThis.__yxSpans = globalThis.__yxSpans.filter((span) => span !== state.perfSpan);
      if (!globalThis.__yxSpans.length) {
        clearInterval(globalThis.__yxPerfTimer);
        globalThis.__yxPerfTimer = 0;
        if (globalThis.__yxPerfFrame) cancelAnimationFrame(globalThis.__yxPerfFrame);
        globalThis.__yxPerfFrame = 0;
        globalThis.__yxGeoProbe?.release?.();
      }
    }
    window.removeEventListener("keydown", onNodeKeyDown, true);
    stopBackgroundWatch();
    // 撤掉挂在 window 上的「松手结算」监听，避免节点删掉后还留着
    try {
      document.removeEventListener("pointerdown", onMenuOutsideDown, true);
      document.removeEventListener("pointerdown", onEditorOutsideDown, true);
      for (const type of ["pointerup", "pointercancel"]) {
        window.removeEventListener(type, syncProseBoxHeight, true);
        window.removeEventListener(type, syncSideHeights, true);
      }
      window.removeEventListener?.("wheel", state.wheelZoomHandler, true);
      if (state.wheelListHandler) document.removeEventListener("wheel", state.wheelListHandler, true);
      state.stageObserver?.disconnect?.();
    } catch (_error) {
      // 忽略
    }
    return originalRemoved?.apply?.(this, arguments);
  };

  const originalConnections = node.onConnectionsChange;
  node.onConnectionsChange = function (type, index, connected, link_info, ioSlot) {
    const result = originalConnections?.call?.(this, type, index, connected, link_info, ioSlot);
    if (state.disposed) return result;
    const slotIndex = ioSlot ? bgSlotIndex(ioSlot.name) : -1;
    const isLayoutSlot = String(ioSlot?.name || "") === LAYOUT_INPUT_NAME;
    try {
      if (slotIndex >= 0 && connected === false) dropBackground(slotIndex);
      // 只有背景图线的增删才需要重新挂背景图；其它参数（画布宽高、布局提示词、导入原图…）的连线变化
      // 一律跳过。载入工作流时连线是一条条恢复的，原来每恢复一条就整轮重算，切换工作流会卡很久。
      if (slotIndex >= 0) {
        scheduleSyncBackgrounds(connected ? 120 : 0);
      }
      if (String(ioSlot?.name || "") === "导入原图") {
        // 接上/断开这张图：立刻按当前那张图导一次，不用等下一帧轮询
        invalidateImageImport();
        if (connected === false) state.socketImageApplied = false;
        afterConnection(() => {
          try {
            state.bgHintShown = false;
            if (connected === false) {
              state.pngCandidates = [];
              state.pngImageUrl = "";
              syncLayoutSwitch();
              return;
            }
            syncImageImport();
          } catch (error) {
            console.error("[MOSS YXBOX] 导入原图接口同步失败", error);
          }
        }, 0);
      }
      if (isLayoutSlot) {
        const link = ioSlot.link ?? link_info?.id;
        if (!connected || (state.restoreLayoutLink != null && link != null && link !== state.restoreLayoutLink)) {
          state.restoreLayoutLink = null;
          state.adoptLayoutInput = false;
        }
        if (state.restoreLayoutLink == null) {
          lastLayoutText = null;
          lastLayoutOk = lastLayoutHadText = false;
          state.pendingLayoutSync = null;
          state.upstreamLayoutCache = null;
          state.layoutInputStamp = connected ? "pending" : undefined;
          if (wData) wData.value = serialize();
        }
        // 等连接结算后读取，避免同一帧断开又重接重复覆盖画布。
        afterConnection(() => {
          try {
            normalizeLayoutInputs();
            syncLayoutSocket();
          } catch (error) {
            console.error("[MOSS YXBOX] 重新导入布局提示词失败", error);
          }
        }, 0);
      }
      // 有些上游节点要过一会儿才把图挂出来，补两次重试
      if (connected && slotIndex >= 0) {
        afterConnection(() => scheduleSyncBackgrounds(200), 400);
        afterConnection(() => scheduleSyncBackgrounds(200), 1500);
      }
    } catch (error) {
      console.error("[MOSS YXBOX] 同步背景图失败", error);
    }
    return result;
  };

  const onWidget = (w, handler) => {
    if (!w) return;
    const original = w.callback;
    w.callback = function (...args) {
      const result = original?.apply(this, args);
      try {
        handler();
        refreshSizeInfo();
      } catch (error) {
        console.error("[MOSS YXBOX] 参数回调出错", error);
      }
      return result;
    };
  };

  // 画布宽高 / 缩放长度：点出来的值按「画布宽高取整倍数」归一（手输吸附、箭头按倍数走一格），
  // 再交给尺寸逻辑；改倍数时同步这几个控件的箭头步长并重新归一。
  [wWidth, wHeight, wLength].forEach(rememberCanvasValue);
  onWidget(wWidth, () => {
    syncCanvasStep();
    normalizeCanvasWidget(wWidth);
    applyModeSize();
  });
  onWidget(wHeight, () => {
    syncCanvasStep();
    normalizeCanvasWidget(wHeight);
    applyModeSize();
  });
  onWidget(wMode, () => {
    // 切进「自定义尺寸」时先把画布宽高对齐当前画布：画布不会因为旧数字被顶回去。
    // 自定义尺寸下这两个数字本来就等于画布，所以重复选中时这一步是空操作。
    if (String(wMode?.value ?? MODE_CUSTOM) === MODE_CUSTOM) alignCustomWidgets();
    applyModeSize();
  });
  onWidget(wAspect, () => applyModeSize());
  onWidget(wPropW, () => applyModeSize());
  onWidget(wPropH, () => applyModeSize());
  onWidget(wBasis, () => applyModeSize());
  onWidget(wLength, () => {
    syncCanvasStep(true);
    normalizeCanvasWidget(wLength, 4);
    applyModeSize();
  });
  onWidget(wMult, () => {
    // 改倍数必须强制重写一遍步长：2.0 会重建数字框的 DOM，光靠「步长没变就跳过」会漏掉新元素
    syncCanvasStep(true);
    normalizeCanvasWidget(wWidth);
    normalizeCanvasWidget(wHeight);
    normalizeCanvasWidget(wLength, 4);
    applyModeSize();
  });
  onWidget(wFit, () => paint());

  // 节点缩放 / 尺寸变化时先重算舞台高度，再按新的显示尺寸重画
  let lastWidth = -1;
  let lastAvail = -1;
  let lastTickKey = "";
  // 缩放时不再逐帧重画：几何探测降到 ~10 次/秒，画面等滚轮停下再整张重画一次。
  // 只是把「每帧重建 canvas 位图」推迟到最后一次变化之后，最终绘制结果与原来完全一致。
  let lastProbeAt = 0;
  let zoomPaintTimer = 0;
  const scheduleZoomPaint = () => {
    if (zoomPaintTimer) clearTimeout(zoomPaintTimer);
    zoomPaintTimer = setTimeout(() => {
      zoomPaintTimer = 0;
      if (!canvas.isConnected) return;
      try {
        paint();
      } catch (error) {
        console.error("[MOSS YXBOX] 延迟重绘失败", error);
      }
    }, 150);
  };
  let lastNodeH = -1;
  let lastAppliedProse = -1;
  // 节点高度变化 → 列表显示上限变化 → 防抖重排（拖节点时不想每帧都重排）
  let lastListCap = -1;
  // 外部接入的画布尺寸：限流同步用（每 120ms 最多读一次上游）
  let lastLinkedSyncAt = 0;
  let listRelayoutTimer = 0;
  let listRelayoutWindow = 0;
  let listRelayoutCount = 0;
  const scheduleListRelayout = () => {
    // 简单的限流：同一秒内最多重排 6 次，防止和前端的高度计算互相推着走
    const now = Date.now();
    if (now - listRelayoutWindow > 1200) {
      listRelayoutWindow = now;
      listRelayoutCount = 0;
    }
    if (listRelayoutCount >= 6) return false;
    listRelayoutCount += 1;
    if (listRelayoutTimer) clearTimeout(listRelayoutTimer);
    listRelayoutTimer = setTimeout(() => {
      listRelayoutTimer = 0;
      layout();
    }, 120);
    return true;
  };
  const tick = () => {
    if (state.disposed) return;
    if (!canvas.isConnected) {
      resumeTickOnMount = true;
      return;
    }
    // 下面这几项都是「每帧去问一次外部有没有变化」的轮询，本身不产生画面变化，
    // 合并成 120ms 一次：肉眼无差别，但省掉了每帧的多次 DOM 查询与字符串比较。
    if (Date.now() - lastLinkedSyncAt > 120) {
      lastLinkedSyncAt = Date.now();
      captionWidget(); // 重新绑定被宿主替换的控件，不在每一帧扫描控件列表。
      // 「布局提示词输入」接上文本后实时导入（文本没变就什么都不做）
      // 编辑库开着时跳过：否则上游一变就把正在预览的框顶掉
      if (state.editorOpen) {
        try {
          editorPollSync();
        } catch (error) {
          /* 忽略 */
        }
      }
      if (!state.editorOpen && !state.cancelPalette) {
        try {
          syncLayoutSocket();
        } catch (error) {
          console.error("[MOSS YXBOX] 布局提示词输入同步失败", error);
        }
      }
      // 旧渲染把隐藏控件画成的小圆点：工作流加载完再补几次清理
      try {
        stripHiddenInputs();
      } catch (error) {
        console.error("[MOSS YXBOX] 清理隐藏参数的接入点失败", error);
      }
      // 画布宽 / 画布高 / 画布缩放长度接了上游：上游一改，画布立刻跟着变
      try {
        syncLinkedCanvas();
      } catch (error) {
        console.error("[MOSS YXBOX] 同步上游画布尺寸失败", error);
      }
      // 「导入原图」输入口接上 / 换了一张图：自动把图里存的布局提示词导入，并把图铺成背景图1
      try {
        syncImageImport();
      } catch (error) {
        console.error("[MOSS YXBOX] 同步导入原图失败", error);
      }
      // 节点高度被你拖动了 / 文字高度变了 → 同步（描述框吃掉多出来的空间、删文本时节点缩回）
      try {
        syncNodeHeight();
      } catch (error) {
        console.error("[MOSS YXBOX] 同步节点高度失败", error);
      }
    }
    // 正在拖拽排序时跳过测量：避免和拖拽抢着触发布局计算
    if (state.reorderActive) {
      requestAnimationFrame(tick);
      return;
    }
    const nowTick = Date.now();
    const probeDue = nowTick - lastProbeAt >= 100;
    let width = lastWidth;
    let key = lastTickKey;
    if (probeDue) {
      lastProbeAt = nowTick;
      width = Math.round(stage.clientWidth || 0);
      if (state.fitOnMount && width && !state.lodOn && state.layoutReady) {
        layout();
        scheduleLoadFit(true);
      }
      // 缩放倍率直接读画布状态（纯数字），不再用 canvas.getBoundingClientRect()：
      // 那个读法每秒 10 次强制同步重排，拖拽/缩放时会一直打断渲染，是掉帧来源之一。
      const zoom = Number(node?.graph?.canvas?.ds?.scale) || 1;
      // 顺手把画布几何缓存刷新掉，paint() 就不用自己去测（那里一测就是强制同步重排）
      stageMetrics.cw = Math.max(1, stage.clientWidth || width || 1);
      stageMetrics.ch = Math.max(1, stage.clientHeight || 1);
      stageMetrics.k = zoom;
      stageMetrics.at = nowTick;
      metricsDirty = false;
      const nodeW = Number(node?.size?.[0]) || width;
      const nodeH = Number(node?.size?.[1]) || 0;
      key = `${Math.round(nodeW * zoom)}x${Math.round(nodeH * zoom)}@${window.devicePixelRatio || 1}`;
    }
    // 导入已直接同步；这里只处理外部对原生控件的更改。
    if (proseWidget) {
      const text = String(proseWidget.value ?? "");
      if (text !== lastProseText) {
        displayCaption(text);
        if (syncProseAuto()) {
          layout();
          requestAnimationFrame(tick);
          return;
        }
      }
    }
    // 节点被拉高 / 压回：列表的显示上限跟着变（只读取节点高度，不反推节点高度）
    // 以前这里每帧都算一次 listCap，而它内部要读表头的 offsetHeight —— 等于每帧强制重排一次。
    // 放到 100ms 的探测节拍里：肉眼无差别，去掉了每帧的那次同步重排。
    if (probeDue) {
      try {
        const cap = listCap();
        if (lastListCap < 0) {
          lastListCap = cap;
        } else if (cap !== lastListCap && scheduleListRelayout()) {
          lastListCap = cap;
        }
      } catch (error) {
        console.error("[MOSS YXBOX] 列表高度重排失败", error);
      }
    }
    // 只用「宽度」变化触发重排；不再看容器高度，否则改高度会反过来又触发重排，
    // 每帧在两个高度之间来回跳（表现就是整个节点上下抽搐）
    if (probeDue) {
      if (width !== lastWidth) {
        lastWidth = width;
        lastTickKey = key;
        if (width > 0) layout();
      } else if (key !== lastTickKey) {
        lastTickKey = key;
        scheduleZoomPaint();
      }
    }
    // 交互降级：缩放倍率 / 画布平移 / 节点位置一变，就说明用户正在拖拽或缩放，
    // 这时列表（几百个输入框）不参与光栅化，松手 180ms 后自动恢复显示。
    try {
      const ds = node?.graph?.canvas?.ds;
      const lodSig = `${ds?.scale}|${ds?.offset?.[0]}|${ds?.offset?.[1]}|${node?.pos?.[0]}|${node?.pos?.[1]}`;
      if (!state.lodInit) {
        // 刚建好 / 刚载入时先对齐一次状态，不触发降级，避免打开工作流时列表闪一下
        state.lodInit = true;
        state.lodSig = lodSig;
      } else if (lodSig !== state.lodSig) {
        state.lodSig = lodSig;
        state.lodAt = Date.now();
        if (!state.lodOn) {
          state.lodOn = true;
          root.classList.add("yx-lod");
        }
      } else if (state.lodOn && Date.now() - (state.lodAt || 0) > 180) {
        resumeFromLod();
      }
    } catch (error) {
      // 忽略
    }
    requestAnimationFrame(tick);
  };

  // ---------------------------------------------------------------- 从 PNG 原图里提取画布数据
  // ComfyUI 存出来的 PNG 里带两段文本：prompt（API 格式）与 workflow（界面格式）。
  // 里面就有这个节点当时存下的「画布数据」，所以能把整份排版从原图搬回来。
  const toast = el("div", "yx-toast");
  root.appendChild(toast);
  let toastTimer = 0;
  const showToast = (text) => {
    toast.textContent = String(text || "");
    toast.classList.add("yx-toast-on");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = 0;
      toast.classList.remove("yx-toast-on");
    }, 2800);
  };
  state.showToast = showToast;

  const pngPicker = el("input", "yx-png-picker");
  pngPicker.type = "file";
  pngPicker.accept = "image/png,image/*";
  pngPicker.style.display = "none";
  root.appendChild(pngPicker);

  const utf8Text = (bytes) => {
    try {
      return new TextDecoder("utf-8").decode(bytes);
    } catch (error) {
      return "";
    }
  };

  // PNG 文本块（tEXt / zTXt / iTXt）→ key/value；zTXt 与压缩的 iTXt 用浏览器自带的 zlib 解压
  const pngMetaTexts = async (buffer) => {
    const out = new Map();
    if (!buffer || buffer.byteLength < 16) return out;
    const all = new Uint8Array(buffer);
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    for (let i = 0; i < 8; i += 1) {
      if (all[i] !== signature[i]) return out;
    }
    const view = new DataView(buffer);
    const inflate = async (bytes) => {
      if (typeof DecompressionStream !== "function") return null;
      try {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      } catch (error) {
        console.warn("[MOSS YXBOX] 解压图片文本失败", error);
        return null;
      }
    };
    const nulAt = (bytes, from) => {
      let at = from;
      while (at < bytes.length && bytes[at] !== 0) at += 1;
      return at;
    };
    let at = 8;
    while (at + 8 <= buffer.byteLength) {
      const length = view.getUint32(at);
      const type = utf8Text(all.subarray(at + 4, at + 8));
      const start = at + 8;
      const end = start + length;
      if (end > buffer.byteLength) break;
      const data = all.subarray(start, end);
      if (type === "tEXt") {
        const split = nulAt(data, 0);
        out.set(utf8Text(data.subarray(0, split)), utf8Text(data.subarray(split + 1)));
      } else if (type === "zTXt") {
        const split = nulAt(data, 0);
        const inflated = await inflate(data.subarray(split + 2));
        if (inflated) out.set(utf8Text(data.subarray(0, split)), utf8Text(inflated));
      } else if (type === "iTXt") {
        const split = nulAt(data, 0);
        const compressed = data[split + 1] === 1;
        // 跳过 compressionMethod(1) + languageTag + translatedKeyword，剩下才是正文
        let rest = split + 3;
        rest = nulAt(data, rest) + 1;
        rest = nulAt(data, rest) + 1;
        const payload = data.subarray(rest);
        const text = compressed ? utf8Text((await inflate(payload)) || new Uint8Array()) : utf8Text(payload);
        if (text) out.set(utf8Text(data.subarray(0, split)), text);
      } else if (type === "IEND") {
        break;
      }
      at = end + 4;
    }
    return out;
  };

  // 一段文本里是不是布局 JSON（编译格式的 bbox，或画布数据里的 boxes 等）
  // 同一段文字可能来自很多地方（画布数据、提示词、说明文字），这里只做「像不像布局」的粗筛，
  // 真正能不能解析交给下面的 parseLayoutText 判定：宁可多收一点，也别把正确的那份漏掉。
  const canvasDataText = (value) => {
    const text = typeof value === "string" ? value : "";
    if (text.length < 20) return null;
    // ① 编译格式：{"items":[… "bbox":[y1,x1,y2,x2] …], "bbox_coord_space":…}
    if (/"bbox"\s*:\s*\[/.test(text)) return text;
    // ② 画布数据 / 草稿：{"width":…,"height":…,"boxes":[{x,y,w,h,…}]}
    if (/"boxes"\s*:\s*\[\s*\{/.test(text)) return text;
    if (/"(?:summaryPalette|palette|color_palette)"\s*:\s*\[\s*"/.test(text)
      && /"(?:summaryPalette|summary)"\s*:/.test(text)) return text;
    // ③ 别的写法：summary.items / elements 里直接带坐标的
    if (/"(?:items|elements)"\s*:\s*\[\s*\{/.test(text)
      && /"(?:bbox|x|y|width|w|height|h)"\s*:/.test(text)) return text;
    return null;
  };

  // 把一个对象里所有字符串摊平（ComfyUI 的 prompt / workflow 都是嵌套结构）
  const flattenStrings = (value, out, depth = 0) => {
    if (depth > 8 || out.length > 400) return;
    if (typeof value === "string") {
      out.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) flattenStrings(item, out, depth + 1);
      return;
    }
    if (value && typeof value === "object") {
      for (const item of Object.values(value)) flattenStrings(item, out, depth + 1);
    }
  };

  // 不管图是哪个节点、哪个工作流生成的：把所有文本里带 bbox 的布局 JSON 都当候选。
  // 一类节点名是不是「出图 / 预览 / 保存」这种终点节点
  const OUTPUT_NODE_RE = /(save|preview|display|write|export|video|combine|final|output)/i;

  // 从终点节点往回走，算出「真正参与了出图」的节点（API 格式）
  const activeNodesOfPrompt = (api) => {
    const nodes = api && typeof api === "object" && !Array.isArray(api) ? api : {};
    const edges = new Map(); // 节点 id → 上游节点 id 集合
    const usedBy = new Set(); // 被别人当上游用的节点
    for (const [id, item] of Object.entries(nodes)) {
      for (const value of Object.values(item?.inputs || {})) {
        if (!Array.isArray(value) || value.length !== 2) continue;
        const src = String(value[0] ?? "");
        if (!src || !nodes[src]) continue;
        usedBy.add(src);
        if (!edges.has(id)) edges.set(id, new Set());
        edges.get(id).add(src);
      }
    }
    const ids = Object.keys(nodes);
    let roots = ids.filter((id) => OUTPUT_NODE_RE.test(String(nodes[id]?.class_type || "")));
    if (!roots.length) roots = ids.filter((id) => !usedBy.has(id));
    const active = new Set();
    const stack = [...roots];
    while (stack.length) {
      const id = stack.pop();
      if (!id || active.has(id)) continue;
      active.add(id);
      for (const src of edges.get(id) || []) stack.push(src);
    }
    return active;
  };

  // 同上（界面格式的 workflow：靠 links 表往回走，静音节点不参与）
  const activeNodesOfWorkflow = (flow) => {
    const nodes = Array.isArray(flow?.nodes) ? flow.nodes : [];
    const links = Array.isArray(flow?.links) ? flow.links : [];
    const byId = new Map();
    for (const item of nodes) byId.set(String(item?.id ?? ""), item);
    const edges = new Map();
    const hasOut = new Set();
    for (const row of links) {
      if (!Array.isArray(row) || row.length < 5) continue;
      const src = String(row[1] ?? "");
      const dst = String(row[3] ?? "");
      if (!byId.has(src) || !byId.has(dst)) continue;
      hasOut.add(src);
      if (!edges.has(dst)) edges.set(dst, new Set());
      edges.get(dst).add(src);
    }
    const ids = [...byId.keys()];
    let roots = ids.filter((id) => OUTPUT_NODE_RE.test(String(byId.get(id)?.type || "")));
    if (!roots.length) roots = ids.filter((id) => !hasOut.has(id));
    const active = new Set();
    const stack = [...roots];
    while (stack.length) {
      const id = stack.pop();
      if (!id || active.has(id)) continue;
      const item = byId.get(id);
      // 被静音（mode 2）的节点不执行，也不往上游传
      if (Number(item?.mode) === 2) continue;
      active.add(id);
      for (const src of edges.get(id) || []) stack.push(src);
    }
    return active;
  };

  // 不管图是哪个节点、哪个工作流生成的：把所有文本里带 bbox 的布局 JSON 都当候选，
  // 并标出它所在节点有没有真正参与出图（接在出图链路上 → 就是生成这张图用的那段提示词）。
  // PNG 的 IHDR 里存着原始宽高：用来给「多份排版」排序 —— 越接近原图比例的越可能是这一张用的
  const pngSizeOf = (buffer) => {
    try {
      const all = new Uint8Array(buffer);
      if (all.length < 33) return null;
      if (!(all[0] === 0x89 && all[1] === 0x50 && all[2] === 0x4e && all[3] === 0x47)) return null;
      const view = new DataView(buffer);
      // 首块缺失或不是 IHDR 时，偏移 16 可能已经是提示词正文，不能当尺寸。
      if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return null;
      const width = view.getUint32(16);
      const height = view.getUint32(20);
      return width > 0 && height > 0 ? { width, height } : null;
    } catch (error) {
      return null;
    }
  };

  const mossCandidates = (meta, imageSize = null) => {
    const list = [];
    const seen = new Set();
    const push = (label, value, active) => {
      const text = canvasDataText(value);
      if (!text) return;
      const key = text.trim();
      if (seen.has(key)) return;
      seen.add(key);
      let parsed = null;
      try {
        parsed = parseLayoutText(text, imageSize && { natW: imageSize.width, natH: imageSize.height });
      } catch (error) {
        parsed = null;
      }
      const count = parsed?.boxes?.length || 0;
      if (!count && !parsed?.summaryPalette?.length) return;
      const width = parsed?.hasSize ? parsed.width : imageSize?.width || 0;
      const height = parsed?.hasSize ? parsed.height : imageSize?.height || 0;
      const size = width >= 8 && height >= 8 ? ` · ${width}×${height}` : "";
      const caption = String(parsed?.caption || "").trim() ? " · 带整体描述" : "";
      const badge = active === true ? "✔ 参与出图 · " : (active === false ? "未参与出图 · " : "");
      // 同一张图里常常同时存着编译好的布局提示词和节点的画布数据，标出来才知道选哪份
      const draft = /"boxes"\s*:\s*\[/.test(text) && !/"bbox"\s*:/.test(text);
      const kind = draft ? "画布数据 · " : "布局提示词 · ";
      list.push({
        label: `${badge}${label} · ${kind}${count} 个框${size}${caption}`,
        json: text,
        width,
        height,
        count,
        hasCaption: !!caption,
        active: active === true,
        knownActive: active === true || active === false,
      });
    };
    // ① ComfyUI 存的 API 格式（真正跑的那条图）：逐节点、逐输入扫
    if (meta?.prompt) {
      try {
        const api = JSON.parse(meta.prompt);
        const active = activeNodesOfPrompt(api);
        for (const [id, item] of Object.entries(api || {})) {
          const cls = String(item?.class_type || "未知节点");
          const texts = [];
          flattenStrings(item?.inputs, texts);
          const hit = active.has(String(id));
          for (const text of texts) push(`生成节点 ${id}（${cls}）`, text, hit);
        }
      } catch (error) {
        // 不是 API 格式就算了，下面还会试界面格式
      }
    }
    // ② 界面格式的 workflow：逐节点把 widgets_values / inputs 里的字符串扫一遍
    if (meta?.workflow) {
      try {
        const flow = JSON.parse(meta.workflow);
        const active = activeNodesOfWorkflow(flow);
        for (const item of flow?.nodes || []) {
          const cls = String(item?.type || "未知节点");
          const texts = [];
          flattenStrings(item?.widgets_values, texts);
          flattenStrings(item?.inputs, texts);
          const hit = active.has(String(item?.id ?? ""));
          for (const text of texts) push(`工作流节点 ${item?.id}（${cls}）`, text, hit);
        }
      } catch (error) {
        // 同上
      }
    }
    // ③ 其它文本块（有的工具把提示词存在自己的 key 里）：判断不了是否参与出图
    for (const [key, value] of meta?.texts || []) {
      if (key === "prompt" || key === "workflow") continue;
      push(`图片信息 ${key}`, value, null);
    }
    // 真正参与出图的排最前；其次「画布比例最接近这张原图」的（同一张图往往存了好几份排版，
    // 尺寸比例对得上的那份才是这张图真正用的）；再其次带整体描述的、框多的
    const target = imageSize && imageSize.width > 0 && imageSize.height > 0
      ? imageSize.width / imageSize.height
      : 0;
    const gap = (item) => {
      if (!target || !(item.width > 0) || !(item.height > 0)) return 1;
      const ratio = item.width / item.height;
      return Math.abs(Math.log(ratio / target));
    };
    list.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0)
      || gap(a) - gap(b)
      || (b.hasCaption ? 1 : 0) - (a.hasCaption ? 1 : 0)
      || b.count - a.count);
    return list;
  };

  // 一段文本像不像「人写的提示词」（用来在只有自然语言提示词时兜底放进整体描述）
  const PROMPT_NODE_RE = /(clip|text|prompt|t5|llm|string|concat)/i;
  const looksLikePrompt = (text) => {
    const s = String(text || "").trim();
    // 太短的（"best quality, highres" 这种质量词）不是画面描述，别拿它当整体描述
    if (s.length < 30) return false;
    if (!s.includes(" ")) return false;
    if (/^[[{]/.test(s)) return false;
    if (/^(https?:|\/|[A-Za-z]:\\)/.test(s)) return false;
    if (/\.(png|jpe?g|webp|gif|safetensors|ckpt|pt|bin|json|txt)$/i.test(s)) return false;
    if (s.includes("\"bbox\"")) return false;
    return true;
  };

  // 找「生成这张图用的那段自然语言提示词」：只看出图链路上的节点，文本节点优先、越长的越像
  // 负面提示词（nsfw, worst quality, bad anatomy…）不能当整体描述用，直接排除
  const NEGATIVE_PROMPT_RE = /(^|[\s,;])(nsfw|worst quality|low quality|normal quality|bad anatomy|bad hands|extra fingers|watermark|jpeg artifact|signature|blurry|负面提示词|反向提示词)/i;
  const bestPromptText = (meta) => {
    const hits = [];
    const collect = (texts, weight) => {
      for (const text of texts) {
        if (!looksLikePrompt(text)) continue;
        const body = String(text).trim();
        if (NEGATIVE_PROMPT_RE.test(body)) continue;
        hits.push({ text: body, weight: weight * 10000 + Math.min(body.length, 9000) });
      }
    };
    if (meta?.prompt) {
      try {
        const api = JSON.parse(meta.prompt);
        const active = activeNodesOfPrompt(api);
        for (const [id, item] of Object.entries(api || {})) {
          if (!active.has(String(id))) continue;
          const cls = String(item?.class_type || "");
          const texts = [];
          flattenStrings(item?.inputs, texts);
          collect(texts, PROMPT_NODE_RE.test(cls) ? 2 : 1);
        }
      } catch (error) {
        // 不是 API 格式就试界面格式
      }
    }
    if (meta?.workflow && !hits.length) {
      try {
        const flow = JSON.parse(meta.workflow);
        const active = activeNodesOfWorkflow(flow);
        for (const item of flow?.nodes || []) {
          if (!active.has(String(item?.id ?? ""))) continue;
          const cls = String(item?.type || "");
          const texts = [];
          flattenStrings(item?.widgets_values, texts);
          flattenStrings(item?.inputs, texts);
          collect(texts, PROMPT_NODE_RE.test(cls) ? 2 : 1);
        }
      } catch (error) {
        // 同上
      }
    }
    hits.sort((a, b) => b.weight - a.weight);
    return hits[0]?.text || "";
  };

  // blob:/data: 这种只在当前页面有效的地址，不进「画布数据」（否则重开工作流时是个死地址，
  // 表现就是「莫名其妙还留着上一张图」）
  const persistableImageUrl = (url) => (/^(blob|data):/i.test(String(url || "")) ? "" : String(url || ""));

  // 按钮和本次连线的首张图完整还原；同一连线后续换图只更新当前规则依赖的尺寸。
  const applyPngCandidate = async (cand, imageUrl = "", seq = state.imageImportSeq, fromSocket = false) => {
    let layoutImage = null;
    if (state.disposed || seq !== state.imageImportSeq) return false;
    if (state.editorOpen || state.cancelPalette) {
      showToast("请先完成调色板或编辑库操作，再导入原图或切换排版");
      return false;
    }
    if (imageUrl) {
      const previous = sourceBg();
      const image = await loadImage(imageUrl);
      if (state.disposed || seq !== state.imageImportSeq || previous !== sourceBg()) return false;
      if (state.editorOpen || state.cancelPalette) {
        state.imageImportOk = false;
        return false;
      }
      state.pngImageUrl = imageUrl;
      const bg = ensureSourceBg();
      bgLoads.delete(bg);
      if (!image) {
        // 这张图打不开就别把上一张图留在画布上，免得看着像「导进来的是一张别的图」
        bg.image = null;
        bg.url = "";
        bg.natW = 0;
        bg.natH = 0;
        bg.hidden = true;
        showToast("导入原图：这张图打不开，先把原图那一行清空了");
        paint();
        return false;
      }
      bg.image = image;
      bg.url = persistableImageUrl(imageUrl);
      bg.natW = image.naturalWidth || image.width || 0;
      bg.natH = image.naturalHeight || image.height || 0;
      bg.hidden = false;
      const keepSelection = fromSocket && state.socketImageApplied;
      if (fromSocket) state.socketImageApplied = true;
      syncSizeModeOptions();
      syncAspectOptions();
      if (!keepSelection) {
        if (wMode) wMode.value = MODE_SOURCE;
        if (wAspect) wAspect.value = ASPECT_SOURCE;
      }
      const mode = wMode?.value ?? MODE_SOURCE;
      if (mode === MODE_SOURCE) {
        if (bg.natW >= 8 && bg.natH >= 8) applyCanvasSize(bg.natW, bg.natH, true);
        fillBgIntoCanvas(bg);
      } else {
        const usesSource = wBasis?.value === "不缩放" ? !activeBg() : aspectBgOf(wAspect?.value) === bg;
        if (mode === MODE_SCALED && usesSource) applyModeSize();
        fitBgToCanvas(bg);
      }
      layoutImage = bg;
      if (!cand) {
        refreshRows();
        layout();
        commit();
        paint();
        return true;
      }
    }
    const custom = String(wMode?.value ?? "自定义尺寸") === "自定义尺寸";
    if (!imageUrl && custom && cand?.width >= 8 && cand?.height >= 8) {
      // 没有配图时（理论上不会走到）：按 JSON 里的画布尺寸写回
      if (wWidth) wWidth.value = String(cand.width);
      if (wHeight) wHeight.value = String(cand.height);
      applyCanvasSize(cand.width, cand.height, true);
    }
    const text = String(cand?.json || "");
    const ok = text ? applyLayoutText(text, layoutImage, true) : false;
    if (!ok) {
      showToast(cand?.captionOnly ? "这段提示词读不出来" : "原图里的画布数据读不出来（可能被截断了）");
      return false;
    }
    refreshInfo();
    commit();
    paint();
    showToast(cand?.captionOnly
      ? "这张图用的是自然语言提示词，已放进「整体描述」"
      : `已从原图恢复 ${S.boxes.length} 个框`);
    return true;
  };

  const openPngChooser = (cands, anchorEl, imageUrl = "", fromSocket = false) => {
    const seq = state.imageImportSeq;
    closeMenu();
    state.menuSticky = true;
    menu.textContent = "";
    menu.appendChild(el("div", "yx-menu-title", `原图里有 ${cands.length} 份排版，选一份导入`));
    for (const cand of cands) {
      menuItem(cand.label, () => {
        closeMenu();
        applyPngCandidate(cand, imageUrl, seq, fromSocket);
      });
    }
    const rect = (anchorEl || root).getBoundingClientRect();
    placeMenu(rect.left, rect.bottom + 4);
  };

  // 一份 PNG（来自文件选择或上游导入原图接口）→ 找回布局提示词 + 把图铺成背景图
  const rememberCandidates = (pool, imageUrl) => {
    state.pngCandidates = pool.length > 1 ? pool.slice() : [];
    state.pngImageUrl = imageUrl || "";
    syncLayoutSwitch();
  };

  const runImageImport = async (buffer, imageUrl, anchorEl, seq = state.imageImportSeq, fromSocket = false) => {
    if (state.disposed || seq !== state.imageImportSeq) return;
    state.pngCandidates = [];
    state.pngImageUrl = "";
    syncLayoutSwitch();
    let meta = new Map();
    try {
      meta = await pngMetaTexts(buffer);
    } catch (error) {
      if (state.disposed || seq !== state.imageImportSeq) return;
      console.warn("[MOSS YXBOX] 读取原图信息失败", error);
      showToast("这个文件读不出来，换一张试试");
      return;
    }
    if (state.disposed || seq !== state.imageImportSeq) return;
    const payload = {
      prompt: meta.get("prompt") || meta.get("Prompt") || "",
      workflow: meta.get("workflow") || meta.get("Workflow") || "",
      texts: meta,
    };
    const imageSize = pngSizeOf(buffer);
    const cands = mossCandidates(payload, imageSize);
    const activeCands = cands.filter((cand) => cand.active);
    const pool = activeCands.length ? activeCands : cands;
    state.pngFromSocket = fromSocket;
    rememberCandidates(pool, imageUrl);
    if (pool.length > 1) {
      openPngChooser(pool, anchorEl, imageUrl, fromSocket);
      return;
    }
    const prompt = pool.length ? "" : bestPromptText(payload);
    const cand = pool[0] || (prompt ? { json: prompt, captionOnly: true } : null);
    if (!cand && !imageUrl) return;
    const ok = await applyPngCandidate(cand, imageUrl, seq, fromSocket);
    if (cand || !ok || state.disposed || seq !== state.imageImportSeq) return;
    showToast(meta.size
      ? "未找到生成用的提示词，只更新了「原图」行"
      : "未读到图片文件信息，只更新了「原图」行");
  };

  // 「导入原图」输入口接的上游节点里选的那张图 → /view 地址候选（拿不到就返回空）
  // 上游不一定是 LoadImage：任何节点，只要某个参数是图片文件名，都认；
  // 关键：要读「控件当前值」（node.widgets[i].value），不能只读 widgets_values ——
  // 在 LoadImage 里换图时，新版前端不一定同步写回 widgets_values，读它就会永远是接上那一刻的旧图。
  const IMAGE_WIDGET_RE = /^(image|file|filename|image_path|图片|图像|文件名|图像路径)$/i;
  const upstreamImageFilesOf = (slotName) => {
    const empty = { keys: [], urls: [] };
    const slot = inputSlot(slotName);
    const originId = linkOriginId(slot);
    if (originId == null) return empty;
    const graphs = [app?.graph, node.graph].filter(Boolean);
    let origin = null;
    for (const graph of graphs) {
      origin = graph?.getNodeById?.(originId) || null;
      if (origin) break;
    }
    if (!origin) return empty;

    const widgets = Array.isArray(origin.widgets) ? origin.widgets : [];
    const values = Array.isArray(origin.widgets_values) ? origin.widgets_values : [];
    const raw = [];
    // 1) 名字对得上的参数：先读控件当前值，读不到再按位置回退 widgets_values
    widgets.forEach((w, index) => {
      if (!IMAGE_WIDGET_RE.test(String(w?.name || ""))) return;
      if (typeof w?.value === "string" && w.value) raw.push(w.value);
      if (typeof values[index] === "string" && values[index]) raw.push(values[index]);
    });
    // 2) LoadImage 上刚换的预览图（新版前端会挂在 node.images / node.imgs 上）
    for (const key of ["images", "imgs"]) {
      const list = origin[key];
      if (!Array.isArray(list)) continue;
      list.forEach((item) => {
        const name = item?.filename || item?.name || item?.image;
        if (typeof name === "string" && name) raw.push(item?.subfolder ? `${item.subfolder}/${name}` : name);
      });
    }
    // 3) 兜底：扫这个节点上所有字符串（含 widgets_values）
    widgets.forEach((w) => {
      if (typeof w?.value === "string" && w.value) raw.push(w.value);
    });
    values.forEach((value) => {
      if (typeof value === "string") raw.push(value);
    });

    const files = new Map();
    raw.forEach((entry) => {
      const text = String(entry ?? "").trim();
      if (!text || !/\.(png|jpe?g|webp|gif|bmp)$/i.test(text)) return;
      // 完整的本地磁盘路径（D:\…）在浏览器里取不到，直接跳过
      if (/^[a-z]:[\\/]/i.test(text) || /^\\\\/.test(text)) return;
      const cut = text.lastIndexOf("/");
      const subfolder = cut >= 0 ? text.slice(0, cut) : "";
      const name = cut >= 0 ? text.slice(cut + 1) : text;
      const key = `${subfolder}|${name}`;
      if (files.has(key)) return;
      const urls = [];
      for (const type of ["input", "temp", "output"]) {
        urls.push(`/view?filename=${encodeURIComponent(name)}&type=${type}&subfolder=${encodeURIComponent(subfolder)}`);
      }
      files.set(key, urls);
    });
    const keys = [...files.keys()];
    const urls = keys.flatMap((key) => files.get(key));
    return { keys, urls };
  };

  // 逐个地址试，第一次拿到的、真的像图片的字节就用它
  const fetchPngBuffer = async (urls) => {
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (!res?.ok) continue;
        const buffer = await res.arrayBuffer();
        const head = new Uint8Array(buffer.slice(0, 8));
        const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
        const jpg = head[0] === 0xff && head[1] === 0xd8;
        if (!png && !jpg) continue;
        return { url, buffer };
      } catch (error) {
        // 换下一个 type / 下一个地址继续试
      }
    }
    return null;
  };

  // 同名文件被覆盖时（文件名没变、内容变了）也要能发现：每 5 秒打一次 Range 探针，
  // 比「总字节数 / Last-Modified / 文件头」这三样，任一变就当作换了图。
  // 只读前 64 字节（服务端支持 Range 时），不会把整张大图重新拉一遍。
  const IMAGE_STAMP_INTERVAL = 5000;
  const stampOfUrl = async (url) => {
    if (!url) return "";
    try {
      const res = await fetch(url, { headers: { Range: "bytes=0-63" }, cache: "no-store" });
      if (!res) return "";
      const status = Number(res.status || 0);
      if (status !== 206 && !(status === 200 || res.ok)) return "";
      const header = (name) => {
        try {
          return String(res.headers?.get?.(name) || "");
        } catch (error) {
          return "";
        }
      };
      const range = header("content-range");
      const total = Number(String(range).split("/")[1]) || Number(header("content-length")) || 0;
      const modified = header("last-modified");
      let head = "";
      if (status === 206) {
        // 只有真的是分段响应时才读这点正文，避免服务端不支持 Range 时把整张图拉下来
        try {
          const bytes = new Uint8Array(await res.arrayBuffer()).slice(0, 64);
          head = [...bytes].join(",");
        } catch (error) {
          head = "";
        }
      }
      return `${total}|${modified}|${head}`;
    } catch (error) {
      return "";
    }
  };

  // 接口上的图变了就重新导入一次。
  // 用「文件名+子目录」当指纹（不用 /view 地址，地址随 type 变化会误判）；
  // 读失败时把指纹清掉，下一帧还会再试，不会卡在「试过一次就永远不试」；
  // 每次请求带序号，上游又换图时旧请求的结果直接丢弃，避免把上一张图的数据贴上来。
  const syncImageImport = async () => {
    if (state.disposed || state.editorOpen || state.cancelPalette) return;
    const files = upstreamImageFilesOf("导入原图");
    if (!files.keys.length) {
      if (state.imageImportSource) {
        invalidateImageImport();
        state.imageStamp = "";
        state.imageStampUrl = "";
        state.imageStampAt = 0;
        state.pngCandidates = [];
        state.pngImageUrl = "";
        syncLayoutSwitch();
      }
      return;
    }
    const fingerprint = files.keys.join("|");
    if (fingerprint === state.imageImportSource && state.imageImportOk) {
      // 同名文件被覆盖：定期用「大小 / 修改时间 / 文件头」探一下，变了就重新导入
      if (state.imageImportBusy) return;
      if (Date.now() - (state.imageStampAt || 0) < IMAGE_STAMP_INTERVAL) return;
      const checkSeq = state.imageImportSeq;
      state.imageImportBusy = true;
      try {
        const stamp = await stampOfUrl(state.imageStampUrl);
        if (checkSeq !== state.imageImportSeq || state.disposed) return;
        state.imageStampAt = Date.now();
        if (stamp && state.imageStamp && stamp !== state.imageStamp) {
          imageCache.delete(state.imageStampUrl);
          invalidateImageImport();
          // 交给下一帧按「新图」走正常导入流程
          return;
        }
        if (stamp && !state.imageStamp) state.imageStamp = stamp;
      } finally {
        if (checkSeq === state.imageImportSeq) state.imageImportBusy = false;
      }
      return;
    }
    // 同一张图的轮询不重复请求；换图则立即让旧请求失效，不等它回来再覆盖画布。
    if (state.imageImportBusy && fingerprint === state.imageImportSource) return;
    const seq = (state.imageImportSeq || 0) + 1;
    state.imageImportSeq = seq;
    state.imageImportSource = fingerprint;
    state.imageImportOk = false;
    state.imageImportBusy = true;
    try {
      const got = await fetchPngBuffer(files.urls);
      if (state.disposed || seq !== state.imageImportSeq) return;
      if (!got) {
        state.imageImportSource = "";
        showToast("导入原图：接进来的这张图读不出来（上游可能不是图像节点，或图片不在 input 目录）");
        return;
      }
      const stamp = await stampOfUrl(got.url);
      if (state.disposed || seq !== state.imageImportSeq || state.editorOpen || state.cancelPalette) return;
      if (upstreamImageFilesOf("导入原图").keys.join("|") !== fingerprint) return;
      state.imageImportOk = true;
      state.imageStampUrl = got.url;
      state.imageBytes = Number(got.buffer?.byteLength) || 0;
      state.imageStamp = stamp;
      state.imageStampAt = Date.now();
      await runImageImport(got.buffer, got.url, pngBtn, seq, true);
    } catch (error) {
      if (state.disposed || seq !== state.imageImportSeq) return;
      state.imageImportSource = "";
      console.warn("[MOSS YXBOX] 导入原图接口读取失败", error);
      showToast("导入原图：这张图读不出来");
    } finally {
      if (seq === state.imageImportSeq) state.imageImportBusy = false;
    }
  };

  const startPngImport = () => {
    pngPicker.value = "";
    pngPicker.click();
  };

  pngPicker.addEventListener("change", async () => {
    const file = pngPicker.files && pngPicker.files[0];
    pngPicker.value = "";
    if (!file) return;
    let buffer = null;
    try {
      buffer = await file.arrayBuffer();
    } catch (error) {
      showToast("这个文件读不出来，换一张试试");
      return;
    }
    const url = URL.createObjectURL(file);
    await runImageImport(buffer, url, pngBtn);
  });

  // ---------------------------------------------------------------- 导入 / 导出布局提示词
  // 与 nodes.py 的 _boxes_to_regions / _norm_bbox / _compile_layout_local 逐行对应
  // 最终提示词 = 前置文字 + 布局 JSON + 后置文字（都为空时就是原来的样子）
  const composeFinalPrompt = (layout) => {
    const parts = [
      String(state.prefix || "").trim(),
      String(layout || "").trim(),
      String(state.suffix || "").trim(),
    ].filter(Boolean);
    return parts.join("\n");
  };

  // 布局 JSON 的「层次感」排版：对象多层缩进、bbox/palette 这类数值数组保持一行，
  // 与官方文档示例一致；nodes.py 的 _format_layout_json 是同一套规则。
  const prettyLayoutJson = (value, indent = 0) => {
    const pad = "  ".repeat(indent);
    const inner = "  ".repeat(indent + 1);
    if (Array.isArray(value)) {
      if (!value.length) return "[]";
      if (value.every((item) => item === null || typeof item !== "object")) {
        return "[" + value.map((item) => JSON.stringify(item)).join(", ") + "]";
      }
      return "[\n" + value.map((item) => inner + prettyLayoutJson(item, indent + 1)).join(",\n") + "\n" + pad + "]";
    }
    if (value && typeof value === "object") {
      const keys = Object.keys(value);
      if (!keys.length) return "{}";
      return "{\n" + keys.map((key) => inner + JSON.stringify(key) + ": " + prettyLayoutJson(value[key], indent + 1)).join(",\n") + "\n" + pad + "}";
    }
    return JSON.stringify(value);
  };

  const compileLayoutText = (draft = false) => {
    const caption = readCaption();
    const visible = S.boxes.filter((box) => !box.hidden);
    if (!visible.length && !draft) return composeFinalPrompt(caption);
    const W = Math.max(1, S.width);
    const H = Math.max(1, S.height);
    const grid = (value) => Math.max(0, Math.min(1000, roundHalfToEven(value * 1000)));
    // items 是「排后面的画在上层」，列表越靠上越上层，所以编译时倒序
    const items = [...visible].reverse().map((box) => {
      const y0 = grid(box.y / H);
      const x0 = grid(box.x / W);
      const y1 = grid(box.y / H + box.h / H);
      const x1 = grid(box.x / W + box.w / W);
      const label = box.type === "文字框" ? "text"
        : (box.type === "角色框" ? "character" : "object");
      const saved = committedText(box);
      const item = { label, caption: saved.desc || "" };
      if (label === "text") item.text = saved.text || "";
      const palette = normalizePalette(box.palette);
      if (palette.length) item.palette = palette;
      item.bbox = draft ? [box.x, box.y, box.x + box.w, box.y + box.h].map(Math.round) : [
        Math.floor((y0 * H) / 1000) - Math.floor(H / 2),
        Math.floor((x0 * W) / 1000) - Math.floor(W / 2),
        Math.ceil((y1 * H) / 1000) - Math.floor(H / 2),
        Math.ceil((x1 * W) / 1000) - Math.floor(W / 2),
      ];
      return item;
    });
    const summary = { caption: caption.trim() };
    if (S.summaryPalette.length) summary.palette = S.summaryPalette;
    return composeFinalPrompt(prettyLayoutJson({
      ...(draft || state.exportLayoutSize ? { width: W, height: H } : {}),
      ...(draft ? { bbox_coord_space: "abs", bbox_format: "xyxy" } : {}),
      summary,
      items,
      ...(!draft ? { bbox_coord_space: "abs_centralized", bbox_format: "yxyx" } : {}),
    }));
  };

  const closeModal = () => {
    if (!state.modal) return;
    try {
      state.modal.remove();
    } catch {
      /* ignore */
    }
    state.modal = null;
  };

  const openModal = ({ title, hint, value, readonly, buttons }) => {
    if (state.cancelPalette && !state.cancelPalette.canSwitch()) return;
    // 编辑库和普通对话框共用 state.modal，不能把仍有草稿的编辑库从 DOM 移除。
    if (state.editorOpen) return showToast("请先在提示词编辑库中应用或取消改动，再导入或导出");
    closeModal();
    const overlay = el("div", "yx-modal");
    const card = el("div", "yx-card");
    const stop = (event) => event.stopPropagation();
    for (const type of ["pointerdown", "mousedown", "wheel", "dblclick", "contextmenu", "keydown"]) {
      overlay.addEventListener(type, stop, type === "wheel" ? { passive: true } : undefined);
    }
    overlay.addEventListener("pointerdown", (event) => {
      if (event.target === overlay) closeModal();
    });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeModal();
      }
    });
    const heading = el("h3", null, title);
    const paragraph = el("p", null, hint);
    const area = el("textarea");
    area.value = value || "";
    area.readOnly = !!readonly;
    area.spellcheck = false;
    const status = el("div", "yx-status");
    const actions = el("div", "yx-actions");
    for (const button of buttons) {
      const btn = el("button", `yx-chip${button.on ? " yx-on" : ""}`, button.label);
      btn.type = "button";
      btn.addEventListener("click", () => button.run(area, status, closeModal));
      actions.appendChild(btn);
    }
    card.appendChild(heading);
    card.appendChild(paragraph);
    card.appendChild(area);
    card.appendChild(status);
    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    state.modal = overlay;
    area.focus();
    area.select?.();
  };

  const copyToClipboard = async (text, status) => {
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "已复制到剪贴板";
    } catch {
      status.textContent = "浏览器不允许访问剪贴板，请手动全选后 Ctrl+C 复制";
    }
  };

  const openExport = () => {
    const text = compileLayoutText();
    const hasBoxes = S.boxes.some((box) => !box.hidden);
    openModal({
      title: "导出布局提示词",
      hint: !hasBoxes ? "没有可见框，按纯文本输出，不附加宽高。"
        : state.exportLayoutSize ? "分享格式：已附加实际画布宽高，仍使用中心坐标。直接接模型时建议关闭「导出附带宽高」。"
          : "标准布局提示词，不含画布宽高。分享时可打开「导出附带宽高」。",
      value: text,
      readonly: true,
      buttons: [
        { label: "复制", on: true, run: (area, status) => copyToClipboard(area.value, status) },
        { label: "关闭", run: (area, status, close) => close() },
      ],
    });
  };

  const stripCodeFence = (raw) => {
    const text = String(raw || "");
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    return (fence ? fence[1] : text).trim();
  };

  // 从聊天窗口 / 网页里复制出来的 JSON 经常带伤，按顺序分步修补，第一步能解析成功就用：
  // 字符串里的真换行 / 制表符 → 转义；末尾多余逗号 → 删掉；全角引号 → 半角（只在前面都失败时才动，
  // 免得把正文里本来就有的弯引号改成引号、反而把 JSON 弄坏）。
  const escapeControlChar = (ch) => {
    const code = ch.charCodeAt(0);
    if (ch === "\n") return "\\n";
    if (ch === "\r") return "\\r";
    if (ch === "\t") return "\\t";
    if (ch === "\b") return "\\b";
    if (ch === "\f") return "\\f";
    const hex = code.toString(16).padStart(4, "0");
    return `\\u${hex}`;
  };
  const escapeJsonStrings = (text) => {
    const src = String(text || "");
    let out = "";
    let inString = false;
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (!inString) {
        out += ch;
        if (ch === '"') inString = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === "\\") {
        const next = src[i + 1];
        if (next === undefined) {
          out += "\\\\";
          continue;
        }
        // \ 后面跟着真换行/控制字符：多半是 「\n」被编辑器折行了，按换行处理
        if (next.charCodeAt(0) < 0x20) {
          out += escapeControlChar(next);
          i += 1;
          continue;
        }
        out += ch + next;
        i += 1;
        continue;
      }
      // 字符串里的任何裸控制字符（换行、制表符、垂直制表符…）都要转义，否则 JSON.parse 一定失败
      if (ch.charCodeAt(0) < 0x20) {
        out += escapeControlChar(ch);
        continue;
      }
      out += ch;
    }
    return out;
  };
  const stripTrailingCommas = (text) => String(text || "").replace(/,(\s*[}\]])/g, "$1");
  const straightenQuotes = (text) => String(text || "")
    .replace(/[\u201c\u201d\uff02]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");

  let lastJsonError = "";
  const jsonSlice = (text) => {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) {
      lastJsonError = "";
      return null;
    }
    const body = text.slice(start, end + 1);
    const candidates = [
      body,
      escapeJsonStrings(body),
      stripTrailingCommas(escapeJsonStrings(body)),
      straightenQuotes(stripTrailingCommas(escapeJsonStrings(body))),
      stripTrailingCommas(body),
      straightenQuotes(stripTrailingCommas(body)),
      straightenQuotes(body),
    ];
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate);
        if (parsed) {
          lastJsonError = "";
          return parsed;
        }
      } catch (error) {
        lastJsonError = String(error?.message || error || "");
      }
    }
    // 把出错位置附近的一小段原文留着，方便定位
    const position = Number((lastJsonError.match(/position (\d+)/) || [])[1]);
    if (Number.isFinite(position) && position > 0) {
      const from = Math.max(0, position - 24);
      const snippet = body.slice(from, position + 24).replace(/\n/g, "⏎");
      lastJsonError = `${lastJsonError}；出错位置附近的原文：${snippet}`;
    }
    return null;
  };

  // 框内文字统一折成「带换行的字符串」：既吃得下字符串（含 \n 转义/真换行），
  // 也吃得下行数组 ["ZERO","REPLICATION"]（有的反推规则为了不踩 JSON 转义，把多行文字写成数组）。
  const textValue = (raw) => {
    if (Array.isArray(raw)) {
      return raw
        .map((line) => (line === null || line === undefined ? "" : String(line)))
        .join("\n");
    }
    if (raw === null || raw === undefined) return "";
    return String(raw).replace(/\r\n?/g, "\n");
  };

  // 标签 → 中文框类型。英文（layout 提示词里的 character/object/text）和中文
  // （画布数据里的角色框/物体框/文字框）都要认，否则整份都会退化成物体框。
  const LABEL_TO_TYPE = {
    text: "文字框", 文字框: "文字框", 文字: "文字框", 文案: "文字框", title: "文字框",
    character: "角色框", char: "角色框", person: "角色框", people: "角色框", figure: "角色框",
    角色框: "角色框", 角色: "角色框", 人物: "角色框",
    object: "物体框", obj: "物体框", thing: "物体框", item: "物体框", prop: "物体框",
    物体框: "物体框", 物体: "物体框",
  };

  // 最后兜底：整段 JSON 怎么修都解析不了时，直接按文本扫描 `"bbox":[...]` 捞框，
  // 至少不会白粘一段。宁可少几个字段，也不要一个框都不建。
  const decodeJsonString = (raw) => {
    if (!raw) return "";
    try {
      return JSON.parse('"' + raw + '"');
    } catch (_error) {
      return String(raw).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
  };
  const collectStrings = (fragment, name) => {
    const found = [];
    if (!fragment) return found;
    const re = new RegExp('"' + name + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"', "g");
    let match;
    while ((match = re.exec(fragment))) found.push(decodeJsonString(match[1]));
    return found;
  };
  // 从 src 的 quoteIndex 处引号开始读一个 JSON 字符串（认转义、也认字符串里的真换行）
  const unescapeJsonText = (raw) => String(raw).replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_all, ch) => {
    if (ch[0] === "u") return String.fromCharCode(parseInt(ch.slice(1), 16));
    const map = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };
    return Object.prototype.hasOwnProperty.call(map, ch) ? map[ch] : ch;
  });

  const jsonStringAt = (src, quoteIndex) => {
    if (src[quoteIndex] !== '"') return "";
    let out = "";
    for (let i = quoteIndex + 1; i < src.length; i += 1) {
      const ch = src[i];
      if (ch === "\\") {
        const next = src[i + 1];
        if (next === undefined) break;
        out += ch + next;
        i += 1;
        continue;
      }
      if (ch === '"') return unescapeJsonText(out);
      out += ch;
    }
    // 收尾引号被截掉了：把已有的内容解出来，总比整段整体描述丢掉强
    return unescapeJsonText(out);
  };

  // 在 fragment 里找最后一个 name 字段的字符串值（caption 可能有几千字符、还带真换行）
  // 兜底时也要认「行数组」：很多反推规则把多行文字写成 "text":["A","B"]，
  // 只认标量字符串的话这些项会一个字都取不到（然后就容易串到上一项去）。
  const stringsInArray = (fragment, start) => {
    const out = [];
    let buffer = "";
    let inString = false;
    let escaped = false;
    for (let i = start; i < fragment.length; i += 1) {
      const ch = fragment[i];
      if (!inString) {
        if (ch === "]") break;
        if (ch === '"') {
          inString = true;
          buffer = "";
        }
        continue;
      }
      if (escaped) {
        buffer += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out.push(unescapeJsonText(buffer));
        inString = false;
        continue;
      }
      buffer += ch;
    }
    return out;
  };

  // 片段里最后一个 "name":[...] 的行数组内容；没有就返回 null
  const arrayTextAt = (fragment, name) => {
    const re = new RegExp('"' + name + '"\\s*:\\s*\\[', "g");
    let match;
    let last = null;
    while ((match = re.exec(fragment))) last = match;
    if (!last) return null;
    return stringsInArray(fragment, last.index + last[0].length);
  };

  const lastJsonText = (fragment, name) => {
    const re = new RegExp('"' + name + '"\\s*:\\s*"', "g");
    let match;
    let last = null;
    while ((match = re.exec(fragment))) last = match;
    if (!last) return "";
    return jsonStringAt(fragment, last.index + last[0].length - 1);
  };

  const salvageData = (text) => {
    const src = String(text || "");
    const bboxes = [];
    const re = /"bbox"\s*:\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]/g;
    let match;
    while ((match = re.exec(src))) {
      bboxes.push({
        index: match.index,
        values: [match[1], match[2], match[3], match[4]].map((value) => Number(value)),
      });
    }
    if (!bboxes.length) return null;
    const items = bboxes.map((entry, i) => {
      // 只看「上一个 bbox 之后」的这一段：把窗口再往前放，就会读到上一条的
      // text / label，兜底出来的文字全串成上一项（这正是「一堆框文字重复」的由来）
      const headStart = i > 0 ? bboxes[i - 1].index + 1 : 0;
      const head = src.slice(Math.max(headStart, entry.index - 4000), entry.index);
      const tailEnd = i + 1 < bboxes.length
        ? bboxes[i + 1].index
        : Math.min(src.length, entry.index + 400);
      const tail = src.slice(entry.index, tailEnd);
      const pick = (name) => {
        const arrayValue = arrayTextAt(head, name);
        if (arrayValue && arrayValue.length) return arrayValue.join("\n");
        const headValue = lastJsonText(head, name);
        if (headValue) return headValue;
        const tailValues = collectStrings(tail, name);
        // 这一项自己没写，就留空：绝不沿用上一项的（那是「串文字」的根源）
        return tailValues.length ? tailValues[0] : "";
      };
      return {
        label: pick("label") || pick("type"),
        caption: pick("caption") || pick("desc"),
        text: pick("text"),
        bbox: entry.values,
      };
    });
    let summaryCaption = "";
    // 整体描述在 summary.caption 里，往往几千字符、可能带真换行：
    // 不能用「切 1500 字符窗口 + 正则」的老办法（窗口一刀切就把 caption 截没了）
    const summary = src.match(/"summary"\s*:\s*\{/);
    if (summary) {
      const after = src.slice(summary.index);
      const captionField = /"caption"\s*:\s*"/.exec(after);
      if (captionField) {
        summaryCaption = jsonStringAt(after, captionField.index + captionField[0].length - 1);
      }
    }
    // 截断文本只信任数组之前的画布字段，不能把某个对象的宽高当成整图尺寸。
    const header = src.split(/"(?:items|boxes|elements)"\s*:\s*\[/, 1)[0];
    const widthMatch = header.match(/"width"\s*:\s*(\d+)\s*(?=[,}])/);
    const heightMatch = header.match(/"height"\s*:\s*(\d+)\s*(?=[,}])/);
    const declared = /abs_centralized/.test(src) || /"bbox_format"\s*:\s*"yxyx"/.test(src);
    const hasNegative = bboxes.some((entry) => entry.values.some((value) => value < 0));
    const centered = declared || (hasNegative && !/"bbox_format"\s*:\s*"xyxy"/.test(src));
    return {
      items,
      width: widthMatch ? Number(widthMatch[1]) : 0,
      height: heightMatch ? Number(heightMatch[1]) : 0,
      bbox_coord_space: centered ? "abs_centralized" : "abs",
      bbox_format: centered ? "yxyx" : "xyxy",
      summary: { caption: summaryCaption },
    };
  };

  // 把整段文本切成「JSON 区间前 / JSON 区间 / JSON 区间后」。
  // 只按位置判定（第一个 { 到最后一个 }），不去猜标点——参不参与布局，就是区间内外的区别。
  const splitJsonOutside = (raw) => {
    const whole = String(raw || "");
    const start = whole.indexOf("{");
    if (start < 0) return { prefix: "", json: "", suffix: "", whole };
    const close = whole.lastIndexOf("}");
    const end = close > start ? close : whole.length - 1;
    return {
      prefix: whole.slice(0, start).trim(),
      json: whole.slice(start, end + 1),
      suffix: whole.slice(end + 1).trim(),
      whole,
    };
  };

  // 与后端 _layout_dimensions 一致：宽高成对采用，不把单边或对象尺寸拼成画布。
  const layoutDimensions = (data) => {
    const source = data.width !== undefined || data.height !== undefined ? data : data.canvas;
    const pair = [source?.width, source?.height].map(value =>
      typeof value === "string" && /^[0-9]{1,5}$/.test(value.trim()) ? Number(value) : value);
    return pair.every(value => Number.isInteger(value) && value >= 16 && value <= MAX_SIZE) ? pair : null;
  };

  const parseLayoutText = (raw, sourceImage = null) => {
    const text = stripCodeFence(raw);
    if (!text) return { error: "内容是空的，先粘贴一段布局内容" };
    const split = splitJsonOutside(text);
    let salvaged = false;
    let data = jsonSlice(split.json || text);
    if (!data && /"bbox"\s*:/.test(text)) {
      data = salvageData(text);
      salvaged = !!data;
    }
    if (!data) {
      if (text.startsWith("{") || text.startsWith("[")) {
        const detail = lastJsonError ? `\n解析器原话：${lastJsonError}` : "";
        return { error: `这段 JSON 解析不了（字符串里带真换行、末尾多逗号、全角引号都会这样）。插件已经自动修过一遍仍失败，请检查引号、逗号或括号${detail}` };
      }
      return { kind: "caption", caption: text, prefix: "", suffix: "" };
    }
    if (salvaged) {
      console.warn("[MOSS YXBOX] 这段 JSON 解析不了，已按 bbox 兜底提取出框；建议检查引号与括号");
    }
    const summaryPalette = readSummaryPalette(data);
    const caption = String(data.summary?.caption ?? data.caption ?? data.high_level_description ?? data.description ?? "");
    if (!Array.isArray(data.items)) {
      // 也认别的写法：summary.items（有些模型把 items 塞在 summary 里）/
      // compositional_deconstruction.elements / elements / boxes
      const alt = data.summary?.items || data.summary?.elements
        || data.compositional_deconstruction?.elements || data.elements || data.boxes;
      if (!Array.isArray(alt)) {
        if (!caption.trim() && !summaryPalette.length) return { error: "没找到 items、整体描述或有效的整体调色板" };
        return { kind: "caption", caption: caption.trim(), summaryPalette, prefix: split.prefix, suffix: split.suffix };
      }
      data.items = alt;
    }
    const space = String(data.bbox_coord_space || "abs").trim().toLowerCase();
    const fmt = String(data.bbox_format || "xyxy").trim().toLowerCase();
    // 草稿如果声明了左下角原点（第一象限），导入时把 y 翻成画布内部的左上原点。
    // 例外：本插件 1.0.3 及更早版本导出的草稿写着 `bbox_origin: bottom-left`，但里面的数字其实是左上原点
    // （当时只有这个标签写错了，数值一直是左上向下）。这种带 `canvas` 包装的老草稿照左上原点读，才不会上下镜像。
    const legacyOwnDraft = !!(data.canvas && data.bbox_origin);
    const bottomLeft = !legacyOwnDraft && /bottom|下/.test(String(data.bbox_origin || "").toLowerCase());
    // 编译后的格式：原点在画布中心、yxyx；其它一律当草稿的左上原点 xyxy 处理
    const compiled = space.includes("centralized") || ["center", "centre", "abs_center", "canvas_center"].includes(space) || fmt === "yxyx";
    const dimensions = layoutDimensions(data);
    // 无尺寸文本按当前画布解码；随 PNG 导入的排版以图片的原始像素为参照。
    const [srcW, srcH] = dimensions ?? (sourceImage?.natW > 0 && sourceImage?.natH > 0
      ? [sourceImage.natW, sourceImage.natH] : [S.width, S.height]);
    // 空草稿也可能有整图色板；不要把一份含错误 bbox 的非空布局当成清空指令。
    if (!data.items.length && (summaryPalette.length || caption.trim())) {
      return { kind: "layout", width: srcW, height: srcH, hasSize: !!dimensions, boxes: [],
        caption, summaryPalette, prefix: split.prefix, suffix: split.suffix };
    }
    const boxes = [];
    for (const item of data.items) {
      if (!item) continue;
      let values = null;
      if (Array.isArray(item.bbox) && item.bbox.length === 4) {
        values = item.bbox.map(Number);
      } else if ([item.x, item.y, item.width ?? item.w, item.height ?? item.h]
        .every((value) => Number.isFinite(Number(value)))) {
        // 草稿写法：左上角 + 宽高
        const x = Number(item.x);
        const y = Number(item.y);
        values = [x, y, x + Number(item.width ?? item.w), y + Number(item.height ?? item.h)];
      }
      if (!values || !values.every(value => Number.isFinite(value) && Math.abs(value) <= 2147483647)) continue;
      let x1;
      let y1;
      let x2;
      let y2;
      if (compiled) {
        const [ymin, xmin, ymax, xmax] = values;
        x1 = xmin + Math.floor(srcW / 2);
        x2 = xmax + Math.floor(srcW / 2);
        y1 = ymin + Math.floor(srcH / 2);
        y2 = ymax + Math.floor(srcH / 2);
        // 文本直接使用中心像素偏移，仅原图恢复保留旧的反向量化兼容。
        const snap = (value, size, target, upper) => {
          if (!sourceImage) return value;
          const base = Math.round(value);
          for (const delta of [0, -1, 1, -2, 2]) {
            const pixel = base + delta;
            const grid = Math.max(0, Math.min(1000, Math.round((pixel / size) * 1000)));
            const scaled = (grid * size) / 1000;
            const mapped = (upper ? Math.ceil(scaled) : Math.floor(scaled)) - Math.floor(size / 2);
            if (mapped === target) return pixel;
          }
          return base;
        };
        x1 = snap(x1, srcW, xmin, false);
        x2 = snap(x2, srcW, xmax, true);
        y1 = snap(y1, srcH, ymin, false);
        y2 = snap(y2, srcH, ymax, true);
      } else {
        [x1, y1, x2, y2] = values;
        if (bottomLeft) {
          // 左下角原点 → 左上角原点
          y1 = srcH - y1;
          y2 = srcH - y2;
        }
      }
      if (x1 > x2) [x1, x2] = [x2, x1];
      if (y1 > y2) [y1, y2] = [y2, y1];
      const w = Math.round(x2 - x1);
      const h = Math.round(y2 - y1);
      if (w < 8 || h < 8) continue;
      // 画布数据里 label 是显示用的编号（"01" / "B1"），真正的类型在 type 里；
      // 模型输出的布局 JSON 反过来是 label 放类型。先认能对上类型的那个。
      const typeRaw = String(item.type || "").trim().toLowerCase();
      const labelRaw = String(item.label || "").trim().toLowerCase();
      const typeKey = LABEL_TO_TYPE[typeRaw] ? typeRaw : labelRaw;
      boxes.push({
        type: LABEL_TO_TYPE[typeKey] || "物体框",
        x: Math.round(x1),
        y: Math.round(y1),
        w,
        h,
        text: textValue(item.text),
        desc: String(item.caption ?? item.desc ?? ""),
        ...readBoxColors(item, data.items === data.boxes),
      });
    }
    if (!boxes.length) return { error: "items 里没有可用的框（bbox 缺失或宽高为 0）" };
    return {
      kind: "layout",
      width: srcW,
      height: srcH,
      hasSize: !!dimensions,
      summaryPalette, caption,
      boxes,
      prefix: split.prefix,
      suffix: split.suffix,
    };
  };

  // 纯自然语言（没有 items）= 只要整体描述：把上一次 JSON 带进来的框和选择一起清掉，
  // 否则从「JSON 提示词」换成「普通提示词」时，画布上会残留上一份的框。
  const clearBoxesForCaption = (caption, summaryPalette) => {
    S.summaryPalette = normalizePalette(summaryPalette);
    if (S.boxes.length) S.boxes = [];
    S.selected.clear();
    writeCaption(caption);
    refreshRows();
    layout();
    commit();
    paint();
    node.graph?.setDirtyCanvas?.(true, true);
    return true;
  };

  const openImport = () => {
    openModal({
      title: "导入布局提示词",
      hint: "支持草稿 JSON、编译后的布局 JSON 或纯描述。" + (state.keepLayoutSize
        ? `当前保留画布 ${S.width}×${S.height}；有宽高时分别换算横纵坐标。`
        : "有有效宽高时按 JSON 还原；没有时使用当前画布解码。"),
      value: "",
      readonly: false,
      buttons: [
        {
          label: "导入",
          on: true,
          run: (area, status, close) => {
            const parsed = parseLayoutText(area.value);
            if (parsed.error) {
              status.textContent = parsed.error;
              return;
            }
            applyParsedLayout(parsed);
            close();
          },
        },
        { label: "关闭", run: (area, status, close) => close() },
      ],
    });
  };

  // ---------------------------------------------------------------- 布局提示词输入口（实时导入）
  const LAYOUT_INPUT_NAME = "布局提示词输入";
  const layoutSlots = () => (node.inputs || []).filter((item) => String(item?.name) === LAYOUT_INPUT_NAME);

  // 旧工作流里这个输入曾经是「控件→自动派生接入点」，新版改成纯接入点后，
  // 加载时可能同时留下「派生的空槽」和「真正的接入点」两个槽位。
  // 优先取已连线的那一个，其次取真正的 socket（派生槽带 widget 标记），最后才退回第一个。
  const layoutSlot = () => {
    const slots = layoutSlots();
    if (!slots.length) return null;
    const linked = slots.find((item) => item.link != null);
    if (linked) return linked;
    return slots.find((item) => !item.widget) || slots[0];
  };

  // 把多余的重复槽位删掉，只留一个有效接入点。
  // 只动「没连线」的重复项；ComfyUI 的 removeInput 会保持其它输入的连线索引不变。
  let layoutSlotCount = -1;
  const normalizeLayoutInputs = () => {
    const slots = layoutSlots();
    if (slots.length === layoutSlotCount) return;
    layoutSlotCount = slots.length;
    if (slots.length < 2) return;
    const keep = layoutSlot();
    let guard = slots.length;
    for (const slot of slots) {
      if (guard-- <= 0) break;
      if (slot === keep || slot.link != null) continue;
      const at = (node.inputs || []).indexOf(slot);
      if (at < 0) continue;
      try {
        if (typeof node.removeInput === "function") node.removeInput(at);
        else node.inputs.splice(at, 1);
      } catch (error) {
        console.warn("[MOSS YXBOX] 清理重复的接入点失败", error);
      }
    }
    layoutSlotCount = layoutSlots().length;
    node.setDirtyCanvas?.(true, true);
    node.graph?.setDirtyCanvas?.(true, true);
  };

  // ---------------------------------------------------------------- 虚拟节点（获取点 / 设置点）
  // Easy-Use 的「设置点」「获取点」是纯前端的中转节点：获取点身上只有一个变量名，
  // 真正的文本在「设置点的输入口」那边。这里顺着变量名把来源找出来再读，
  // 这样不管中间隔了几层中转，画布都能拿到真正的内容。
  const VIRTUAL_GET_RE = /(^|[\s._-])getnode$/i;
  const VIRTUAL_SET_RE = /(^|[\s._-])setnode$/i;
  const typeOfNode = (item) => String(item?.type ?? item?.comfyClass ?? "");
  const isVirtualGet = (item) => !!item && VIRTUAL_GET_RE.test(typeOfNode(item));
  const isVirtualSet = (item) => !!item && VIRTUAL_SET_RE.test(typeOfNode(item));
  const graphOfNode = (item) => item?.graph || node.graph || app.graph || null;
  const virtualVarName = (item) => {
    const widgets = Array.isArray(item?.widgets) ? item.widgets : [];
    const named = widgets.find((child) =>
      /^(constant|常量|变量名|变量|variable|name|key)$/i.test(String(child?.name || "").trim()));
    const pick = named || widgets.find((child) => typeof child?.value === "string");
    return pick ? String(pick.value ?? "").trim() : "";
  };
  // 获取点 → 同名的设置点（Easy-Use 自己实现了 findSetter，优先用它，免得我们猜错）
  const findVirtualSetter = (getter) => {
    const graph = graphOfNode(getter);
    if (!graph) return null;
    if (typeof getter.findSetter === "function") {
      try {
        const found = getter.findSetter(graph);
        if (found) return found;
      } catch (error) {
        console.warn("[MOSS YXBOX] 获取点找设置点失败", error);
      }
    }
    const name = virtualVarName(getter);
    if (!name) return null;
    const pool = graph._nodes || graph.nodes || [];
    return pool.find((other) =>
      other !== getter && isVirtualSet(other) && virtualVarName(other) === name) || null;
  };
  // 节点第一个接着线的输入口，来自哪个节点
  const linkedOriginNode = (item) => {
    const graph = graphOfNode(item);
    const inputs = Array.isArray(item?.inputs) ? item.inputs : [];
    const input = inputs.find((slot) => slot && slot.link != null);
    if (!graph || !input) return null;
    const raw = input.link;
    const id = typeof raw === "object" && raw ? (raw.origin_id ?? raw.originId) : graph.links?.[raw]?.origin_id;
    if (id == null) return null;
    return graph.getNodeById?.(id)
      || (graph._nodes || graph.nodes || []).find((other) => Number(other?.id) === Number(id))
      || null;
  };
  // 把「接口直接连的那个节点」换成「真正存着文本的节点」（最多追 4 层，防打转）
  const resolveTextOrigin = (connected, outputSlot = null) => {
    let current = connected;
    const seen = new Set();
    for (let hop = 0; hop < 4 && current; hop += 1) {
      if (seen.has(current)) break;
      seen.add(current);
      if (isVirtualGet(current)) {
        const setter = findVirtualSetter(current);
        if (!setter) return { origin: current, reason: "get-without-setter" };
        current = setter;
        continue;
      }
      if (isVirtualSet(current)) {
        outputSlot = linkOrigin(current.inputs?.find(input => input?.link != null))?.slot ?? null;
        const source = linkedOriginNode(current);
        if (!source) return { origin: current, reason: "set-without-source" };
        current = source;
        continue;
      }
      return { origin: current, outputSlot, reason: "" };
    }
    return { origin: current, reason: connected ? "" : "no-origin" };
  };
  // 读不到 / 解析不了时的说明：同一个理由只提示一次，别每 120ms 弹一遍
  let lastLayoutNote = "";
  const noteLayout = (message) => {
    const text = String(message || "");
    if (text === lastLayoutNote) return;
    lastLayoutNote = text;
    if (!text) return;
    try {
      (state.showToast || showToast)(`布局提示词输入：${text}`);
    } catch (_error) {
      // toast 还没建完也无所谓，控制台里还有 warn
    }
  };
  const layoutNoteForReason = () => {
    if (lastTextOrigin.reason === "get-without-setter") {
      return "接口接的是「获取点」，但工作流里没有同名的「设置点」，读不到文本";
    }
    if (lastTextOrigin.reason === "set-without-source") {
      return "接口接的是「设置点」，但它的输入口没接线，读不到文本";
    }
    if (lastTextOrigin.reason === "no-origin") return "接口的连线找不到来源节点，读不到文本";
    return "读不到上游文本（那个节点身上没有文本，也没有这一轮的文本输出）";
  };

  // 取上游文本：优先读上游节点自己的文本控件（边打字边变，最实时），
  // 读不到再退到执行结果里的 STRING 输出（比如某个节点算出来的文本）
  const upstreamLayoutText = () => {
    const slot = layoutSlot();
    if (!slot || slot.link == null) return null;
    const originId = linkOriginId(slot);
    if (originId == null) return null;
    const connected = (node.graph || app.graph)?.getNodeById?.(originId) || null;
    // 中间隔着「获取点 / 设置点」时，先把来源换成真正存文本的那个节点
    const resolved = resolveTextOrigin(connected, linkOrigin(slot)?.slot);
    const origin = resolved.origin || connected;
    const textOriginId = Number(origin?.id ?? originId);
    lastTextOrigin = {
      reason: resolved.reason || "",
      label: String(origin?.title || origin?.type || ""),
      type: typeOfNode(origin),
    };
    const isTextWidget = (item) => {
      const type = String(item?.type || "").toLowerCase();
      if (["number", "toggle", "combo", "button", "slider"].includes(type)) return false;
      if (typeof item?.value !== "string") return false;
      if (HIDDEN_WIDGETS.has(String(item.name || ""))) return false; // 内部数据（画布数据）不能当提示词读
      return !item.name?.match(/^(image|图像|图片|filename|mask|遮罩)$/i);
    };
    const readOutputValue = (keys) => {
      const pools = [];
      const live = app.nodeOutputs?.[textOriginId];
      if (live && typeof live === "object") pools.push(live);
      if (origin?.outputs && typeof origin.outputs === "object") pools.push(origin.outputs);
      for (const pool of pools) {
        for (const key of keys) {
          const raw = pool[key];
          const value = Array.isArray(raw) ? raw[0] : raw;
          if (typeof value === "string" && value.trim()) return value;
        }
      }
      return null;
    };
    // 串联时读取真正接出的文本，内部画布始终有宽高，不能用它冒充无尺寸的布局提示词。
    // 只在上游已提交内容改变时编译，避免每 120ms 重编大布局。
    if (origin?.__yxbox?.compileLayoutText && origin !== node) {
      const data = origin.widgets?.find(w => w.name === "画布数据")?.value;
      const caption = origin.widgets?.find(w => w.name === "整体描述" || w.name === "画面描述")?.value;
      const draft = resolved.outputSlot === 6;
      const cached = state.upstreamLayoutCache;
      if (cached?.id === textOriginId && cached.data === data && cached.caption === caption && cached.draft === draft) return cached.text;
      const text = origin.__yxbox.compileLayoutText(draft);
      state.upstreamLayoutCache = { id: textOriginId, data, caption, draft, text };
      return text;
    }
    // 不带前端实例的旧节点才退到内部画布。
    const canvasWidget = (origin?.widgets || []).find((item) =>
      String(item?.name || "") === "画布数据" && typeof item?.value === "string" && item.value.trim());
    if (canvasWidget) {
      const canvasData = jsonSlice(canvasWidget.value);
      if (Array.isArray(canvasData?.boxes) && (canvasData.boxes.length || readSummaryPalette(canvasData).length)) {
        const captionOfOrigin = (origin?.widgets || []).find((item) =>
          ["整体描述", "画面描述"].includes(item?.name) && typeof item?.value === "string");
        if (captionOfOrigin && captionOfOrigin.value.trim() && !canvasData.caption) {
          canvasData.caption = captionOfOrigin.value;
        }
        if (resolved.outputSlot !== 6 && !canvasData.exportLayoutSize) {
          delete canvasData.width;
          delete canvasData.height;
        }
        canvasData.bbox_coord_space = "abs";
        canvasData.bbox_format = "xyxy";
        delete canvasData.bgs; // 背景图属于各自节点，不搬过来
        delete canvasData.layoutInputStamp;
        delete canvasData.keepLayoutSize;
        return JSON.stringify(canvasData);
      }
    }
    // 1) 上游真正的「布局提示词」输出（本插件节点之间串联走的就是这条，
    //    拿到的就是编译好、类型完整的布局 JSON）
    const layoutOut = readOutputValue(
      ["布局提示词", "布局提示词输出", "layout_prompt", "layoutPrompt", "layout"]);
    if (layoutOut != null) return layoutOut;

    // 输出展示节点的控件可能还停在上轮。AI 节点上的规则文本不是它的输出。
    if (typeOfNode(origin) === "ImageCaptionNode") return readOutputValue(["caption_text", "text"]);
    if (typeOfNode(origin) === "easy showAnything") {
      const output = readOutputValue(["text"]);
      if (output != null) return output;
    }
    const widgetsOfOrigin = (origin?.widgets || []).filter(isTextWidget);
    // 2) 像布局 JSON 的文本优先（本插件节点自己那个「布局提示词输入」里可能是上一手的 JSON）
    const looksLayout = (item) => {
      const text = String(item.value || "");
      return text.includes('"bbox"') && (text.includes('"items"') || text.includes('"bboxes"'));
    };
    const layoutWidget = widgetsOfOrigin.find(looksLayout);
    if (layoutWidget) return layoutWidget.value;
    // 3) 再按名字认文本框 / 提示词 / 描述
    const preferred = widgetsOfOrigin.find((item) =>
      /^(text|string|prompt|value|文本|文字|描述|提示词)$/i.test(String(item.name || "").trim()));
    if (preferred) return preferred.value;
    if (widgetsOfOrigin.length) {
      // 没有明确名字就取最长的那条（空字符串也照原样返回：清空＝没有内容）
      return widgetsOfOrigin.reduce((best, item) =>
        (String(item.value).length > String(best.value).length ? item : best)).value;
    }
    // 4) 最后退回执行结果里的纯文本输出
    // 有些节点（比如「展示任何」）的文本输出就叫 output / anything，这里一并兜住
    return readOutputValue(["text", "string", "STRING", "output", "anything", "value"]);
  };

  const applyLayoutText = (text, bg = null, fromImage = !!bg) => {
    const parsed = parseLayoutText(text, bg);
    if (parsed.error) {
      console.warn("[MOSS YXBOX] 布局提示词导入失败：", parsed.error);
      return false;
    }
    return applyParsedLayout(parsed, bg, fromImage);
  };

  // 手动与接口导入只走这一条路径；PNG 的画布已由原图联动确定，不应用文本开关。
  const applyParsedLayout = (parsed, bg = null, fromImage = false) => {
    if (parsed.kind === "caption") {
      // 上游换成普通自然语言提示词：只留整体描述，把上一份 JSON 的框清掉；
      // 前后缀也一并清空，免得留下上一份 JSON 的尾巴
      setSideProse(parsed.prefix, parsed.suffix);
      clearBoxesForCaption(parsed.caption, parsed.summaryPalette);
      return true;
    }
    const srcW = Math.max(1, Number(parsed.width) || S.width);
    const srcH = Math.max(1, Number(parsed.height) || S.height);
    if (!fromImage && parsed.hasSize && !state.keepLayoutSize) {
      if (lastSnap && wMode?.value !== MODE_CUSTOM) {
        lastSnap = { ...captureSnapshot(), restoreSizeMode: true };
      }
      if (wMode) wMode.value = MODE_CUSTOM;
      applyCanvasSize(srcW, srcH, false);
      syncSizeWidgets(); // 同尺寸也需要同步自定义宽高，不能留下旧参数。
    }
    const rect = bg?.image
      ? fittedImageRect(bg.image, bg.x, bg.y, bg.w, bg.h, wFit?.value)
      : { x: 0, y: 0, w: S.width, h: S.height };
    const sx = rect.w / srcW;
    const sy = rect.h / srcH;
    let overflow = 0;
    const boxes = parsed.boxes.map((box) => {
      const left = Math.round(rect.x + box.x * sx);
      const top = Math.round(rect.y + box.y * sy);
      const x = clamp(left, 0, Math.max(0, S.width - 8));
      const y = clamp(top, 0, Math.max(0, S.height - 8));
      if (box.x < 0 || box.y < 0 || box.x + box.w > srcW || box.y + box.h > srcH) overflow++;
      const w = clamp(Math.round(box.w * sx) + Math.min(0, left), 8, S.width - x);
      const h = clamp(Math.round(box.h * sy) + Math.min(0, top), 8, S.height - y);
      return { ...box, x, y, w, h };
    });
    S.summaryPalette = normalizePalette(parsed.summaryPalette);
    // 文本导入与本轮后端输出一致，空描述也要替换旧值；PNG 仍沿用原来的兼容逻辑。
    if (!fromImage || parsed.caption || !boxes.length) writeCaption(parsed.caption);
    // items 是「从背景到前景」，列表越靠上越上层，所以倒过来放
    S.boxes = boxes.reverse().map((box) => ({
      type: box.type,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      text: box.text,
      desc: box.desc,
      displayColor: box.displayColor,
      palette: box.palette.slice(),
      hidden: false,
      lock: emptyLocks(),
    }));
    S.selected.clear();
    setSideProse(parsed.prefix, parsed.suffix);
    applySideHeights();
    refreshRows();
    layout();
    commit();
    paint();
    node.graph?.setDirtyCanvas?.(true, true);
    if (overflow && !fromImage) {
      showToast(`${overflow} 个框越界，已限制在画布内。` + (parsed.hasSize ? "" : "未提供有效宽高，请核对当前尺寸。"));
    }
    return true;
  };

  // 上游文本被清空 → 画布回到「什么都没画」的初始状态（框、选择、描述一起清掉）
  const clearFromSocket = () => {
    if (!S.boxes.length && !S.summaryPalette.length && !readCaption().trim()
      && !String(state.prefix || "").trim() && !String(state.suffix || "").trim()) return;
    S.summaryPalette = [];
    S.boxes = [];
    S.selected.clear();
    writeCaption("");
    // 上游文本被清空：前置 / 后置也一起清掉，不留下上一份内容的残渣
    setSideProse("", "");
    refreshRows();
    layout();
    commit();
    paint();
    node.graph?.setDirtyCanvas?.(true, true);
  };

  // 和 nodes.py 的 _layout_stamp 一致。只保存文本的变更标记，不复制整份上游提示词。
  const layoutStamp = text => {
    const bytes = new TextEncoder().encode(text.replace(/\r\n?/g, "\n").trim());
    let hash = 2166136261;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
    return `${bytes.length}:${hash}`;
  };
  let lastLayoutText = null;
  let lastLayoutOk = false;
  let lastLayoutTry = 0;
  // 这里记「上一次看到的是不是真有内容」：只有「本来是文本、后来被清空」才清画布。
  // 上游刚接上还没跑、或者上游节点报错没产出文本时读到的也是空串，
  // 那时候绝不能把用户自己画的框清掉（否则一点运行画布就空了、输出也跟着空）。
  let lastLayoutHadText = false;
  // 最近一次读文本时的来源信息（读不到 / 解析不了时用来提示到底卡在哪）
  let lastTextOrigin = { reason: "", label: "", type: "" };
  const syncLayoutSocket = (executedText = null) => {
    // 连接变化和 executed 事件也会直接调用这里；编辑结束后下一轮自动同步。
    if (state.disposed || state.editorOpen || state.cancelPalette) return;
    // 先清掉旧工作流留下的重复槽位，保证下面拿到的是真正接着线的那一个
    normalizeLayoutInputs();
    const slot = layoutSlot();
    if (!slot || slot.link == null) {
      lastLayoutText = null;
      lastLayoutOk = false;
      lastLayoutHadText = false;
      state.upstreamLayoutCache = null;
      lastTextOrigin = { reason: "", label: "", type: "" };
      noteLayout("");
      return;
    }
    const pending = state.pendingLayoutSync;
    state.pendingLayoutSync = null;
    const text = executedText ?? (pending && pending.previous === state.layoutInputStamp ? pending.text : upstreamLayoutText());
    if (text == null) {
      noteLayout(layoutNoteForReason());
      return;
    }
    noteLayout("");
    if (text === lastLayoutText) {
      // 上一次没导入成功就过一会儿再试，成功了就不重复干活
      if (lastLayoutOk || Date.now() - lastLayoutTry < 1200) return;
    }
    lastLayoutTry = Date.now();
    const stamp = layoutStamp(text);
    if (state.adoptLayoutInput || stamp === state.layoutInputStamp) {
      state.adoptLayoutInput = false;
      lastLayoutText = text;
      lastLayoutOk = true;
      lastLayoutHadText = !!text.trim();
      if (state.layoutInputStamp !== stamp) {
        state.layoutInputStamp = stamp;
        if (wData) wData.value = serialize();
      }
      return;
    }
    if (!text.trim()) {
      // 执行中读到的空串不算数：上游这一轮可能还没产出文本，
      // 这时候清画布会把上一轮导进来的框和用户手画的框一起清掉。
      if (state.executing) return;
      const wasText = lastLayoutHadText;
      lastLayoutText = text;
      lastLayoutOk = true;
      lastLayoutHadText = false;
      state.layoutInputStamp = stamp;
      if (wasText) clearFromSocket();
      if (wData) wData.value = serialize();
      return;
    }
    lastLayoutHadText = true;
    lastLayoutText = text;
    const previousStamp = state.layoutInputStamp;
    state.layoutInputStamp = stamp;
    lastLayoutOk = applyLayoutText(text);
    if (!lastLayoutOk) {
      state.layoutInputStamp = previousStamp;
      noteLayout(lastTextOrigin.reason
        ? layoutNoteForReason()
        : `读到「${lastTextOrigin.label || "上游"}」的内容，但不是能识别的布局或描述`);
    }
  };

  // 上游一执行完就立刻再同步一次：同一轮里本节点可能先跑（于是读到上游上一轮的
  // 文本），等上游的 executed 事件到了再导一次，画布就不用等到下一个 120ms 才更新。
  const socketOriginId = () => {
    const slot = layoutSlot();
    return slot && slot.link != null ? linkOriginId(slot) : null;
  };
  const onUpstreamExecuted = (event) => {
    try {
      if (!node.graph) return;
      const origin = socketOriginId();
      if (origin == null) return;
      const detail = event?.detail || {};
      const ids = [detail.node, detail.display_node]
        .filter((id) => id != null)
        .map((id) => String(id));
      // 中间隔着获取点 / 设置点时，真正执行的是被转接的那个节点，所以两边都认
      const connected = (node.graph || app.graph)?.getNodeById?.(origin) || null;
      const realOrigin = resolveTextOrigin(connected)?.origin?.id ?? null;
      const looks = ids.includes(String(origin))
        || (realOrigin != null && ids.includes(String(realOrigin)));
      if (!looks) return;
      const value = detail.output?.text;
      const fresh = Array.isArray(value) ? value[0] : value;
      if (typeof fresh === "string" && fresh.trim()) state.adoptLayoutInput = false;
      syncLayoutSocket(typeof fresh === "string" && fresh.trim() ? fresh : null);
    } catch (error) {
      console.warn("[MOSS YXBOX] 上游执行后同步布局失败", error);
    }
  };
  const onExecutionState = (event) => {
    state.executing = Boolean(event?.detail);
  };
  const socketEvents = app.api || window.comfyAPI?.api?.api || null;
  const onExecutionEnd = () => { state.executing = false; };
  socketEvents?.addEventListener?.("executed", onUpstreamExecuted);
  socketEvents?.addEventListener?.("executing", onExecutionState);
  socketEvents?.addEventListener?.("execution_interrupted", onExecutionEnd);
  socketEvents?.addEventListener?.("execution_error", onExecutionEnd);

  // ---------------------------------------------------------------- 预设（保存 / 管理 / 加载）
  const PRESET_KEY = "moss-yxbox-presets-v1";
  const presetUID = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  // ---- 用户数据存档（预设）：优先写 <ComfyUI>/user/default/moss_yxbox/presets.json
  // 浏览器 localStorage 只当镜像与兜底：换端口、换浏览器、清缓存、更新插件都不会丢预设。
  const STORE_URL = (name) => `/moss_yxbox/store/${name}`;
  const storeCache = { presets: null };
  let storeDirPath = "";
  let presetPutTimer = 0;
  let presetStorePromise = null;
  let presetStoreLoaded = false;
  let presetStoreDirty = false;
  const serverStoreGet = async (name, strict = false) => {
    try {
      const api = app.api || globalThis.api;
      const res = api?.fetchApi ? await api.fetchApi(STORE_URL(name), { cache: "no-store" }) : await fetch(STORE_URL(name), { cache: "no-store" });
      if (!res.ok) throw new Error(`${name}：HTTP ${res.status}`);
      const body = await res.json();
      if (body && body.ok) {
        if (body.dir) {
          storeDirPath = String(body.dir);
          state.storeDir = storeDirPath;
        }
        return body.data ?? null;
      }
      throw new Error(`${name}：存档响应无效`);
    } catch (error) {
      if (strict) throw error;
    }
    return undefined; // 读取失败不能当成“首次使用、没有存档”。
  };
  const serverStorePut = async (name, data) => {
    try {
      const api = app.api || globalThis.api;
      const init = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data }),
      };
      const res = api?.fetchApi ? await api.fetchApi(STORE_URL(name), init) : await fetch(STORE_URL(name), init);
      return res.ok && (await res.json()).ok === true;
    } catch (_error) {
      return false;
    }
  };
  // 读某一类存档（设置页的导出/备份用；直接走后端接口，不读内存缓存）
  const storeCacheGet = (name) => serverStoreGet(name, true);
  const queuePresetPut = () => {
    if (presetPutTimer) clearTimeout(presetPutTimer);
    presetPutTimer = setTimeout(() => {
      presetPutTimer = 0;
      if (presetStoreLoaded && storeCache.presets) serverStorePut("presets", storeCache.presets);
    }, 250);
  };
  const readStoreFromLocal = () => {
    try {
      const raw = window.localStorage?.getItem(PRESET_KEY);
      const data = raw ? JSON.parse(raw) : null;
      if (data && Array.isArray(data.folders) && Array.isArray(data.items)) {
        return { version: 1, folders: data.folders, items: data.items };
      }
    } catch (_error) {
      // 存储坏了就当没有
    }
    return { version: 1, folders: [], items: [] };
  };
  const readStore = () => {
    const cached = storeCache.presets;
    if (cached && Array.isArray(cached.folders) && Array.isArray(cached.items)) return cached;
    return readStoreFromLocal();
  };
  const writeStore = (store) => {
    storeCache.presets = store;
    presetStoreDirty = true;
    try {
      window.localStorage?.setItem(PRESET_KEY, JSON.stringify(store));
    } catch (error) {
      console.error("[MOSS YXBOX] 保存预设失败（浏览器本地），已改走用户目录", error);
    }
    queuePresetPut();
    return true;
  };
  // 首次加载：把用户目录里的预设读进内存；如果那边还是空的，就把浏览器里的旧预设迁过去
  const loadPresetStore = () => {
    if (presetStorePromise) return presetStorePromise;
    presetStorePromise = (async () => {
      const remote = await serverStoreGet("presets");
      if (remote === undefined) {
        if (!storeCache.presets) storeCache.presets = readStoreFromLocal();
        return storeCache.presets;
      }
      presetStoreLoaded = true;
      if (presetStoreDirty && storeCache.presets) {
        await serverStorePut("presets", storeCache.presets);
        presetStoreDirty = false;
        return storeCache.presets;
      }
      if (remote && Array.isArray(remote.folders) && Array.isArray(remote.items)) {
        storeCache.presets = { version: 1, folders: remote.folders, items: remote.items };
        try {
          window.localStorage?.setItem(PRESET_KEY, JSON.stringify(storeCache.presets));
        } catch (_error) {
          // 镜像失败无所谓，用户目录才是准的
        }
        return storeCache.presets;
      }
      const local = readStoreFromLocal();
      if (local.items.length || local.folders.length) {
        storeCache.presets = local;
        const ok = remote === null && await serverStorePut("presets", local);
        if (ok) presetStoreDirty = false;
        if (ok) {
          const tip = `已把 ${local.items.length} 个旧预设迁移到用户目录`;
          if (state.showToast) state.showToast(tip);
        }
      }
      if (!storeCache.presets) storeCache.presets = local;
      return storeCache.presets;
    })();
    return presetStorePromise;
  };
  const nextPresetName = (store) => {
    const used = new Set((store.items || []).map((item) => String(item.name)));
    let index = 1;
    while (used.has(String(index))) index += 1;
    return String(index);
  };
  // 抓一份当前节点的完整状态（参数 + 画布 + 背景图信息 + 整体描述）
  const capturePreset = (withImages) => {
    const widgets = {};
    for (const item of node.widgets || []) {
      if (!item || item.name === "画布数据") continue;
      const value = item.value;
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        widgets[item.name] = value;
      }
    }
    let canvas = { boxes: [], bgs: [] };
    try {
      canvas = JSON.parse(serialize(false)); // 载入预设不切换当前节点的显示档位
    } catch (_error) {
      canvas = { boxes: [], bgs: [] };
    }
    if (!withImages) {
      for (const bg of canvas.bgs || []) delete bg.url;
    }
    // 原图那一行是「导入原图」接口进来的，预设里不存（换台机器/换图会过期）
    canvas.bgs = (canvas.bgs || []).filter((bg) => bg.kind !== SOURCE_KIND);
    return { widgets, canvas, desc: readCaption() };
  };
  const applyPreset = async (preset, status) => {
    if (!preset) return;
    const data = preset.data || {};
    // 先把「画布尺寸来源」的选项按当前接进来的图重新列一遍：
    // 预设里存的那一档在当前节点不存在时，不能静默被改成「自定义尺寸」。
    normalizeSizeMode();
    syncSizeModeOptions();
    for (const [name, value] of Object.entries(data.widgets || {})) {
      const target = widget(name);
      if (!target) continue;
      target.value = value;
      try {
        target.callback?.(value, target, null, true);
      } catch (error) {
        console.error("[MOSS YXBOX] 应用预设参数出错", name, error);
      }
    }
    restoreCanvas(data.canvas || { boxes: [], bgs: [] });
    let failed = 0;
    if (preset.withImages && Array.isArray(data.canvas?.bgs)) {
      for (const info of data.canvas.bgs) {
        const url = typeof info?.url === "string" ? info.url : "";
        if (!url) continue;
        const slot = Number.isFinite(Number(info.slot)) ? Number(info.slot) : 0;
        const bg = ensureBgEntry(slot);
        const image = await loadImage(url);
        if (!image) {
          failed += 1;
          continue;
        }
        bg.image = image;
        bg.url = url;
        bg.natW = image.naturalWidth || image.width || 0;
        bg.natH = image.naturalHeight || image.height || 0;
      }
    }
    syncAspectOptions();
    refreshRows();
    refreshInfo();
    layout();
    commit();
    fitNode();
    if (status) {
      status.textContent = failed
        ? `已载入预设，但有 ${failed} 张背景图加载失败（文件可能已移动或改名），其余设置不受影响`
        : "已载入预设";
    }
  };
  const askText = (message, fallback) => {
    try {
      const value = window.prompt(message, fallback ?? "");
      if (value == null) return null;
      return String(value).trim();
    } catch (_error) {
      return null;
    }
  };

  // 通用弹窗：内容自己往里塞
  const openDialog = ({ title, hint, build }) => {
    if (state.cancelPalette && !state.cancelPalette.canSwitch()) return;
    if (state.editorOpen) return showToast("请先在提示词编辑库中应用或取消改动，再操作预设");
    closeModal();
    const overlay = el("div", "yx-modal");
    const card = el("div", "yx-card");
    const stop = (event) => event.stopPropagation();
    for (const type of ["pointerdown", "mousedown", "wheel", "dblclick", "contextmenu", "keydown"]) {
      overlay.addEventListener(type, stop, type === "wheel" ? { passive: true } : undefined);
    }
    overlay.addEventListener("pointerdown", (event) => {
      if (event.target === overlay) closeModal();
    });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeModal();
      }
    });
    card.appendChild(el("h3", null, title));
    if (hint) card.appendChild(el("p", null, hint));
    const status = el("div", "yx-status");
    const api = { card, status, close: closeModal };
    build(card, api);
    card.appendChild(status);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    state.modal = overlay;
    return api;
  };

  const openSavePreset = () => {
    const store = readStore();
    const autoName = nextPresetName(store);
    openDialog({
      title: "保存节点预设",
      hint: "会保存这个节点的全部参数、画布尺寸、所有框（含文字、描述、框色、调色板、锁）、背景图的位置尺寸、整体描述和整体调色板。"
        + `名称留空就自动命名为 ${autoName}。`,
      build: (card, api) => {
        const row = el("div", "yx-form");
        row.appendChild(el("span", "yx-form-label", "预设名称"));
        const input = el("input", "yx-input");
        input.type = "text";
        input.placeholder = `留空 = ${autoName}`;
        row.appendChild(input);
        card.appendChild(row);

        const checkRow = el("label", "yx-check-row");
        const check = el("input", "yx-check");
        check.type = "checkbox";
        check.checked = false;
        checkRow.appendChild(check);
        checkRow.appendChild(el("span", null, "同时保存背景图地址"));
        card.appendChild(checkRow);
        card.appendChild(el("p", null, "只记录地址，不复制图片文件；预设不包含「原图」行。文件被移走或删除时会提示。"));

        const folderRow = el("div", "yx-form");
        folderRow.appendChild(el("span", "yx-form-label", "存到文件夹"));
        const select = el("select", "yx-select");
        const rootOption = el("option", null, "根目录");
        rootOption.value = "";
        select.appendChild(rootOption);
        for (const folder of store.folders) {
          const option = el("option", null, presetPathName(store, folder.id));
          option.value = folder.id;
          select.appendChild(option);
        }
        folderRow.appendChild(select);
        card.appendChild(folderRow);

        const actions = el("div", "yx-actions");
        const ok = el("button", "yx-chip yx-on", "保存");
        ok.type = "button";
        ok.addEventListener("click", () => {
          const name = input.value.trim() || nextPresetName(store);
          const duplicate = store.items.some((item) => item.name === name && (item.folder || null) === (select.value || null));
          if (duplicate) {
            api.status.textContent = "同名预设已存在，请换个名字";
            return;
          }
          const maxOrder = store.items.reduce((acc, item) => Math.max(acc, Number(item.order) || 0), 0);
          store.items.push({
            id: presetUID(),
            name,
            folder: select.value || null,
            created: Date.now(),
            updated: Date.now(),
            order: maxOrder + 1,
            withImages: check.checked,
            data: capturePreset(check.checked),
          });
          if (!writeStore(store)) {
            api.status.textContent = "浏览器拒绝写入本地存储，保存失败";
            return;
          }
          api.close();
        });
        const cancel = el("button", "yx-chip", "取消");
        cancel.type = "button";
        cancel.addEventListener("click", () => api.close());
        actions.appendChild(cancel);
        actions.appendChild(ok);
        card.appendChild(actions);
        input.focus();
      },
    });
  };

  const presetPathName = (store, folderId) => {
    const chain = [];
    let current = folderId;
    let guard = 0;
    while (current && guard < 6) {
      const folder = store.folders.find((item) => item.id === current);
      if (!folder) break;
      chain.unshift(folder.name);
      current = folder.parent || null;
      guard += 1;
    }
    return chain.join(" / ") || "根目录";
  };

  const openPresetManager = () => {
    const store = readStore();
    const view = {
      folder: null,
      selected: new Set(),
      multi: false,
      sort: "custom",
      desc: false,
      cols: 3,
      query: "",
    };
    const foldersOf = (parent) => store.folders.filter((folder) => (folder.parent || null) === parent);
    const itemsOf = (folder) => store.items.filter((item) => (item.folder || null) === folder);
    const chainOf = (folderId) => {
      const chain = [];
      let current = folderId;
      let guard = 0;
      while (current && guard < 6) {
        const folder = store.folders.find((item) => item.id === current);
        if (!folder) break;
        chain.unshift(folder);
        current = folder.parent || null;
        guard += 1;
      }
      return chain;
    };
    const sorted = (list) => {
      const items = [...list];
      if (view.sort === "name") items.sort((a, b) => String(a.name).localeCompare(String(b.name), "zh-Hans-CN"));
      else if (view.sort === "created") items.sort((a, b) => (Number(a.created) || 0) - (Number(b.created) || 0));
      else items.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
      if (view.desc) items.reverse();
      return items;
    };
    const visibleItems = () => {
      const keyword = view.query.trim().toLowerCase();
      const list = itemsOf(view.folder);
      if (!keyword) return sorted(list);
      return sorted(list.filter((item) => String(item.name).toLowerCase().includes(keyword)));
    };

    openDialog({
      title: "管理与加载节点预设",
      hint: "文件夹最多 3 级；预设可单选 / 多选，可改名、移动、排序、搜索、删除（删除需二次确认）。",
      build: (card, api) => {
        // ---- 工具条
        const tools = el("div", "yx-tools");
        const search = el("input", "yx-input");
        search.type = "search";
        search.placeholder = "搜索预设名称";
        search.value = view.query;
        search.addEventListener("input", () => {
          view.query = search.value;
          render();
        });
        tools.appendChild(search);

        const sortSelect = el("select", "yx-select");
        for (const [value, label] of [["custom", "自定义顺序"], ["name", "按名称"], ["created", "按创建时间"]]) {
          const option = el("option", null, label);
          option.value = value;
          if (view.sort === value) option.selected = true;
          sortSelect.appendChild(option);
        }
        sortSelect.addEventListener("change", () => {
          view.sort = sortSelect.value;
          render();
        });
        tools.appendChild(sortSelect);

        const orderBtn = el("button", "yx-chip", "升序");
        orderBtn.type = "button";
        orderBtn.addEventListener("click", () => {
          view.desc = !view.desc;
          orderBtn.textContent = view.desc ? "降序" : "升序";
          render();
        });
        tools.appendChild(orderBtn);

        const colsSelect = el("select", "yx-select");
        for (const value of [2, 3, 4, 5]) {
          const option = el("option", null, `每行 ${value} 个`);
          option.value = String(value);
          if (view.cols === value) option.selected = true;
          colsSelect.appendChild(option);
        }
        colsSelect.addEventListener("change", () => {
          view.cols = Number(colsSelect.value) || 3;
          render();
        });
        tools.appendChild(colsSelect);

        card.appendChild(tools);

        const tools2 = el("div", "yx-tools");
        const multiBtn = el("button", "yx-chip", "多选：关");
        multiBtn.type = "button";
        multiBtn.addEventListener("click", () => {
          view.multi = !view.multi;
          if (!view.multi && view.selected.size > 1) view.selected.clear();
          multiBtn.textContent = `多选：${view.multi ? "开" : "关"}`;
          multiBtn.classList.toggle("yx-on", view.multi);
          render();
        });
        tools2.appendChild(multiBtn);

        const allBtn = el("button", "yx-chip", "全选");
        allBtn.type = "button";
        allBtn.addEventListener("click", () => {
          const items = visibleItems();
          const all = items.every((item) => view.selected.has(item.id));
          if (all) view.selected.clear();
          else items.forEach((item) => view.selected.add(item.id));
          render();
        });
        tools2.appendChild(allBtn);

        const newFolderBtn = el("button", "yx-chip", "新建文件夹");
        newFolderBtn.type = "button";
        newFolderBtn.addEventListener("click", () => {
          const depth = chainOf(view.folder).length;
          if (depth >= 3) {
            api.status.textContent = "最多只能建 3 级文件夹";
            return;
          }
          const name = askText("新文件夹名称", "新文件夹");
          if (!name) return;
          store.folders.push({ id: presetUID(), name, parent: view.folder || null });
          writeStore(store);
          render();
        });
        tools2.appendChild(newFolderBtn);

        const loadBtn = el("button", "yx-chip yx-on", "加载选中");
        loadBtn.type = "button";
        loadBtn.addEventListener("click", async () => {
          const chosen = store.items.filter((item) => view.selected.has(item.id));
          if (!chosen.length) {
            api.status.textContent = "先在下面选中一个预设";
            return;
          }
          if (chosen.length > 1) {
            api.status.textContent = "一次只能加载一个预设";
            return;
          }
          await applyPreset(chosen[0], api.status);
          api.close();
        });
        tools2.appendChild(loadBtn);

        const renameBtn = el("button", "yx-chip", "重命名");
        renameBtn.type = "button";
        renameBtn.addEventListener("click", () => {
          const chosen = store.items.filter((item) => view.selected.has(item.id));
          if (chosen.length !== 1) {
            api.status.textContent = "重命名请只选一个预设";
            return;
          }
          const name = askText("预设新名称", chosen[0].name);
          if (!name) return;
          chosen[0].name = name;
          chosen[0].updated = Date.now();
          writeStore(store);
          render();
        });
        tools2.appendChild(renameBtn);

        const moveBtn = el("button", "yx-chip", "移动到");
        moveBtn.type = "button";
        moveBtn.addEventListener("click", () => {
          const chosen = store.items.filter((item) => view.selected.has(item.id));
          if (!chosen.length) {
            api.status.textContent = "先选中要移动的预设";
            return;
          }
          const options = store.folders.map((folder, index) => `${index + 1} = ${presetPathName(store, folder.id)}`);
          const answer = askText(`输入目标文件夹序号（0 = 根目录）\n${options.join("\n")}`, "0");
          if (answer == null) return;
          const number = Number(answer);
          if (!Number.isFinite(number) || number < 0 || number > store.folders.length) {
            api.status.textContent = "序号不对";
            return;
          }
          const folderId = number === 0 ? null : store.folders[number - 1].id;
          for (const item of chosen) {
            item.folder = folderId;
            item.updated = Date.now();
          }
          writeStore(store);
          render();
        });
        tools2.appendChild(moveBtn);

        const moveStep = (delta) => {
          if (view.sort !== "custom") {
            api.status.textContent = "先切到「自定义顺序」才能手动调整顺序";
            return;
          }
          const chosen = store.items.filter((item) => view.selected.has(item.id));
          if (chosen.length !== 1) {
            api.status.textContent = "排序请只选一个预设";
            return;
          }
          const list = sorted(itemsOf(view.folder));
          const index = list.indexOf(chosen[0]);
          const target = index + delta;
          if (index < 0 || target < 0 || target >= list.length) return;
          const other = list[target];
          const a = Number(chosen[0].order) || 0;
          const b = Number(other.order) || 0;
          chosen[0].order = b;
          other.order = a;
          writeStore(store);
          render();
        };
        const upBtn = el("button", "yx-chip", "上移");
        upBtn.type = "button";
        upBtn.addEventListener("click", () => moveStep(-1));
        tools2.appendChild(upBtn);
        const downBtn = el("button", "yx-chip", "下移");
        downBtn.type = "button";
        downBtn.addEventListener("click", () => moveStep(1));
        tools2.appendChild(downBtn);

        const deleteBtn = el("button", "yx-chip", "删除");
        deleteBtn.type = "button";
        deleteBtn.addEventListener("click", () => {
          const chosen = store.items.filter((item) => view.selected.has(item.id));
          if (!chosen.length) {
            api.status.textContent = "先选中要删除的预设";
            return;
          }
          const ask = `确定删除 ${chosen.length} 个预设？此操作不可撤销。`;
          if (typeof window.confirm === "function" && !window.confirm(ask)) return;
          if (typeof window.confirm === "function" && !window.confirm("再确认一次：真的要删除吗？")) return;
          const ids = new Set(chosen.map((item) => item.id));
          store.items = store.items.filter((item) => !ids.has(item.id));
          view.selected.clear();
          writeStore(store);
          render();
        });
        tools2.appendChild(deleteBtn);
        card.appendChild(tools2);

        // ---- 面包屑
        const crumb = el("div", "yx-crumb");
        card.appendChild(crumb);

        // ---- 内容区
        const body = el("div", "yx-body");
        card.appendChild(body);

        const closeRow = el("div", "yx-actions");
        const closeBtn = el("button", "yx-chip", "关闭");
        closeBtn.type = "button";
        closeBtn.addEventListener("click", () => api.close());
        closeRow.appendChild(closeBtn);
        card.appendChild(closeRow);

        function render() {
          crumb.replaceChildren();
          const rootChip = el("button", "yx-crumb-btn", "根目录");
          rootChip.type = "button";
          rootChip.addEventListener("click", () => {
            view.folder = null;
            view.selected.clear();
            render();
          });
          crumb.appendChild(rootChip);
          for (const folder of chainOf(view.folder)) {
            crumb.appendChild(el("span", "yx-crumb-sep", "›"));
            const chip = el("button", "yx-crumb-btn", folder.name);
            chip.type = "button";
            chip.addEventListener("click", () => {
              view.folder = folder.id;
              view.selected.clear();
              render();
            });
            crumb.appendChild(chip);
          }

          body.replaceChildren();
          body.style.setProperty("--yx-cols", String(view.cols || 3));

          const folders = foldersOf(view.folder);
          if (folders.length) {
            const folderBox = el("div", "yx-folder-list");
            for (const folder of folders) {
              const row = el("div", "yx-folder-row");
              const open = el("button", "yx-folder-name", `📁 ${folder.name}`);
              open.type = "button";
              open.addEventListener("click", () => {
                view.folder = folder.id;
                view.selected.clear();
                render();
              });
              row.appendChild(open);
              const rename = el("button", "yx-mini", "改名");
              rename.type = "button";
              rename.addEventListener("click", () => {
                const name = askText("文件夹新名称", folder.name);
                if (!name) return;
                folder.name = name;
                writeStore(store);
                render();
              });
              row.appendChild(rename);
              const remove = el("button", "yx-mini yx-mini-danger", "删除");
              remove.type = "button";
              remove.addEventListener("click", () => {
                const inside = store.folders.filter((item) => item.parent === folder.id);
                const presets = store.items.filter((item) => item.folder === folder.id);
                const warn = `确定删除文件夹「${folder.name}」？`
                  + `\n里面有 ${presets.length} 个预设、${inside.length} 个子文件夹（会一起删除）。`;
                if (typeof window.confirm === "function" && !window.confirm(warn)) return;
                if (typeof window.confirm === "function" && !window.confirm("再确认一次：文件夹和里面的预设都会被删除。")) return;
                const doomed = new Set([folder.id]);
                let grew = true;
                while (grew) {
                  grew = false;
                  for (const item of store.folders) {
                    if (item.parent && doomed.has(item.parent) && !doomed.has(item.id)) {
                      doomed.add(item.id);
                      grew = true;
                    }
                  }
                }
                store.folders = store.folders.filter((item) => !doomed.has(item.id));
                store.items = store.items.filter((item) => !doomed.has(item.folder));
                if (doomed.has(view.folder)) view.folder = null;
                view.selected.clear();
                writeStore(store);
                render();
              });
              row.appendChild(remove);
              folderBox.appendChild(row);
            }
            body.appendChild(folderBox);
          }

          const items = visibleItems();
          if (!items.length) {
            body.appendChild(el("p", "yx-empty", view.query ? "没有匹配的预设" : "这个文件夹里还没有预设，点上方「保存预设」开始保存"));
          } else {
            const grid = el("div", "yx-grid");
            for (const item of items) {
              const cardItem = el("div", `yx-preset${view.selected.has(item.id) ? " yx-picked" : ""}`);
              const check = el("input");
              check.type = "checkbox";
              check.checked = view.selected.has(item.id);
              check.addEventListener("click", (event) => event.stopPropagation());
              check.addEventListener("change", () => {
                if (check.checked) {
                  if (!view.multi) view.selected.clear();
                  view.selected.add(item.id);
                } else {
                  view.selected.delete(item.id);
                }
                render();
              });
              cardItem.appendChild(check);
              const nameRow = el("div", "yx-preset-name", item.name);
              cardItem.appendChild(nameRow);
              const meta = el("div", "yx-preset-meta",
                `${presetPathName(store, item.folder || null)} · ${new Date(Number(item.created) || Date.now()).toLocaleDateString("zh-CN")}`);
              cardItem.appendChild(meta);
              cardItem.addEventListener("click", () => {
                if (!view.multi) view.selected.clear();
                if (view.selected.has(item.id)) view.selected.delete(item.id);
                else view.selected.add(item.id);
                render();
              });
              cardItem.addEventListener("dblclick", async () => {
                await applyPreset(item, api.status);
                api.close();
              });
              grid.appendChild(cardItem);
            }
            body.appendChild(grid);
          }
          syncButtons();
        }

        function syncButtons() {
          const count = view.selected.size;
          loadBtn.disabled = count !== 1;
          renameBtn.disabled = count !== 1;
          upBtn.disabled = count !== 1 || view.sort !== "custom";
          downBtn.disabled = count !== 1 || view.sort !== "custom";
          moveBtn.disabled = count === 0;
          deleteBtn.disabled = count === 0;
        }

        render();
      },
    });
  };

  // ---------------------------------------------------------------- dom widget
  const domWidget = node.addDOMWidget("yxbox_ui", "PREVIEW", root, {
    serialize: false,
    hideOnZoom: false,
    // 2.0 前端会优先读这三个，拿不到才回落到 CSS 变量
    // 与 v1.0.3 之前一致：最小值只给 120，画布区高度不参与「最小高度」推算
    getMinHeight: () => 120,
    getMaxHeight: () => 4000,
    getHeight: () => domDesiredHeight(),
    getValue: () => "",
    setValue: () => {},
  });
  state.domWidget = domWidget;
  domWidget.serialize = false;
  if (domWidget.options) domWidget.options.serialize = false;
  domWidget.computeLayoutSize = () => ({
    minHeight: 120,
    maxHeight: 4000,
    minWidth: 0,
  });
  domWidget.computeSize = function (width) {
    const __yxT0 = __yxNow();
    const out = [Math.max(360, width || 520), Math.min(domDesiredHeight(), 4000)];
    __yxAcc("computeSize", __yxNow() - __yxT0);
    return out;
  };

  ensureBgInputs();
  refreshRows();
  refreshInfo();
  layout();
  state.ready = true;
  // 等一帧：等原生控件挂好、DOM 控件量到宽度，再把节点一次性撑到合适尺寸
  requestAnimationFrame(() => {
    try {
      fitNodeInitial();
      // 记下我们自己的高度：之后只有「和这个值差很多」才算你手动拖过节点
      state.appliedH = Math.round(node.size?.[1] || 0);
      state.lastTextNeed = clamp(proseTextPx(), PROSE_MIN, PROSE_MAX);
      layout();
    } catch (error) {
      console.error("[MOSS YXBOX] 初始化尺寸失败", error);
    }
  });
  requestAnimationFrame(tick);
  setTimeout(() => {
    syncBackgrounds().catch(() => {});
  }, 60);
  // 上游换了图（或刚连上线）时不用执行也能立刻把背景图挂上去
  startBackgroundWatch();

  state.refreshRows = refreshRows;
  state.applyModeSize = applyModeSize;
  state.applyCanvasSize = applyCanvasSize;
  // ---------------------------------------------------------------- 临时性能读数（排查卡顿）
  // 只在状态栏多显示一小段数字，不参与任何功能：
  //   我读   = 每秒读取「本插件自己元素」几何属性的次数（这些读取会强制重排，是掉帧硬证据）
  //   总读   = 每秒读取任何元素几何属性的次数（含 ComfyUI 自己的）
  //   画/行/尺寸 = 每秒调用 paint / refreshRows / computeSize 的次数、合计毫秒
  //   长任务 = 每秒超过 50ms 的阻塞次数、合计毫秒
  //   恢复   = 载入工作流时本节点 onConfigure 的耗时
  try {
    const data = __yxPerf();
    if (!globalThis.__yxGeoProbe) {
      const probe = (globalThis.__yxGeoProbe = { installed: true });
      const cleanup = [];
      probe.release = () => {
        for (const undo of cleanup) {
          try { undo(); } catch (_error) { /* 其它扩展可能接管了该属性 */ }
        }
        if (globalThis.__yxGeoProbe === probe) delete globalThis.__yxGeoProbe;
      };
      const bump = (self) => {
        const d = globalThis.__yxPerfData;
        if (!d) return;
        d.geo += 1;
        if (self) d.own += 1;
      };
      const wrapGetter = (proto, name) => {
        try {
          const desc = Object.getOwnPropertyDescriptor(proto, name);
          if (!desc || typeof desc.get !== "function") return;
          const get = function () { bump(this && this.__yxOwn); return desc.get.call(this); };
          Object.defineProperty(proto, name, { ...desc, get });
          cleanup.push(() => {
            if (Object.getOwnPropertyDescriptor(proto, name)?.get === get) Object.defineProperty(proto, name, desc);
          });
        } catch (_error) { /* 忽略 */ }
      };
      const htmlProto = globalThis.HTMLElement?.prototype;
      if (htmlProto) {
        for (const name of ["offsetHeight", "offsetWidth", "clientHeight", "clientWidth", "scrollHeight", "scrollWidth"]) wrapGetter(htmlProto, name);
      }
      try {
        const proto = globalThis.Element?.prototype;
        const orig = proto?.getBoundingClientRect;
        if (typeof orig === "function") {
          const wrapped = function (...args) { bump(this && this.__yxOwn); return orig.apply(this, args); };
          proto.getBoundingClientRect = wrapped;
          cleanup.push(() => {
            if (proto.getBoundingClientRect === wrapped) proto.getBoundingClientRect = orig;
          });
        }
      } catch (_error) { /* 忽略 */ }
      try {
        const Obs = globalThis.PerformanceObserver;
        const d = globalThis.__yxPerfData;
        if (Obs && d) {
          const obs = new Obs((list) => {
            for (const entry of list.getEntries()) {
              d.longMs += Number(entry.duration) || 0;
              d.longCount += 1;
            }
          });
          obs.observe({ entryTypes: ["longtask"] });
          cleanup.push(() => obs.disconnect());
        }
      } catch (_error) { /* 忽略 */ }
    }

    const perfSpan = el("span", "yx-sb-perf");
    perfSpan.style.marginLeft = "8px";
    perfSpan.style.whiteSpace = "nowrap";
    perfSpan.style.opacity = "0.85";
    perfSpan.style.fontFamily = "ui-monospace, Consolas, monospace";
    statusBar.appendChild(perfSpan);
    state.perfSpan = perfSpan;
    state.yxPerf = data;
    globalThis.__yxSpans = globalThis.__yxSpans || [];
    if (!globalThis.__yxSpans.includes(perfSpan)) globalThis.__yxSpans.push(perfSpan);
    if (!globalThis.__yxPerfFrame) {
      const frame = () => {
        if (globalThis.__yxPerfData) globalThis.__yxPerfData.frames += 1;
        globalThis.__yxPerfFrame = requestAnimationFrame(frame);
      };
      globalThis.__yxPerfFrame = requestAnimationFrame(frame);
    }

    if (!globalThis.__yxPerfTimer) {
      const base = (globalThis.__yxPerfBase = { geo: 0, own: 0, longMs: 0, longCount: 0, frames: 0 });
      const d0 = globalThis.__yxPerfData;
      base.geo = d0.geo; base.own = d0.own; base.longMs = d0.longMs; base.longCount = d0.longCount; base.frames = d0.frames;
      globalThis.__yxPerfTimer = setInterval(() => {
        try {
          const d = globalThis.__yxPerfData;
          if (!d) return;
          const one = (a, b) => Math.max(0, a - b);
          const geo = one(d.geo, base.geo);
          const own = one(d.own, base.own);
          const longCount = one(d.longCount, base.longCount);
          const longMs = Math.round(one(d.longMs, base.longMs));
          const frames = one(d.frames, base.frames);
          base.geo = d.geo; base.own = d.own; base.longCount = d.longCount; base.longMs = d.longMs; base.frames = d.frames;
          const calls = { ...d.calls };
          const ms = { ...d.ms };
          d.calls = {}; d.ms = {};
          const parts = [["背板", ms["paint.alloc"]], ["背景", ms["paint.bg"]], ["网格", ms["paint.grid"]], ["框", ms["paint.box"]], ["几何", ms["paint.geo"]]];
          let topName = "";
          let topMs = 0;
          for (const [nm, val] of parts) {
            const v = Number(val) || 0;
            if (v > topMs) { topMs = v; topName = nm; }
          }
          const tail = topName ? `·最慢${topName}${Math.round(topMs)}ms` : "";
          const text = `我读 ${own}/s · 总读 ${geo}/s · 画 ${calls.paint || 0}/${Math.round(ms.paint || 0)}ms${tail}`
            + ` · 行 ${calls.refreshRows || 0}/${Math.round(ms.refreshRows || 0)}ms`
            + ` · 尺寸 ${calls.computeSize || 0}/${Math.round(ms.computeSize || 0)}ms`
            + ` · 长任务 ${longCount}次/${longMs}ms · ${frames}fps · 恢复 ${Math.round(d.configureMs || 0)}ms`;
          globalThis.__yxLastPerf = text;
          for (const span of globalThis.__yxSpans || []) {
            if (span && span.isConnected !== false && span.textContent !== text) {
              span.textContent = text;
              span.title = text;
            }
          }
        } catch (_error) { /* 忽略 */ }
      }, 1000);
    }
  } catch (_error) {
    // 读数本身失败不影响插件
  }

  // 布局探针：只给自测脚本读数字用，不参与界面
  state.layoutProbe = {
    // 编辑库设置（自测用）
    openEditorSettings: (tab) => {
      if (tab) setState.tab = String(tab);
      openEditorSettings();
    },
    tagLibRef: () => tagLib,
    renderTagLib: () => { renderTagLib(); },
    editorSettingsRows: () => {
      const body = setState.dom && setState.dom.body;
      const host = body && body.children && body.children[0];
      return host && host.children ? host.children.length : 0;
    },
    editorSettingsText: () => {
      const body = setState.dom && setState.dom.body;
      return body ? String(body.textContent || "") : "";
    },
    closeEditorSettings: () => {
      if (setState.dom && setState.dom.overlay) setState.dom.overlay.style.display = "none";
    },
    editorSettingsInfo: () => ({
      open: !!(setState.dom && setState.dom.overlay.style.display !== "none"),
      tab: setState.tab,
      pos: editorState.pos ? { x: Math.round(Number(editorState.pos.x) || 0), y: Math.round(Number(editorState.pos.y) || 0) } : null,
      tipOn: editorState.tipOn === true,
    }),
    // 提示词编辑库（自测用：只暴露入口与四个只读信息）
    openEditor: () => openPromptEditor(),
    closeEditor: (apply) => closePromptEditor(apply === true),
    editorWrite: (key, value) => editorWriteField(String(key), String(value)),
    tagInfo: () => ({
      tab: tagLib.tab,
      cat: tagLib.cat,
      sub: tagLib.sub,
      q: tagLib.q,
      groups: tagLib.groups ? tagLib.groups.length : 0,
      tags: tagLib.groups ? tagLib.groups.reduce((sum, g) => sum + (g.s || []).reduce((n, s) => n + (s.t || []).length, 0), 0) : 0,
      chars: tagLib.chars ? tagLib.chars.length : 0,
      matches: tagMatches().length,
      error: tagLib.tagsError || tagLib.charsError || "",
    }),
    tagInsert: (tag) => editorInsertTag(tag),
    editorType: (key, value) => {
      const dom = editorState.dom;
      const k = String(key) === "text" ? "text" : "desc";
      const text = value === undefined || value === null ? "" : String(value);
      if (dom && dom.areas && dom.areas[k]) dom.areas[k].value = text;
      editorWriteField(k, text);
      return text;
    },
    editorUndo: () => editorUndo(),
    // 自测用：分类层删除连带、就地二次确认、新增弹窗字段数、库复制
    collectSize: (key) => collectKeys(String(key || "")).length,
    armConfirmTest: () => {
      const btn = el("button", "yx-chip", "删除");
      let ran = 0;
      armConfirm(btn, () => { ran += 1; }, "确认删除");
      btn.__yxArmed = false; // 模拟「第一次点击前」
      const arm = () => { if (btn.__yxArmed && btn.__yxArmRun) { btn.__yxArmRun(); return true; } armConfirm(btn, () => { ran += 1; }, "确认删除"); return false; };
      const first = arm();
      const textAfterFirst = String(btn.textContent || "");
      const ranAfterFirst = ran;
      const second = arm();
      const ranAfterSecond = ran;
      btn.__yxArmed = false;
      return { first, textAfterFirst, ranAfterFirst, second, ranAfterSecond };
    },
    openAddFields: (lib, cat, sub) => {
      tagLibAddDialog(String(lib || "tags"), String(cat || ""), String(sub || ""));
      const boxes = document.querySelectorAll ? [] : [];
      const all = Array.from(document.body.children).filter((node) => node.className && String(node.className).indexOf("yx-modal") >= 0);
      const last = all[all.length - 1];
      let count = 0;
      if (last) {
        const walk = (node) => {
          for (const child of Array.from(node.children || [])) {
            if (child.className && String(child.className).indexOf("yx-set-input") >= 0) count += 1;
            walk(child);
          }
        };
        walk(last);
        try { last.remove(); } catch (error) { /* 忽略 */ }
      }
      return count;
    },
    dupLib: (id) => {
      const found = libById(String(id || ""));
      if (!found) return -1;
      const copy = libDeepCopy(found);
      copy.id = "lib" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      tagOver.libs = tagOver.libs || [];
      tagOver.libs.push(copy);
      saveTagOver();
      return tagOver.libs.length;
    },
    libNames: () => (tagOver.libs || []).map((lib) => String(lib.name || "")),
    editorRedo: () => editorRedo(),
    editorUndoDepth: () => editorState.undo.length,
    tagSelCount: () => tagLibSel.size,
    tagRowKeys: () => tagRows().map((row) => row.key),
    tagSelMode: (on) => { tagLibSelectMode(!!on); return !!tagLib.selectMode; },
    tagSelect: (key) => { tagLibToggleSelect(String(key)); return tagLibSel.size; },
    charInsert: (name, series, app, cloth) => charInsertText({ tag: name, series, appearance: app, clothing: cloth }),
    openBackup: () => { openTagBackup(); return true; },
    tagOverRef: () => tagOver,
    tagLv1Names: () => lv1List().map((item) => String(item.name || "")),
    tagLv2Names: () => lv2List().map((item) => String(item.name || "")),
    tagFavCount: () => tagLibFavList().length,
    tagDelete: (key) => { tagLibDeleteKeys([String(key)]); return true; },
    tagAddLib: (name, levels) => {
      const lib = { id: "t" + String(Date.now() % 100000), name: String(name || "测试库"), levels: Math.max(1, Math.min(6, Number(levels) || 1)), cats: [], tags: [] };
      if (!Array.isArray(tagOver.libs)) tagOver.libs = [];
      tagOver.libs.push(lib);
      libPick("lib:" + lib.id);
      return lib.id;
    },
    multiOn: () => !!state.multi,
    nodeEdited: (box, field, value) => { editorNodeEdited(box, field, String(value == null ? "" : value)); return true; },
    nodeSyncFrom: () => { editorSyncFromNode(); return true; },
    editorFieldValue: (key) => {
      const dom = editorState.dom;
      if (!dom || !dom.areas) return "";
      const k = String(key) === "text" ? "text" : "desc";
      return dom.areas[k] ? String(dom.areas[k].value || "") : "";
    },
    editorCheckedCount: () => editorState.checked.size,
    editorSetChecked: (list) => {
      const boxes = editorBoxes();
      editorState.checked = new Set(boxes.filter((box) => list.includes(itemLabel(box))));
      if (editorState.dom) {
        renderEditorObjects();
        editorUpdateCount();
        editorLoadActive();
      }
      return editorState.checked.size;
    },
    tagCardActNames: () => { const out = []; const walk = (node2) => { if (!node2 || !node2.children) return; for (const kid of node2.children) { if (String(kid.className || "") === "yx-tag-act") out.push(String(kid.textContent || "")); walk(kid); } }; walk(document.body); return out; },
    tagHoverActs: (key) => {
      let row = tagRows().find((item2) => String(item2.key) === String(key));
      if (!row) row = tagRows().find((item2) => String(item2.tag) === String(key));
      if (!row) return [];
      const fake = { getBoundingClientRect: () => ({ left: 20, top: 120, width: 120, height: 120 }) };
      try { showTagActsFloat(row, fake); } catch (error) { return ["ERR:" + String(error && error.message || error)]; }
      const bar = tagActsFloat;
      const labels = bar ? (bar.children || []).map((kid) => String(kid.textContent || "")) : [];
      hideTagActsFloat();
      if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
      tagActsFloat = null;
      return labels;
    },
    tagPreviewInfo: () => ({ on: !!previewStore.on, count: Object.keys(previewStore.map || {}).length, loaded: !!previewStore.loaded }),
    tagPreviewName: (tag) => previewNameFor(tag),
    tagPreviewSetOn: (on) => {
      previewStore.on = !!on;
      if (tagLib.dom) renderTagLib();
      return !!previewStore.on;
    },
    tagSetTab: (tab) => { tagLib.tab = String(tab || "tags"); tagLib.sub = ""; tagLib.limit = 300; renderTagLib(); return tagLib.tab; },
    tagSetQuery: (q) => { tagLib.q = String(q || ""); tagLib.limit = 300; renderTagLib(); return tagLib.q; },
    tagListText: () => {
      const dom = tagLib.dom;
      if (!dom || !dom.list) return "";
      return (dom.list.textContent || "").slice(0, 2000);
    },
    editorInfo: () => ({
      open: !!editorState.open,
      active: editorState.active ? itemLabel(editorState.active) : "",
      checked: editorState.checked.size,
      syncAll: !!editorState.syncAll,
    }),
    bkSnapshot: () => bkMakeSnapshot(),
    bkPayloadNow: () => ({ v: 5, tagOver: tagOverPayload(), preview: { on: !!previewStore.on, map: Object.assign({}, previewStore.map || {}) }, images: {} }),
    bkApply: (data) => bkApplyPayload(data),
    WIDGET_LABELS,
    // 自测用：断行函数与「交互降级」开关（只读数字，不参与界面）
    wrapLines: __yxWrapLines,
    // 自测用：Tag 卡片分页状态（首屏 120，滚到底续渲染）
    gridInfo: () => ({
      shown: Number(tagLib.gridShown) || 0,
      total: (tagLib.gridRows || []).length,
      children: (tagLib.gridHost && tagLib.gridHost.children) ? tagLib.gridHost.children.length : 0,
    }),
    gridMore: () => { tagGridMore(); },
    // 自测用：用 n 条假行验一遍分页（首屏 120、续渲染到全部）
    // 自测用：备份快照形状 + 预览图清单（v6 默认不含图）
    bkSnap: (withPreviews) => {
      const snap = bkMakeSnapshot(withPreviews === true);
      return { v: snap.v, files: snap.previewFiles ? snap.previewFiles.files.slice() : null, folder: snap.previewFiles ? snap.previewFiles.folder : "" };
    },
    bkSetPreviewMap: (obj) => { previewStore.map = Object.assign({}, obj || {}); },
    gridPageTest: (n) => {
      const total = Math.max(1, Number(n) || 1);
      const host = el("div", "yx-tag-lv3");
      const rows = [];
      for (let i = 0; i < total; i += 1) rows.push({ key: "test|tag|" + i, tag: "t" + i, cn: "中" + i, kind: "tags", sub: "测试" });
      paintTagCardGrid(rows, host);
      const first = host.children.length;
      let guard = 0;
      while (host.children.length < total && guard < 200) { tagGridMore(); guard += 1; }
      return { first, all: host.children.length, total };
    },
    lod: () => ({ on: !!state.lodOn, pending: !!state.lodPending, sections: Number(state.lodSections) || 0 }),
    setLod: (on) => {
      if (on) {
        state.lodOn = true;
        try { root.classList.add("yx-lod"); } catch (error) { /* 忽略 */ }
        state.lodSig = "probe";
      } else {
        resumeFromLod();
      }
      return !!state.lodOn;
    },
    listNeeded, listBaseline, listCap, listHeight,
    baseTotalHeight, nodeBaseline, domDesiredHeight,
    stageBaseHeight, stageExtraHeight, stageHeight,
    domWidgetTop, stageReservedHeight, minTotalHeight,
    canvasStep, snapCanvasValue, syncCanvasStep, normalizeCanvasValue, rememberCanvasValue,
    bgShowRows, boxShowRows, bgRowHeight, boxRowHeight, panelHeight, countRows,
    tableHead, bgHead, rows, bgRows, bgScroll, boxScroll,
    bgRowsInput: state.bgRowsInput, boxRowsInput: state.boxRowsInput,
    stageHInput: state.stageHInput, applyStageHeightInput,
    wWidth, wHeight, wLength, wMult,
    tableBar, hideSelBtn, showSelBtn, toolsRow, multiBtn, allBoxesBtn,
    bgInvertBtn, boxInvertBtn,
    headBar: head, stageHField, topBar,
    pngBtn, pngPicker, pngMetaTexts, mossCandidates, applyPngCandidate, canvasDataText, showToast,
    runImageImport, bestPromptText, looksLikePrompt, syncImageImport,
    switchBtn, syncLayoutSwitch, rememberCandidates, persistableImageUrl, fetchPngBuffer,
    upstreamImageFilesOf, pngSizeOf, stampOfUrl, pngCandidates: () => state.pngCandidates,
    canvasSize: () => ({ width: S.width, height: S.height }),
    coordIsDraft, yShown, yFromShown, setCoordMode, syncCoordButtons, axesBtn, draftCoordBtn,
    sourceBg, isSourceBg, ensureSourceBg, dropSourceBg, sizeModeOptions, syncSizeModeOptions,
    modeBgNat, setSizeMode, normalizeSizeMode,
    prefixArea, suffixArea, setSideProse, syncSideValues, splitJsonOutside, composeFinalPrompt,
    proseTotalHeight, applySideHeights, scheduleSideCommit, proseBox, proseArea,
    diagColor, hDivBtn, vDivBtn, hDivColor, vDivColor,
    scheduleSyncBackgrounds, syncBgBusy: () => !!state.bgSyncBusy,
    scheduleRestoredImageRefresh,
    bgList: () => S.bgs,
    bgInfo, bgTitleNote, dropBackground, useAsCanvas,
    boxList: () => S.boxes,
    proseText: readCaption,
    drawTag, itemColor, drawAxes, drawDiagonals,
    nextLabelNo, fillMissingNos,
    requiredNodeWidth, tableMinWidth, renumberZone, decorateNumHead,
    syncLinkedCanvas, linkedInt, inputSlot, widgetInt, parseSizeText,
    LINK_WIDTH_NAMES, LINK_HEIGHT_NAMES, LINK_LENGTH_NAMES,
    fillBgIntoCanvas, followImageCanvas, applyModeSize, applyCanvasSize, applyLayoutText, applyPngCandidate,
    mossCandidates, canvasDataText,
    openPngChooser, showToast, paint, closeMenu, buildMenu,
    syncSizeWidgets, LABEL_TO_TYPE,
    upstreamLayoutText, wMode,
    wAspect, aspectBgOf, aspectOptions, syncAspectOptions,
    domDesiredHeight, chromeHeight, invalidateHeightCache,
    ASPECT_AUTO, ASPECT_SOURCE, ASPECT_LEGACY,
  };
  state.canvasStep = canvasStep;
  state.snapCanvasValue = snapCanvasValue;
  state.setShowRows = (value) => {
    const n = Number(value);
    const rows = Number.isFinite(n) ? Math.max(0, Math.min(LIST_ROW_LIMIT, Math.round(n))) : LIST_DEFAULT_ROWS;
    state.bgShowRows = rows;
    state.boxShowRows = rows;
    if (state.bgRowsInput) state.bgRowsInput.value = String(rows);
    if (state.boxRowsInput) state.boxRowsInput.value = String(rows);
    layout();
  };
  state.setBgShowRows = (value) => {
    const n = Number(value);
    state.bgShowRows = Number.isFinite(n) ? Math.max(0, Math.min(LIST_ROW_LIMIT, Math.round(n))) : LIST_DEFAULT_ROWS;
    if (state.bgRowsInput) state.bgRowsInput.value = String(state.bgShowRows);
    layout();
  };
  state.setBoxShowRows = (value) => {
    const n = Number(value);
    state.boxShowRows = Number.isFinite(n) ? Math.max(0, Math.min(LIST_ROW_LIMIT, Math.round(n))) : LIST_DEFAULT_ROWS;
    if (state.boxRowsInput) state.boxRowsInput.value = String(state.boxShowRows);
    layout();
  };
  // ---------------------------------------------------------------- 提示词编辑库（弹窗）
  // 编辑框的「描述」「文字」与调色板；调色板预览单独存放，不写「画布数据」——
  // 也就是画布上能立刻看到效果，但节点里存的还是旧内容；
  // 点「应用并关闭」才 commit（只留一步撤销），直接关掉则把原值还原，什么都不留。
  function boxKey(box) {
  if (!box || typeof box !== "object") return "";
  if (!box.__yxId) box.__yxId = "b" + Math.random().toString(36).slice(2, 8);
  return box.__yxId;
}

const editorState = {
    open: false,
    dom: null,
    active: null,
    checked: new Set(),
    snap: null,
    syncAll: false,
    tipOn: true,
    timer: 0,
    size: null,
    undo: [],
    redo: [],
  };
  let editorStyleEl = null;

  const EDITOR_CSS = [
    ".yx-editor-taghead{display:flex;align-items:center;gap:8px;flex:none;padding:2px 0 4px;}",
    ".yx-tag-title{font-size:11.5px;color:#7f8494;flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
    ".yx-tag-tabs{display:flex;align-items:center;gap:4px;flex:none;}",
    ".yx-tag-tab{height:25px;padding:0 13px;border-radius:6px;border:1px solid transparent;background:transparent;color:#a2a8b8;font-size:13px;cursor:pointer;}",
    ".yx-tag-tab:hover{background:#1d2028;color:#cfd4e0;}",
    ".yx-tag-tab-on{background:#1e2b40;border-color:#31527d;color:#b9d0f2;}",
    ".yx-tag-tabadd{width:22px;height:22px;padding:0;border-radius:6px;border:1px dashed #3a3d48;background:transparent;color:#8f95a6;cursor:pointer;font-size:12px;}",
    ".yx-tag-tabadd:hover{border-color:#4a6f9f;color:#b9d0f2;}",
    ".yx-tag-pv{display:flex;align-items:center;gap:4px;font-size:11px;color:#8b90a0;cursor:pointer;flex:none;}",
    ".yx-tag-lib{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;gap:4px;}",
    ".yx-tag-search{flex:none;height:26px;font-size:12px;}",
    ".yx-tag-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:5px;padding-right:2px;}",
    ".yx-tag-row{display:flex;align-items:flex-start;gap:6px;flex:none;}",
    ".yx-tag-lv1{background:#161b24;border:1px solid #232a36;border-radius:8px;padding:4px 6px;}",
    ".yx-tag-lv2{background:#151d22;border:1px solid #233038;border-radius:8px;padding:4px 6px;}",
    ".yx-tag-lv3{background:#14171d;border:1px solid #24262f;border-radius:8px;padding:5px 6px 6px;}",
    ".yx-tag-lvlab{flex:none;font-size:10px;letter-spacing:.4px;padding:2px 5px;border-radius:5px;white-space:nowrap;}",
    ".yx-tag-lv1lab{color:#8fb2e8;background:#1b283c;}",
    ".yx-tag-lv2lab{color:#88c9b0;background:#182b26;}",
    ".yx-tag-lv3lab{color:#c9b184;background:#2a2418;}",
    ".yx-tag-crow{display:flex;flex-direction:column;gap:3px;}",
    ".yx-tag-cwrap{display:flex;flex-wrap:wrap;gap:4px;align-items:center;}",
    ".yx-tag-lv2chip{position:relative;height:22px;padding:0 7px;border-radius:6px;font-size:11px;gap:4px;background:#1a1d24;border:1px solid #2a2d37;color:#a9aebb;}",
    ".yx-tag-lv2chip:hover{background:#20242e;color:#d8dbe4;}",
    ".yx-tag-lv2chip-on{background:#22304a;border-color:#3a5f92;color:#cfe0ff;}",
    ".yx-tag-lv2num{font-size:10px;color:#79808f;}",
    ".yx-tag-cacts{display:none;gap:2px;margin-left:3px;}",
    ".yx-tag-lv2chip:hover .yx-tag-cacts{display:inline-flex;}",
    ".yx-tag-cact{font-size:10px;color:#7d8394;cursor:pointer;padding:0 2px;}",
    ".yx-tag-cact:hover{color:#e8b25f;}",
    ".yx-tag-cadd{height:22px;padding:0 6px;border-radius:6px;font-size:11px;border:1px dashed #3a3d48;background:transparent;color:#8f95a6;}",
    ".yx-tag-cadd:hover{border-color:#4a6f9f;color:#b9d0f2;}",
    ".yx-tag-lv3head{display:flex;align-items:center;gap:6px;margin-bottom:5px;}",
    ".yx-tag-lv3count{font-size:10.5px;color:#7f8494;}",
    ".yx-tag-lv3space{flex:1 1 auto;}",
    ".yx-tag-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(116px,1fr));gap:5px;}",
    ".yx-tag-card{position:relative;display:flex;flex-direction:column;gap:1px;padding:5px 6px;border-radius:7px;background:#1b1e26;border:1px solid #2a2d38;cursor:pointer;min-height:0;}",
    ".yx-tag-card:hover{background:#232733;border-color:#3b4a63;}",
    ".yx-tag-card-on{background:#20304a;border-color:#4470ab;}",
    ".yx-tag-card-cn{font-size:11.5px;color:#dde1ea;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
    ".yx-tag-card-en{font-size:10px;color:#8d93a3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
    ".yx-tag-card-mid{font-size:9.5px;color:#6f7484;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
    ".yx-tag-card-thumb{height:54px;border-radius:5px;background:#12141a;overflow:hidden;display:flex;align-items:center;justify-content:center;margin-bottom:2px;}",
    ".yx-tag-card-thumb img{width:100%;height:100%;object-fit:cover;}",
    ".yx-tag-pv-add{font-size:10px;color:#6f7686;cursor:pointer;}",
    ".yx-tag-acts{display:none;gap:5px;margin-top:2px;}",
    ".yx-tag-card:hover .yx-tag-acts{display:flex;}",
    ".yx-tag-act{font-size:10px;color:#7d8394;cursor:pointer;}",
    ".yx-tag-act:hover{color:#e8b25f;}",
    ".yx-tag-selbox{width:14px;height:14px;border-radius:3px;border:1px solid #4a5060;display:inline-flex;align-items:center;justify-content:center;font-size:10px;color:#9fb6d8;}",
    ".yx-tag-selbox-on{background:#28405f;border-color:#4a7bb5;color:#dbe7f8;}",
    ".yx-tag-foot{flex:none;padding:2px 0;}",
    ".yx-tag-note{font-size:10.5px;color:#6f7484;}",
    ".yx-tag-empty{padding:14px 6px;font-size:11.5px;color:#6f7484;}",
    ".yx-tagact-box{width:min(420px,92vw);max-height:86vh;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:14px 16px;border-radius:12px;background:#171a21;border:1px solid #33363f;box-shadow:0 18px 60px rgba(0,0,0,.6);}",
    ".yx-tagact-title{font-size:13px;color:#eef1f7;}",
    ".yx-tagact-note{font-size:10.5px;color:#7f8494;line-height:1.6;}",
    ".yx-tagact-foot{display:flex;justify-content:flex-end;gap:8px;}",
    ".yx-editor-grip{position:absolute;right:2px;bottom:2px;width:16px;height:16px;cursor:nwse-resize;background:linear-gradient(135deg,transparent 46%,#3c4150 46%,#3c4150 54%,transparent 54%,transparent 68%,#3c4150 68%,#3c4150 76%,transparent 76%);}",
    ".yx-editor{position:relative;}",
    ".yx-bk-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}",
    ".yx-bk-list{max-height:200px;overflow:auto;display:flex;flex-direction:column;gap:3px;}",
    ".yx-bk-item{display:flex;align-items:center;gap:6px;font-size:11px;color:#9aa0b0;padding:3px 5px;border-radius:5px;background:#1a1d24;}",
    ".yx-float{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;pointer-events:none;}",
  ".yx-float > *{pointer-events:auto;}",
  ".yx-editor-modal{display:flex;align-items:center;justify-content:center;background:transparent;}",
    ".yx-editor{width:min(1340px,96vw);height:min(840px,92vh);display:flex;flex-direction:column;",
    "background:#13151b;border:1px solid #34363f;border-radius:12px;box-shadow:0 24px 80px rgba(0,0,0,.66);overflow:hidden;}",
    ".yx-editor-head{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #2b2d36;background:#171a21;}",
    ".yx-editor-title{font-size:15px;font-weight:600;color:#eef1f7;}",
    ".yx-editor-count{font-size:12px;color:#8b90a0;}",
    ".yx-editor-grow{flex:1 1 auto;}",
    ".yx-editor-tip{cursor:pointer;}",
    ".yx-editor-xbtn{width:30px;padding:0;cursor:pointer;}",
    ".yx-editor-body{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;overflow:hidden;}",
  ".yx-editor-topwrap{display:flex;gap:10px;padding:10px 12px;border-bottom:1px solid #2b2d36;flex:none;}",
  ".yx-editor-fields{flex:1 1 auto;display:flex;gap:10px;min-width:0;}",
  ".yx-editor-fields .yx-editor-field{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;}",
  ".yx-editor-fields .yx-editor-field:nth-child(2){flex:0 0 260px;}",
  ".yx-editor-tags{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;padding:8px 12px 10px;gap:6px;overflow:hidden;}",
  ".yx-editor-taghost{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow-y:auto;overflow-x:hidden;}",
  ".yx-tag-lv{padding:6px 8px;border-radius:9px;border:1px solid #2b2d36;display:flex;flex-wrap:wrap;gap:6px;align-items:center;}",
  ".yx-tag-lv0{background:#191b22;border-color:#282b36;}",
  ".yx-tag-lv1{background:#1a2430;border-color:#2b3d52;}",
  ".yx-tag-lv2{background:#1a2825;border-color:#2c4a42;}",
  ".yx-tag-lv3{background:#1b1d24;border-color:#303442;flex-direction:column;align-items:stretch;gap:8px;}",
  ".yx-tag-lvlab{font-size:11px;padding:1px 6px;border-radius:5px;flex:none;letter-spacing:.5px;}",
  ".yx-tag-lv1 .yx-tag-lvlab{background:#22334a;color:#a9c4e2;}",
  ".yx-tag-lv2 .yx-tag-lvlab{background:#22423a;color:#a8d2c2;}",
  ".yx-tag-lv3 .yx-tag-lvlab{background:#2b3040;color:#b9c0d4;}",
  ".yx-tag-cat{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:7px;border:1px solid transparent;background:#212530;color:#c3c8d4;font-size:12.5px;cursor:pointer;}",
  ".yx-tag-cat:hover{background:#2a3040;color:#e6eaf2;}",
  ".yx-tag-cat.yx-tag-cat-on{background:#2a3d55;border-color:#4d7fb8;color:#eaf2ff;}",
  ".yx-tag-lv2 .yx-tag-cat{background:#20302c;color:#b6cdc3;}",
  ".yx-tag-lv2 .yx-tag-cat:hover{background:#283d37;color:#e2f3ec;}",
  ".yx-tag-lv2 .yx-tag-cat.yx-tag-cat-on{background:#2b4a41;border-color:#4b8e7c;color:#e6fbf2;}",
  ".yx-tag-cat-num{font-size:10px;opacity:.7;}",
  ".yx-tag-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:8px;}",
  ".yx-tag-card{position:relative;display:flex;flex-direction:column;gap:3px;padding:6px 8px 7px;border-radius:9px;border:1px solid #303442;background:#22252e;color:#d6d9e2;cursor:pointer;text-align:left;min-height:58px;}",
  ".yx-tag-card:hover{border-color:#4d7fb8;background:#252a36;}",
  ".yx-tag-card-cn{font-size:12px;color:#e2e6ef;line-height:1.45;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}",
  ".yx-tag-card-en{font-size:11px;color:#93a6c4;font-family:ui-monospace,Consolas,monospace;word-break:break-all;}",
  ".yx-tag-card-mid{font-size:10px;color:#7f8494;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
  ".yx-tag-card-thumb{width:100%;height:64px;border-radius:6px;overflow:hidden;background:#171922;display:flex;align-items:center;justify-content:center;}",
  ".yx-tag-card-thumb img{width:100%;height:100%;object-fit:cover;display:block;}",
  ".yx-tag-card-add{font-size:11px;color:#6f7686;}",
  ".yx-tag-acts{position:absolute;right:4px;top:4px;display:none;gap:2px;background:rgba(12,13,18,.92);border:1px solid #3a3f4e;border-radius:7px;padding:2px;}",
  ".yx-tag-card:hover .yx-tag-acts{display:flex;}",
  ".yx-tag-act{font-size:10px;padding:1px 5px;border-radius:5px;border:none;background:#2a2f3c;color:#c7cddb;cursor:pointer;}",
  ".yx-tag-act:hover{background:#3a4560;color:#eaf2ff;}",
  ".yx-tag-act.yx-danger:hover{background:#5a2626;color:#ffd7d7;}",
    ".yx-editor-col{display:flex;flex-direction:column;min-width:0;min-height:0;}",
    ".yx-editor-left{width:240px;border-right:1px solid #2b2d36;background:#16181f;display:flex;flex-direction:column;min-height:0;}",
    ".yx-editor-mid{flex:1 1 auto;padding:12px 14px;gap:10px;display:flex;flex-direction:column;min-width:0;}",
    ".yx-editor-right{width:470px;flex:none;border-left:1px solid #2b2d36;background:#16181f;padding:10px 12px;gap:8px;display:flex;flex-direction:column;min-height:0;}",
    ".yx-editor-colhead{padding:9px 12px;font-size:12px;color:#9aa0b0;border-bottom:1px solid #2b2d36;}",
    ".yx-editor-objs{flex:1 1 auto;overflow-y:auto;padding:6px;}",
    ".yx-editor-obj{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;cursor:pointer;",
    "border:1px solid transparent;color:#cfd4e0;font-size:12px;}",
    ".yx-editor-obj:hover{background:#1c1f28;}",
    ".yx-editor-obj-on{background:#1b2334;border-color:#3f78ff;}",
    ".yx-editor-objnum{flex:0 0 auto;min-width:34px;color:#8fb6ff;font-variant-numeric:tabular-nums;}",
    ".yx-editor-objsum{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#9aa0b0;}",
    ".yx-editor-check{width:14px;height:14px;accent-color:#3f78ff;}",
    ".yx-editor-field{display:flex;flex-direction:column;gap:6px;min-height:0;flex:1 1 0;}",
    ".yx-editor-fieldbar{display:flex;align-items:center;gap:8px;}",
    ".yx-editor-flabel{font-size:12px;color:#dfe4ee;font-weight:600;}",
    ".yx-editor-fhint{font-size:11px;color:#7f8697;}",
    ".yx-editor-area{flex:1 1 auto;min-height:90px;resize:none;background:#0f1015;color:#e6e9f2;",
    "border:1px solid #34363f;border-radius:8px;padding:8px 10px;font-size:13px;line-height:1.55;",
    "font-family:ui-monospace,Consolas,monospace;}",
    ".yx-editor-area:focus{outline:none;border-color:#3f78ff;}",
    ".yx-editor-foot{display:flex;align-items:center;gap:10px;padding:10px 14px;border-top:1px solid #2b2d36;background:#171a21;}",
    ".yx-editor-note{flex:1 1 auto;font-size:11px;color:#7f8697;}",
    ".yx-editor-btn{cursor:pointer;padding:6px 14px;}",
    ".yx-editor-btn-ok{background:#2b5fd9;border-color:#3f78ff;color:#fff;}",
    ".yx-editor-empty{padding:14px 10px;font-size:12px;color:#7f8697;line-height:1.6;}",
    ".yx-editor-plus{display:flex;gap:6px;flex-wrap:wrap;}",
    ".yx-editor-sync{display:flex;align-items:center;gap:6px;font-size:11px;color:#9aa0b0;}",
  
".yx-editor-setbtn{margin-left:2px;}",
".yx-editor-setbtn:hover{background:#22355a;border-color:#3f78ff;color:#eaf2ff;}",
".yx-set-box{width:min(760px,94vw);max-height:min(720px,88vh);display:flex;flex-direction:column;background:#1b1c22;border:1px solid #33363f;border-radius:12px;overflow:hidden;}",
".yx-set-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #2b2d36;background:#20222a;}",
".yx-set-title{font-size:13px;font-weight:600;color:#e8e8ef;}",
".yx-set-grow{flex:1;}",
".yx-set-tabs{display:flex;gap:6px;padding:8px 12px 0;}",
".yx-set-tab{font-size:12px;padding:4px 10px;border-radius:7px;border:1px solid #34363f;background:#1e1f26;color:#a9adb8;cursor:pointer;}",
".yx-set-tab:hover{background:#252833;}",
".yx-set-tab.yx-set-tab-on{background:#22355a;border-color:#4d8fe8;color:#eaf2ff;}",
".yx-set-body{padding:10px 12px 12px;display:flex;flex-direction:column;gap:8px;overflow-y:auto;flex:1;}",
".yx-set-row{display:flex;align-items:center;gap:8px;font-size:12px;color:#c9c9d1;flex-wrap:wrap;}",
".yx-set-lab{min-width:64px;color:#a9adb8;}",
".yx-set-input{flex:1;min-width:200px;background:#15161b;border:1px solid #34363f;border-radius:7px;color:#dcdce4;padding:4px 8px;font-size:12px;}",
".yx-set-note{font-size:11px;color:#8d90a0;line-height:1.7;}",
".yx-set-sep{height:1px;background:#2b2d36;margin:2px 0;}",
".yx-set-eye{font-size:11px;padding:2px 8px;}",
  ".yx-editor-taghost{display:flex;flex-direction:column;gap:8px;min-height:0;flex:1 1 auto;}",
    ".yx-tag-tabs{display:flex;gap:4px;padding:3px;background:#15161b;border:1px solid #2b2d36;border-radius:9px;}",
    ".yx-tag-tab{flex:1;text-align:center;cursor:pointer;padding:4px 12px;font-size:11px;border-radius:999px;border:1px solid #34363f;background:#1b1e26;color:#cfd4e0;}",
    ".yx-tag-tab-on{background:#2b5fd9;border-color:#3f78ff;color:#fff;}",
    ".yx-tag-search{width:100%;box-sizing:border-box;font-size:12px;}",
    ".yx-tag-chips{display:flex;gap:6px;flex-wrap:wrap;max-height:74px;overflow-y:auto;padding-bottom:2px;}",
  ".yx-tag-body{display:flex;flex:1;min-height:0;gap:8px;}",
  ".yx-tag-left{width:150px;flex:none;display:flex;flex-direction:column;gap:2px;overflow-y:auto;padding-right:6px;border-right:1px solid #2b2d36;}",
  ".yx-tag-cat{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 8px;border-radius:7px;border:1px solid transparent;background:#1e1f26;color:#b9bdc8;font-size:12px;cursor:pointer;text-align:left;}",
  ".yx-tag-cat:hover{background:#252833;color:#eaf2ff;}",
  ".yx-tag-cat.yx-tag-cat-on{background:#22355a;border-color:#4d8fe8;color:#eaf2ff;}",
  ".yx-tag-cat-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
  ".yx-tag-cat-num{font-size:10px;color:#7f8494;flex:none;}",
  ".yx-tag-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:6px;}",
  ".yx-tag-mainhead{font-size:11px;color:#8d90a0;}",
  ".yx-tag-list{flex:1;min-height:0;}",
  ".yx-tag-seriesq{margin-bottom:4px;}",
  ".yx-tag-chips{max-height:none;overflow:visible;}",
    ".yx-tag-chip{cursor:pointer;padding:2px 9px;font-size:11px;border-radius:6px;border:1px solid #2f323c;background:#191c24;color:#c4cad8;}",
    ".yx-tag-chip:hover{background:#232838;border-color:#3f78ff;}",
    ".yx-tag-chip-on{background:#2b5fd9;border-color:#3f78ff;color:#fff;}",
    ".yx-tag-list{flex:1 1 auto;min-height:120px;overflow-y:auto;display:flex;flex-wrap:wrap;gap:6px;align-content:flex-start;padding:2px;}",
    ".yx-tag-item{cursor:pointer;padding:3px 9px;font-size:12px;border-radius:6px;border:1px solid #2f323c;background:#191c24;color:#dfe4ee;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".yx-tag-item:hover{background:#232838;border-color:#3f78ff;}",
    ".yx-tag-item small{color:#8b93a6;font-size:10px;margin-left:6px;}",
    ".yx-tag-foot{display:flex;align-items:center;gap:8px;font-size:11px;color:#8b93a6;flex-wrap:wrap;}",
    ".yx-tag-empty{font-size:12px;color:#7f8697;line-height:1.6;padding:6px 2px;}",
    ".yx-tag-addrow{display:flex;gap:6px;align-items:center;}",
    ".yx-tag-addrow input{flex:1 1 auto;min-width:0;font-size:12px;}",
    ".yx-tag-del{color:#ff8a8a;cursor:pointer;margin-left:8px;}",
    ".yx-tag-pv{display:flex;align-items:center;gap:6px;font-size:11px;color:#aab2c4;cursor:pointer;user-select:none;}",
    ".yx-tag-pv input{margin:0;cursor:pointer;}",
    ".yx-tag-thumb{width:22px;height:22px;object-fit:cover;border-radius:5px;border:1px solid #3a3f4d;margin-left:6px;vertical-align:middle;background:#0f1218;}",
    ".yx-tag-thumb:hover{border-color:#3f78ff;}",
    ".yx-tag-pv-add{color:#7f8697;font-size:10px;margin-left:6px;cursor:pointer;opacity:0;}",
    ".yx-tag-item:hover .yx-tag-pv-add{opacity:1;}",
    ".yx-tag-pv-add:hover{color:#8ab4ff;}",
    ".yx-pv-box{background:#161a22;border:1px solid #2f323c;border-radius:10px;padding:10px;max-width:min(560px,92vw);max-height:92vh;display:flex;flex-direction:column;gap:8px;box-shadow:0 18px 60px rgba(0,0,0,.55);}",
    ".yx-pv-bar{display:flex;align-items:center;gap:8px;font-size:12px;color:#dfe4ee;}",
    ".yx-pv-title{font-size:13px;font-weight:600;max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".yx-pv-body{display:flex;align-items:center;justify-content:center;min-height:120px;background:#0f1218;border-radius:8px;padding:6px;}",
    ".yx-pv-img{max-width:100%;max-height:64vh;border-radius:6px;}",
    ".yx-pv-foot{display:flex;gap:8px;justify-content:flex-end;}",
    // ===== Tag 区排版（后写覆盖前面的旧规则）=====
    ".yx-tag-lib{display:flex;flex-direction:column;gap:6px;min-height:0;flex:1 1 auto;}",
    ".yx-tag-lv{display:flex;flex-direction:column;gap:4px;padding:5px 7px;border-radius:8px;border:1px solid #2a2d36;}",
    ".yx-tag-lvlab{font-size:10px;letter-spacing:.4px;color:#7d8396;}",
    ".yx-tag-cats{display:flex;flex-wrap:wrap;gap:4px;}",
    ".yx-tag-chips{display:flex;flex-wrap:wrap;gap:4px;max-height:none;overflow:visible;padding:0;}",
    ".yx-tag-cat{padding:4px 10px;font-size:12.5px;border-radius:6px;background:#1e2129;border:1px solid #2c303b;color:#c2c8d6;display:inline-flex;gap:5px;align-items:center;}",
    ".yx-tag-cat:hover{background:#262b37;color:#e9f1ff;}",
    ".yx-tag-cat.yx-tag-cat-on{background:#22406f;border-color:#4d8fe8;color:#eaf2ff;}",
    ".yx-tag-cat-num{font-size:10px;color:#767c8d;}",
    ".yx-tag-lv3{flex:0 0 auto;min-height:0;}",
    ".yx-tag-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:6px;min-height:0;overflow:visible;align-content:flex-start;padding:2px 2px 4px;}",
    ".yx-tag-card{min-height:0;padding:5px 6px 6px;gap:2px;border-radius:7px;border:1px solid #2b2f3a;background:#1d2029;}",
    ".yx-tag-card-cn{font-size:11.5px;line-height:1.35;color:#dfe4ee;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".yx-tag-card-en{font-size:10px;line-height:1.3;color:#8d94a8;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".yx-tag-card-mid{font-size:9.5px;color:#6f7586;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".yx-tag-card-thumb{width:100%;height:56px;object-fit:cover;border-radius:5px;display:block;background:#12151c;border:1px solid #2b2f3a;}",
    ".yx-tag-act{font-size:10px;padding:0 5px;height:16px;line-height:16px;border-radius:4px;border:1px solid #333846;background:#20242e;color:#c6ccdb;}",
    ".yx-editor-tags{display:flex;flex-direction:column;min-height:0;flex:1 1 auto;overflow:hidden;}",
    ".yx-editor-taghost{overflow:visible;}",
    ".yx-editor-topwrap{flex:0 0 auto;}",
    ".yx-editor-area{height:172px;min-height:120px;resize:vertical;}",
    ".yx-editor-left{max-height:200px;overflow-y:auto;}",
  ].join("");
  const TAG_CSS_EXTRA = [
    ".yx-tag-card{overflow:visible;}",
    ".yx-tag-acts{display:none;position:absolute;left:0;right:0;bottom:100%;z-index:30;justify-content:center;align-items:center;gap:4px;margin:0;padding:3px 4px;background:#1a2230;border:1px solid #33405a;border-radius:8px;box-shadow:0 6px 14px rgba(0,0,0,.45);white-space:nowrap;}",
    ".yx-tag-card:hover .yx-tag-acts{display:flex;}",
    ".yx-tag-act{display:inline-flex;align-items:center;justify-content:center;font-size:10.5px;line-height:1;padding:5px 8px;border-radius:5px;border:1px solid #35507a;background:#233247;color:#cfe0ff;white-space:nowrap;cursor:pointer;}",
    ".yx-tag-act:hover{background:#2d4363;border-color:#4a7bd0;color:#fff;}",
    ".yx-tag-card-thumb{height:auto !important;aspect-ratio:1 / 1;width:100%;position:relative;}",
    ".yx-tag-card-thumb .yx-tag-thumb{width:100%;height:100%;object-fit:cover;}",
    ".yx-tag-card-thumb-empty{height:auto !important;aspect-ratio:1 / 1;}",
    ".yx-mini-menu{display:flex;flex-direction:column;gap:2px;min-width:118px;padding:5px;background:#161d29;border:1px solid #33405a;border-radius:9px;box-shadow:0 8px 20px rgba(0,0,0,.5);}",
    ".yx-mini-item{padding:6px 9px;border:1px solid transparent;border-radius:6px;background:transparent;color:#cfe0ff;font-size:12px;text-align:left;cursor:pointer;}",
    ".yx-mini-item:hover{background:#233247;border-color:#35507a;color:#fff;}",
    ".yx-tag-lv3{flex:0 0 auto;}",
    ".yx-tag-list{overflow:visible;}",
    ".yx-tag-sel-on{border-color:#3f8f5f !important;background:#14261c !important;color:#c9ecd6 !important;}",
    ".yx-tag-tabs{gap:6px;align-items:center;}",
    ".yx-tag-tab{font-size:13.5px;padding:7px 14px;line-height:1;white-space:nowrap;}",
    ".yx-tag-crow .yx-tag-lvlab{font-size:12.5px;}",
    ".yx-tag-lv1 .yx-tag-lvlab{font-size:13px;}",
    ".yx-tag-lv2chip{font-size:11.5px;}",
    ".yx-tag-lv2chip-on{border-color:#4a86c8;background:#1b2b40;color:#dbe8ff;}",
    ".yx-tag-lv2chip-parent-on{border-color:#3f7a63;background:#152a22;color:#c8e8d8;}",
    ".yx-tag-tabadd{font-size:13px;}",
    ".yx-tag-title{font-size:13px;}",
    ".yx-tag-card-thumb{position:relative;}"
  , ".yx-tag-card-thumb-empty{background:#0c0e13;border:1px dashed #333a48;color:#5f6779;}"
  , ".yx-tag-card-thumb-empty:hover{border-color:#4a7bd0;color:#8fb3f0;}"
  , ".yx-tag-card-thumb .yx-tag-pv-add{font-size:24px;line-height:1;color:#ffffff;}",
    ".yx-tag-pv-add{position:absolute;left:0;top:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;font-size:10px;color:#8fa3c4;background:#12151c;border:1px dashed #33405a;border-radius:5px;}",
    ".yx-tag-pv-add:hover{color:#cfe0ff;border-color:#4a86c8;background:#141b26;}",
    ".yx-tag-act-warn{color:#ff7676;border-color:#7a2f2f;background:#2c1a1a;}",
    ".yx-editor-grow{flex:1 1 auto;}",
    ".yx-tag-acts-float{position:fixed;z-index:100060;display:none;align-items:center;gap:4px;padding:3px 5px;background:#1a2230;border:1px solid #33405a;border-radius:8px;box-shadow:0 6px 16px rgba(0,0,0,.5);white-space:nowrap;}",
    ".yx-tag-acts-float .yx-tag-act{display:inline-flex;align-items:center;font-size:10.5px;padding:5px 8px;border-radius:5px;border:1px solid #35507a;background:#233247;color:#cfe0ff;cursor:pointer;}",
    ".yx-tag-acts-float .yx-tag-act:hover{background:#2c4162;border-color:#4a7bd0;color:#eaf2ff;}",
    ".yx-tag-acts-float .yx-tag-act.yx-tag-act-warn{color:#ff7676;border-color:#7a2f2f;background:#2c1a1a;}",
    ".yx-tag-card-thumb-empty .yx-tag-pv-add{opacity:1;display:flex;align-items:center;justify-content:center;font-size:26px;line-height:1;color:#ffffff;background:transparent;border:0;}",
    ".yx-tag-lv2chip.yx-tag-lv2chip-on{background:#2c3a22;border-color:#7f9a4a;color:#e8f5cf;}",
    ".yx-tag-lv1 .yx-tag-lv2chip.yx-tag-lv2chip-on{background:#3a2c18;border-color:#a8792c;color:#ffe3b0;}",
  ].join("");

  const SKIN_CSS_EDITOR = `
/* ==================== 皮肤层 · 提示词编辑库 / Tag 库 / 各类小弹窗 ==================== */
.yx-editor{background:linear-gradient(180deg,#161b24,#10141b);border-color:#333d4e;border-radius:14px;
  box-shadow:0 32px 92px rgba(0,0,0,.72),0 0 0 1px rgba(120,150,200,.06);}
.yx-editor-head{background:linear-gradient(180deg,#1d2431,#171d27);border-bottom-color:#2b3444;}
.yx-editor-title{color:#f3f7ff;letter-spacing:.3px;}
.yx-editor-count{color:#93a0b8;}
.yx-editor-topwrap{background:rgba(20,25,34,.55);border-bottom-color:#2b3444;}
.yx-editor-foot{background:linear-gradient(180deg,#1c2331,#171d27);border-top-color:#2b3444;}
.yx-editor-left,.yx-editor-right{background:linear-gradient(180deg,#171c25,#141820);border-color:#2b3444;}
.yx-editor-colhead{background:rgba(29,36,49,.8);border-bottom-color:#2b3444;color:#9dabc2;letter-spacing:.3px;}
.yx-editor-area{background:#101520;border-color:#2f3a4c;border-radius:9px;}
.yx-editor-area:focus{border-color:#4f8cff;box-shadow:0 0 0 3px rgba(79,140,255,.16);}
.yx-editor-obj{border-radius:9px;}
.yx-editor-obj:hover{background:linear-gradient(90deg,rgba(79,140,255,.13),rgba(79,140,255,.03));}
.yx-editor-obj-on{background:linear-gradient(90deg,rgba(79,140,255,.24),rgba(79,140,255,.08));
  border-color:#4f8cff;box-shadow:0 0 0 1px rgba(79,140,255,.3);}
.yx-editor-btn-ok{background:linear-gradient(180deg,#3f7cff,#2b5fd9);border-color:#67a0ff;color:#fff;
  box-shadow:0 3px 12px rgba(40,95,220,.38);}
.yx-editor-setbtn:hover{background:linear-gradient(180deg,#22355a,#1a2b48);border-color:#4f8cff;color:#eaf2ff;}
/* 页签 */
.yx-tag-tabs{background:rgba(19,24,32,.85);border-color:#2b3444;}
.yx-tag-tab{background:linear-gradient(180deg,#222a38,#1a2029);border-color:#333d4e;color:#cfd9e9;}
.yx-tag-tab:hover{background:linear-gradient(180deg,#293341,#202734);color:#ecf2ff;}
.yx-tag-tab-on{background:linear-gradient(180deg,#33578f,#26426e);border-color:#4f8cff;color:#fff;
  box-shadow:0 0 0 1px rgba(79,140,255,.3);}
.yx-tag-tabadd{background:rgba(30,37,49,.6);border-color:#3a4760;color:#9dabc2;}
/* 分类行 */
.yx-tag-cat{background:linear-gradient(180deg,#222936,#1b212b);border-color:#2e3745;color:#c8d1e1;}
.yx-tag-cat:hover{background:linear-gradient(180deg,#283140,#202834);border-color:#42567a;color:#eef4ff;}
.yx-tag-cat.yx-tag-cat-on{background:linear-gradient(180deg,#2b4773,#22375c);border-color:#4f8cff;color:#eaf2ff;
  box-shadow:0 0 0 1px rgba(79,140,255,.28);}
/* 四层容器 */
.yx-tag-lv0{background:linear-gradient(180deg,#1c222c,#171c25);border-color:#2b3444;}
.yx-tag-lv1{background:linear-gradient(180deg,#1b2534,#171e29);border-color:#2b3d52;}
.yx-tag-lv2{background:linear-gradient(180deg,#1b2926,#16211f);border-color:#2c4a42;}
.yx-tag-lv3{background:linear-gradient(180deg,#1d222c,#181c24);border-color:#303442;}
.yx-tag-lv1 .yx-tag-lvlab{background:linear-gradient(180deg,#24374f,#1d2c3f);color:#aecbe8;}
.yx-tag-lv2 .yx-tag-lvlab{background:linear-gradient(180deg,#24463d,#1c352e);color:#aed6c6;}
.yx-tag-lv3 .yx-tag-lvlab{background:linear-gradient(180deg,#2d3344,#252a37);color:#bcc4d8;}
/* Tag 卡片 */
.yx-tag-card{background:linear-gradient(180deg,#222937,#1b2030);border-color:#303a4c;border-radius:9px;}
.yx-tag-card:hover{border-color:#4f8cff;background:linear-gradient(180deg,#283040,#202736);
  box-shadow:0 5px 16px rgba(0,0,0,.42),0 0 0 1px rgba(79,140,255,.18);}
.yx-tag-card-on{background:linear-gradient(180deg,#233250,#1b2740);border-color:#4f8cff;
  box-shadow:0 0 0 1px rgba(79,140,255,.35);}
.yx-tag-card-thumb{background:#10141b;border-color:#2c3444;}
.yx-tag-card-thumb-empty{background:#0e1219;border-color:#333d4e;color:#657086;}
.yx-tag-lv2chip{background:linear-gradient(180deg,#1c222c,#171c24);border-color:#2c3444;}
.yx-tag-lv2chip:hover{background:linear-gradient(180deg,#232b38,#1c222d);border-color:#3f5474;}
.yx-tag-lv2chip-on{background:linear-gradient(180deg,#233250,#1b2740);border-color:#4f8cff;color:#dbe8ff;}
.yx-tag-lv2chip.yx-tag-lv2chip-on{background:linear-gradient(180deg,#2f3d24,#27321e);border-color:#829e4d;color:#eaf6d3;}
.yx-tag-lv1 .yx-tag-lv2chip.yx-tag-lv2chip-on{background:linear-gradient(180deg,#3d2f1a,#332716);border-color:#ac7d2e;color:#ffe6b6;}
/* 卡片的浮动操作条 */
.yx-tag-acts,.yx-tag-acts-float,.yx-mini-menu{background:linear-gradient(180deg,#1e2635,#171d28);border-color:#3a4760;
  box-shadow:0 12px 30px rgba(0,0,0,.58);}
.yx-tag-act{background:linear-gradient(180deg,#27354d,#1f2a3d);border-color:#3a5680;color:#d0e1ff;}
.yx-tag-act:hover{background:linear-gradient(180deg,#304463,#26354e);border-color:#4a7bd0;color:#fff;}
.yx-mini-item:hover{background:linear-gradient(90deg,rgba(79,140,255,.24),rgba(79,140,255,.06));border-color:#3a5680;color:#fff;}
/* 编辑库里的各类小弹窗 */
.yx-tagact-box,.yx-pv-box,.yx-set-box{background:linear-gradient(180deg,#181f2b,#12161f);border-color:#333d4e;
  border-radius:14px;box-shadow:0 26px 72px rgba(0,0,0,.68);}
.yx-set-head{background:linear-gradient(180deg,#1f2735,#19202c);border-bottom-color:#2b3444;}
.yx-set-tab{background:linear-gradient(180deg,#232b39,#1b222e);border-color:#333d4e;color:#b6c1d4;}
.yx-set-tab.yx-set-tab-on{background:linear-gradient(180deg,#2b4773,#22375c);border-color:#4f8cff;color:#eaf2ff;}
.yx-set-input{background:#101520;border-color:#2f3a4c;color:#e2e8f3;}
.yx-set-sep{background:#2b3444;}
.yx-pv-body{background:#0e1219;border-radius:10px;}
.yx-pv-img{border-radius:8px;box-shadow:0 8px 26px rgba(0,0,0,.5);}
/* 跟随可拖动的编辑库大小，不缩短大窗口的描述区。 */
.yx-editor{box-sizing:border-box;container:yx-editor / size;}
.yx-editor-head,.yx-editor-foot{flex:none;}
.yx-editor-count,.yx-editor-note,.yx-editor-fhint{color:#a9b8cc;}
.yx-editor-count,.yx-editor-note{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.yx-editor-obj-on .yx-editor-objnum{font-weight:700;color:#d4e4ff;}
.yx-editor-sync{padding-left:10px;border-left:1px solid #414d60;color:#bad2f6;white-space:nowrap;}
.yx-editor-sync + button + button{margin-right:4px;}
.yx-editor-foot .yx-tag-act-warn{color:#ff9b98;border-color:#a14c49;background:#402224;}
.yx-editor-taghead .yx-tag-tabs{flex:0 1 auto;min-width:0;overflow-x:auto;scrollbar-width:thin;overscroll-behavior:contain;}
.yx-tag-tabs > button{flex:none;}
.yx-tag-tabs .yx-tag-tabadd{width:auto;padding:0 6px;white-space:nowrap;font-size:11px;}
.yx-tag-title{flex:1 5 auto;}
.yx-tag-row:empty{display:none;}
.yx-tag-crow{min-width:0;}
.yx-tag-row{flex-wrap:wrap;}
.yx-tag-card-thumb .yx-tag-thumb,.yx-tag-card-thumb .yx-tag-pv-add{margin-left:0;}
.yx-tag-lv3head .yx-tag-lvlab{overflow:hidden;text-overflow:ellipsis;}
.yx-tag-lv3count{white-space:nowrap;}
.yx-bk-modal .yx-set-title{margin-right:auto;}
.yx-bk-modal .yx-set-foot{display:flex;justify-content:flex-end;padding:6px 12px 10px;}
@container yx-editor (max-height:740px){
  .yx-editor-topwrap{padding-block:6px;}
  .yx-editor-area{height:124px;min-height:88px;}
  .yx-editor-left{max-height:150px;}
  .yx-editor .yx-pal-tools{padding-block:4px;}
  .yx-editor-tags{padding-block:5px;gap:4px;}
  .yx-editor-foot{padding-block:7px;}
  .yx-tag-row > .yx-tag-crow{flex-direction:row;align-items:flex-start;border:0;padding:1px;gap:6px;}
  .yx-tag-crow .yx-tag-lvlab{font-size:11px;line-height:20px;}
  .yx-tag-card-thumb{max-width:96px;margin-inline:auto;}
}
@container yx-editor (max-height:650px){
  .yx-editor-body:has(.yx-tag-pv input:checked) .yx-editor-area{height:88px;}
  .yx-editor-body:has(.yx-tag-pv input:checked) .yx-editor-left{max-height:114px;}
  .yx-tag-card-thumb{max-width:64px;}
}
@container yx-editor (max-height:580px){
  .yx-editor-area{height:78px;min-height:60px;}
  .yx-editor-left{max-height:104px;}
  .yx-editor-head,.yx-editor-foot{padding-block:5px;}
}
@container yx-editor (max-width:910px){
  .yx-editor-left{width:190px;}
  .yx-editor-fields .yx-editor-field:nth-child(2){flex-basis:36%;}
  .yx-editor-foot{gap:6px;padding-inline:9px 16px;}
  .yx-editor-foot .yx-editor-btn{padding-inline:8px;}
  .yx-editor-note{white-space:normal;line-height:1.35;}
}
@container yx-editor (max-width:700px){
  .yx-editor-foot,.yx-editor-head{flex-wrap:wrap;gap:4px;}
  .yx-editor-note{flex-basis:100%;}
  .yx-editor-left{width:28%;}
  .yx-editor-fieldbar{gap:3px;}
  .yx-editor-fhint{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
}
`;

  const ensureEditorStyle = () => {
    if (editorStyleEl || typeof document === "undefined") return;
    editorStyleEl = document.createElement("style");
    editorStyleEl.id = "yx-editor-style";
    editorStyleEl.textContent = EDITOR_CSS + TAG_CSS_EXTRA + SKIN_CSS_EDITOR;
    document.head.appendChild(editorStyleEl);
  };

  const editorBoxes = () => S.boxes.filter(Boolean);
  const editorSummary = (box) => {
    const desc = String(box.desc || "").trim();
    if (desc) return desc.replace(/\s+/g, " ").slice(0, 40);
    const text = String(box.text || "").trim();
    return text ? text.replace(/\s+/g, " ").slice(0, 40) : "（空）";
  };

  // ---------- Tag 库：内置标签（WeiLin，MIT）+ 角色库（Penna，MIT）+ 我的标签 ----------
// ===== 提示词编辑库 · Tag 库（标签 / 角色库 / 我的 / 自定义库；四级纵向；可编辑移动删除）=====
const TAGDATA_URL = "/moss_yxbox/data/tags_cn.json";
const CHARDATA_URL = "/moss_yxbox/data/characters.json.gz";
const tagLib = {
  groups: null, tagsError: "", tagsLoading: false,
  chars: null, charsBySeries: null, seriesList: null, charsError: "", charsLoading: false,
  lib: "tags", cat: "", sub: "", series: "", q: "", dom: null, head: null,
  mine: null, libs: null, error: "",
  selectMode: false,
  // 多选筛选：各级「点亮」的项各自记在 Set/Map 里，切库回来不丢；cat/sub/series/sel 仍保留为「当前主选」
  catSel: new Set(), subSel: new Set(), seriesSel: new Set(), libSelMap: new Map(),
};
const tagLibSel = new Set();
const tagSubKey = (cat, sub) => String(cat) + "\u0001" + String(sub);
const tagSubPair = (key) => {
  const text = String(key || "");
  const at = text.indexOf("\u0001");
  return at < 0 ? ["", text] : [text.slice(0, at), text.slice(at + 1)];
};
const libSelSet = () => {
  const id = String(tagLib.lib || "");
  if (!tagLib.libSelMap.has(id)) tagLib.libSelMap.set(id, new Set());
  return tagLib.libSelMap.get(id);
};
const libSelPathsOf = (set) => Array.from(set || []).map((key) => {
  const parsed = tagLibKeyParse(key);
  return parsed && parsed.path ? parsed.path : null;
}).filter(Boolean);
const libSelDeepPaths = () => {
  const paths = libSelPathsOf(libSelSet());
  if (!paths.length) return [];
  const depth = paths.reduce((max, path) => Math.max(max, path.length), 1);
  return paths.filter((path) => path.length === depth);
};
// cat/sub/series/sel 是旧字段，继续表示「当前主选」：新增、移动、删除等流程都按它取上下文
const syncTagLegacy = () => {
  tagLib.cat = Array.from(tagLib.catSel)[0] || "";
  const subs = Array.from(tagLib.subSel);
  tagLib.sub = subs.length ? tagSubPair(subs[0])[1] : "";
  tagLib.series = Array.from(tagLib.seriesSel)[0] || "";
  const deep = libSelDeepPaths();
  tagLib.sel = deep.length ? deep[0].slice() : [];
};
const toggleInSet = (set, value) => {
  if (set.has(value)) { set.delete(value); return false; }
  set.add(value);
  return true;
};

const lowerOf = (text) => String(text || "").toLowerCase();

const fetchJsonFile = async (url) => {
  const api = globalThis.api;
  if (api && typeof api.fetchApi === "function") {
    const res = await api.fetchApi(url);
    if (!res || !res.ok) throw new Error("HTTP " + (res && res.status));
    return await res.json();
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  return await res.json();
};

const fetchGzipJson = async (url) => {
  let buf = null;
  const api = globalThis.api;
  if (api && typeof api.fetchApi === "function") {
    const res = await api.fetchApi(url);
    if (!res || !res.ok) throw new Error("HTTP " + (res && res.status));
    buf = await res.arrayBuffer();
  } else {
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    buf = await res.arrayBuffer();
  }
  if (typeof DecompressionStream !== "function") throw new Error("当前浏览器不支持 gzip 解压");
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
};

// ── 自定义层（重命名 / 移动 / 删除 / 新增 / 自定义库），存 user 目录 tags_custom.json ──
const tagOver = {
  loaded: false, loading: false,
  mine: [], libs: [], fav: [], rename: {}, removed: {}, moved: {}, added: {},
};
const keyCat = (lib, cat) => lib + "|cat|" + cat;
const keySub = (lib, cat, sub) => lib + "|sub|" + cat + "|" + sub;
const keyTag = (lib, cat, sub, tag) => lib + "|tag|" + cat + "|" + sub + "|" + tag;
const keySeries = (series) => "chars|series|" + series;
const keyChar = (name) => "chars|char|" + name;
const keyMine = (tag) => "mine|tag|" + tag;
const keyLib = (id) => "lib:" + id;
const keyLibCat = (id, cat) => "lib:" + id + "|cat|" + cat;
const keyLibTag = (id, cat, tag) => "lib:" + id + "|tag|" + cat + "|" + tag;

const overRename = (key) => tagOver.rename[key] || null;
const overIsRemoved = (key) => !!tagOver.removed[key];
const overMoved = (key) => tagOver.moved[key] || null;
const overAdded = (key) => (Array.isArray(tagOver.added[key]) ? tagOver.added[key] : []);

const tagOverPayload = () => ({
  v: 4,
  mine: tagOver.mine || [],
  fav: tagOver.fav || [],
  libs: tagOver.libs || [],
  rename: tagOver.rename || {},
  removed: tagOver.removed || {},
  moved: tagOver.moved || {},
  added: tagOver.added || {},
});

const saveTagOver = () => {
  if (!tagOver.loaded) {
    showToast("标签库尚未读完，暂不覆盖现有存档");
    return false;
  }
  serverStorePut("tags_custom", tagOverPayload()).then((ok) => {
    if (!ok) showToast("标签库保存失败，请检查存档目录后重试");
  });
  try { globalThis.__yxTagOverSnapshot = JSON.stringify(tagOverPayload()); } catch (error) { /* 忽略 */ }
  return true;
};

const loadTagOver = () => {
  if (tagOver.loaded || tagOver.loading) return;
  tagOver.loading = true;
  tagOver.loadError = "";
  renderTagLib();
  serverStoreGet("tags_custom", true)
    .then((data) => {
      if (data && typeof data === "object") {
        if (Array.isArray(data.mine)) tagOver.mine = data.mine.map((x) => (typeof x === "string" ? { t: x, cn: "" } : { t: String((x && x.t) || ""), cn: String((x && x.cn) || "") })).filter((x) => x.t);
        else if (Array.isArray(data.tags)) tagOver.mine = data.tags.map((t) => ({ t: String(t || ""), cn: "" })).filter((x) => x.t);
        if (Array.isArray(data.libs)) tagOver.libs = data.libs;
        const rn = data.rename || data.renamed;
        if (rn && typeof rn === "object") tagOver.rename = rn;
        if (data.removed && typeof data.removed === "object") tagOver.removed = data.removed;
        if (data.moved && typeof data.moved === "object") tagOver.moved = data.moved;
        if (data.added && typeof data.added === "object") tagOver.added = data.added;
        if (Array.isArray(data.fav)) tagOver.fav = data.fav;
        if (Array.isArray(data.libs)) tagOver.libs = data.libs.map(libMigrate).filter(Boolean);
      }
    })
    .then(() => {
      tagOver.loaded = true;
      tagOver.loading = false;
      tagLib.mine = tagOver.mine;
      tagLib.libs = tagOver.libs;
      renderTagLib();
    })
    .catch((error) => {
      tagOver.loading = false;
      tagOver.loadError = String(error?.message || error || "读取失败");
      renderTagLib();
    });
};
const loadMine = loadTagOver;
const saveMine = () => saveTagOver();

const loadTagLib = () => {
  if (tagLib.groups || tagLib.tagsLoading) return;
  tagLib.tagsLoading = true;
  tagLib.tagsError = "";
  renderTagLib();
  fetchJsonFile(TAGDATA_URL)
    .then((data) => {
      tagLib.groups = Array.isArray(data && data.groups) ? data.groups : [];
      const first = tagLib.groups[0];
      // 首次载入默认点亮第一个一级分类；用户手动全部取消后不再自动点亮
      if (!tagLib.catSel.size && first) tagLib.catSel.add(String(first.n || ""));
      syncTagLegacy();
    })
    .catch((error) => {
      tagLib.tagsError = "标签数据读取失败：" + (error && error.message ? error.message : String(error));
    })
    .then(() => {
      tagLib.tagsLoading = false;
      renderTagLib();
    });
};

const loadCharLib = () => {
  if (tagLib.chars || tagLib.charsLoading) return;
  tagLib.charsLoading = true;
  tagLib.charsError = "";
  renderTagLib();
  fetchGzipJson(CHARDATA_URL)
    .then((data) => {
      const rows = Array.isArray(data && data.rows) ? data.rows : [];
      const bySeries = new Map();
      for (const row of rows) {
        const series = String(row[1] || "");
        if (!bySeries.has(series)) bySeries.set(series, []);
        bySeries.get(series).push(row);
      }
      tagLib.chars = rows;
      tagLib.charsBySeries = bySeries;
      tagLib.seriesList = Array.from(bySeries.entries())
        .map((pair) => ({ name: pair[0], count: pair[1].length }))
        .sort((a, b) => b.count - a.count);
    })
    .catch((error) => {
      tagLib.charsError = "角色库读取失败：" + (error && error.message ? error.message : String(error));
    })
    .then(() => {
      tagLib.charsLoading = false;
      renderTagLib();
    });
};

// ── 取数：当前库的分级结构 ────────────────────────────────────────────────
const libList = () => {
  const extra = (Array.isArray(tagOver.libs) ? tagOver.libs : []).filter((lib) => lib && lib.name);
  return extra;
};
const libById = (id) => libList().find((lib) => String(lib.id) === String(id)) || null;
const LSEP = "\u0001";
const libLevelsOf = (lib) => Math.max(1, Math.min(6, Number(lib && lib.levels) || 2));
const libMigrate = (raw) => {
  if (!raw || typeof raw !== "object" || !String(raw.name || "").trim()) return null;
  const id = String(raw.id || ("u" + Math.random().toString(36).slice(2, 8)));
  const cats = [];
  const tags = [];
  const migrated = Array.isArray(raw.cats) && raw.cats.every((c) => c && Array.isArray(c.p));
  if (migrated) {
    for (const c of raw.cats) cats.push({ p: c.p.map((x) => String(x)) });
    for (const row of raw.tags || []) {
      if (!row || !Array.isArray(row.p)) continue;
      const t = String(row.t || "").trim();
      if (t) tags.push({ p: row.p.map((x) => String(x)), t, cn: String(row.cn || "") });
    }
    return { id, name: String(raw.name), levels: Math.max(1, Math.min(6, Number(raw.levels) || 2)), cats, tags };
  }
  for (const c of raw.cats || []) {
    const name = String((c && c.name) || "").trim();
    if (name) cats.push({ p: [name] });
    for (const row of (c && c.tags) || []) {
      const t = String((row && row.t) || "").trim();
      if (t) tags.push({ p: name ? [name] : [], t, cn: String((row && row.cn) || "") });
    }
  }
  return { id, name: String(raw.name), levels: 2, cats, tags };
};
const libCatKey = (id, p) => "lib:" + id + "|cat|" + p.join(LSEP);
const libTagKey = (id, p, t) => "lib:" + id + "|tag|" + p.join(LSEP) + LSEP + t;
const pathSame = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const pathUnder = (p, prefix) => prefix.length <= p.length && prefix.every((x, i) => x === p[i]);
const libTagCount = (found, prefix) => (found.tags || []).filter((row) => pathUnder(row.p, prefix)).length;
const libCatItems = (found, depth, prefix) => (found.cats || [])
  .filter((c) => c.p.length === depth && pathUnder(c.p, prefix))
  .map((c) => ({ key: libCatKey(found.id, c.p), name: c.p[c.p.length - 1], count: libTagCount(found, c.p), path: c.p }));
const libLeafRows = (found, prefix) => (found.tags || [])
  .filter((row) => row.p.length === libLevelsOf(found) - 1 && pathSame(row.p, prefix));
const libPrefix = () => (Array.isArray(tagLib.sel) ? tagLib.sel : []);
const libPick = (libId) => { tagLib.lib = libId; syncTagLegacy(); };

const tagsOfSub = (sub) => (Array.isArray(sub && sub.t) ? sub.t.length : 0);
const tagsOfGroup = (group) => (Array.isArray(group && group.s) ? group.s.reduce((sum, sub) => sum + tagsOfSub(sub), 0) : 0);

const lv1List = () => {
  const lib = tagLib.lib;
  if (lib === "chars") {
    const list = (tagLib.seriesList || [])
      .map((item) => ({ name: String(item.name || ""), count: item.count }))
      .filter((item) => item.name && !overIsRemoved(keySeries(item.name)));
    for (const add of tagOver.added["chars|series"] || []) {
      const name = String(add.t || "");
      if (name && !list.some((item) => item.name === name)) list.push({ name, count: 0 });
    }
    return list.map((item) => ({ key: keySeries(item.name), name: item.name, show: overShowName(keySeries(item.name), item.name), count: item.count }));
  }
  if (lib === "mine") return [];
  if (lib.startsWith("lib:")) return [];
  const list = (tagLib.groups || [])
    .map((group) => ({ name: String(group.n || ""), count: tagsOfGroup(group) }))
    .filter((item) => item.name && !overIsRemoved(keyCat("tags", item.name)));
  for (const add of tagOver.added["tags|cat|"] || []) {
    const name = String(add.t || "");
    if (name && !list.some((item) => item.name === name)) list.push({ name, count: 0 });
  }
  return list.map((item) => ({ key: keyCat("tags", item.name), name: item.name, show: overShowName(keyCat("tags", item.name), item.name), count: item.count }));
};

const lv2List = () => {
  const lib = tagLib.lib;
  if (lib.startsWith("lib:")) return [];
  if (lib !== "tags") return [];
  const groups = tagLib.groups || [];
  // 多选：点亮多个一级分类时，二级行 = 这些分类下所有子分类的并集；一个都没点亮就列全部
  const catNames = tagLib.catSel.size
    ? Array.from(tagLib.catSel)
    : groups.map((group) => String(group.n || "")).filter(Boolean);
  const out = [];
  for (const catName of catNames) {
    const group = groups.find((g) => String(g.n || "") === catName);
    const subs = group && Array.isArray(group.s) ? group.s : [];
    for (const sub of subs) {
      const name = String(sub.n || "");
      if (!name) continue;
      if (overIsRemoved(keySub("tags", catName, name))) continue;
      out.push({
        key: keySub("tags", catName, name),
        cat: catName,
        name,
        show: overShowName(keySub("tags", catName, name), name),
        count: tagsOfSub(sub),
      });
    }
    for (const add of tagOver.added[keyCat("tags", catName)] || []) {
      const name = String(add.t || "");
      if (!name) continue;
      if (out.some((item) => item.cat === catName && item.name === name)) continue;
      out.push({
        key: keySub("tags", catName, name),
        cat: catName,
        name,
        show: overShowName(keySub("tags", catName, name), name),
        count: 0,
      });
    }
  }
  return out;
};

const tagRows = () => {
  const q = lowerOf(tagLib.q).trim();
  const out = [];
  const push = (row) => { out.push(row); };
  const lib = tagLib.lib;
  if (lib === "mine") {
    for (const row of tagLibFavList()) {
      const key = row.key || keyMine(row.t);
      if (overIsRemoved(key)) continue;
      const rn = overRename(key);
      const tag = rn && rn.t ? rn.t : row.t;
      const cn = rn && rn.cn ? rn.cn : row.cn || "";
      if (q && !(lowerOf(tag).includes(q) || lowerOf(cn).includes(q))) continue;
      push({ key, tag, cn, mid: row.mid || "", kind: row.kind || "fav", lib, cat: "", sub: "", appearance: row.app || "", clothing: row.cloth || "", series: row.mid || "" });
    }
    return out;
  }
  if (lib === "chars") {
    // 多选：点亮多个作品系列时，角色列表 = 这些系列角色的并集
    const seriesNames = Array.from(tagLib.seriesSel);
    for (const series of seriesNames) {
      const rows = (tagLib.charsBySeries && tagLib.charsBySeries.get(series)) || [];
      for (const row of rows) {
        const name = String(row[0] || "");
        const key = keyChar(name);
        if (overIsRemoved(key)) continue;
        const rn = overRename(key);
        const shownName = rn && rn.t ? rn.t : name;
        const aliases = rn && rn.cn ? rn.cn : String(row[2] || "");
        const app = String(row[3] || "");
        const cloth = String(row[4] || "");
        const mv = overMoved(key);
        const effSeries = mv && mv.cat ? mv.cat : String(row[1] || "");
        if (effSeries !== series) continue;
        if (q && !(lowerOf(shownName).includes(q) || lowerOf(aliases).includes(q) || lowerOf(app).includes(q) || lowerOf(effSeries).includes(q) || lowerOf(cloth).includes(q))) continue;
        push({ key, tag: shownName, cn: aliases, mid: app, kind: "chars", lib, cat: effSeries, sub: "", series: effSeries, appearance: app, clothing: cloth });
      }
      for (const add of tagOver.added[keySeries(series)] || []) {
        const key = keyChar(add.t);
        if (overIsRemoved(key)) continue;
        const renamed = overRename(key);
        const tag = renamed?.t || add.t, cn = renamed?.cn ?? add.cn ?? "";
        const appearance = renamed?.app ?? add.app ?? "", clothing = renamed?.cloth ?? add.cloth ?? "";
        if (q && ![tag, cn, appearance, clothing, series].some(value => lowerOf(value).includes(q))) continue;
        push({ key, tag, cn, mid: appearance, kind: "chars", lib, cat: series, series, appearance, clothing });
      }
    }
    return out;
  }
  if (lib.startsWith("lib:")) {
    const id = lib.slice(4);
    const found = libById(id);
    if (!found) return out;
    const levels = libLevelsOf(found);
    // 多选：按最深的已点亮层级过滤；只点亮一级分类时，最底层显示它下面的全部标签
    const roots = libSelDeepPaths();
    for (const row of found.tags || []) {
      if (row.p.length !== levels - 1) continue;
      if (roots.length && !roots.some((prefix) => pathUnder(row.p, prefix))) continue;
      const key = libTagKey(id, row.p, row.t);
      if (overIsRemoved(key)) continue;
      const rn = overRename(key);
      const tag = rn && rn.t ? rn.t : row.t;
      const cn = rn && rn.cn ? rn.cn : row.cn || "";
      if (q && !(lowerOf(tag).includes(q) || lowerOf(cn).includes(q))) continue;
      push({ key, tag, cn, mid: row.p.join(" / "), kind: "lib", lib, cat: row.p.join(" / "), sub: "" });
    }
    return out;
  }
  // 内置标签库：三级（分类 → 子分类 → 标签），每一级都支持多选点亮
  const groups = tagLib.groups || [];
  const catNames = tagLib.catSel.size
    ? Array.from(tagLib.catSel)
    : groups.map((group) => String(group.n || "")).filter(Boolean);
  const subKeys = tagLib.subSel;
  let limit = 6000;
  for (const catName of catNames) {
    const group = groups.find((g) => String(g.n || "") === catName);
    if (!group) continue;
    const subs = Array.isArray(group.s) ? group.s : [];
    for (const sub of subs) {
      const subName = String(sub.n || "");
      if (!subName) continue;
      if (overIsRemoved(keySub("tags", catName, subName))) continue;
      if (subKeys.size && !subKeys.has(tagSubKey(catName, subName))) continue;
      for (const item of sub.t || []) {
        const tag = String(item[0] || "");
        const key = keyTag("tags", catName, subName, tag);
        if (overIsRemoved(key)) continue;
        const rn = overRename(key);
        const shownTag = rn && rn.t ? rn.t : tag;
        const cn = rn && rn.cn ? rn.cn : String(item[1] || "");
        const mv = overMoved(key);
        const effCat = mv && mv.cat ? mv.cat : catName;
        const effSub = mv && mv.sub ? mv.sub : subName;
        if (subKeys.size && !subKeys.has(tagSubKey(effCat, effSub))) continue;
        if (q && !(lowerOf(shownTag).includes(q) || lowerOf(cn).includes(q))) continue;
        push({ key: keyTag("tags", effCat, effSub, tag), tag: shownTag, cn, mid: effSub, kind: "tags", lib: "tags", cat: effCat, sub: effSub });
        limit -= 1;
        if (limit <= 0) return out;
      }
    }
  }
  // 不限定二级分类时，手动添加到各子类的标签也参与当前范围的搜索。
  const addedSubs = subKeys.size ? Array.from(subKeys, tagSubPair) : Object.keys(tagOver.added)
    .filter(key => key.startsWith("tags|sub|"))
    .map(key => key.split("|").slice(2));
  for (const pair of addedSubs) {
    const catName = pair[0];
    const subName = pair[1];
    if (!catName || !subName) continue;
    if (tagLib.catSel.size && !tagLib.catSel.has(catName)) continue;
    if (overIsRemoved(keyCat("tags", catName)) || overIsRemoved(keySub("tags", catName, subName))) continue;
    for (const add of tagOver.added[keySub("tags", catName, subName)] || []) {
      const key = keyTag("tags", catName, subName, add.t);
      if (overIsRemoved(key)) continue;
      const renamed = overRename(key);
      const tag = renamed?.t || add.t, cn = renamed?.cn ?? add.cn ?? "";
      if (q && !lowerOf(tag).includes(q) && !lowerOf(cn).includes(q)) continue;
      push({ key, tag, cn, mid: subName, kind: "tags", lib: "tags", cat: catName, sub: subName });
    }
  }
  return out;
};

const tagMatches = () => tagRows();

// ── 插入 ────────────────────────────────────────────────────────────────
const charInsertText = (row) => {
  const parts = [row.tag, row.series, row.appearance, row.clothing]
    .map((x) => String(x || "").trim())
    .filter(Boolean);
  return parts.join(", ");
};

const editorInsertTag = (text) => {
  const value = String(text || "").trim();
  if (!value) return;
  const dom = editorState.dom;
  if (!dom) return;
  const key = dom.lastKey === "text" ? "text" : "desc";
  const area = dom.areas && dom.areas[key];
  if (!editorState.active || editorState.active.lock?.[key] || area?.disabled) return;
  const old = String((area && area.value) || "");
  const selStart = area && typeof area.selectionStart === "number" ? area.selectionStart : old.length;
  const selEnd = area && typeof area.selectionEnd === "number" ? area.selectionEnd : old.length;
  const before = old.slice(0, selStart);
  const after = old.slice(selEnd);
  const needComma = before.trim().length > 0 && !/,\s*$/.test(before) && !/^\s*,/.test(after);
  const insert = (needComma ? ", " : "") + value;
  const next = before + insert + after;
  if (area) {
    area.value = next;
    try { area.selectionStart = area.selectionEnd = before.length + insert.length; } catch (error) { /* 忽略 */ }
  }
  editorWriteField(key, next, true);
};

const tagLibInsert = (row) => {
  if (!row) return;
  const text = row.kind === "chars" ? charInsertText(row) : String(row.tag || "");
  editorInsertTag(text);
};

// ── 选择模式 ────────────────────────────────────────────────────────────
const tagLibSelectedCount = () => tagLibSel.size;
const tagLibToggleSelect = (key) => {
  if (!tagLib.selectMode) return;
  if (!key) return;
  if (tagLibSel.has(key)) tagLibSel.delete(key);
  else tagLibSel.add(key);
  renderTagLib();
};

// ── 编辑 / 移动 / 删除 ──────────────────────────────────────────────────
const tagLibDeleteKeys = (keys) => {
  const list = Array.from(new Set(keys || []));
  if (!list.length) return;
  editorPushUndo();
  // 收藏保留了来源 key；在这里删除只能移出收藏，不能删除原库的同名对象。
  if (tagLib.lib === "mine") {
    const remove = new Set(list);
    tagOver.fav = tagLibFavList().filter(row => !remove.has(row.key || keyMine(row.t)));
    tagLibSel.clear();
    saveTagOver();
    renderTagLib();
    return;
  }
  for (const item of list) {
    const parts = item.split("|");
    const head = parts[0];
    if (head.startsWith("lib:")) {
      const parsed = tagLibKeyParse(item);
      const found = parsed && libById(parsed.id);
      if (!found || !parsed) continue;
      if (parsed.kind === "cat") {
        const target = parsed.path;
        found.cats = (found.cats || []).filter((c) => !pathUnder(c.p, target));
        found.tags = (found.tags || []).filter((row) => !pathUnder(row.p, target));
        const setNow = libSelSet();
        for (const key of Array.from(setNow)) {
          const parsed = tagLibKeyParse(key);
          if (parsed && parsed.path.length >= target.length && pathUnder(parsed.path, target)) setNow.delete(key);
        }
        syncTagLegacy();
      } else if (parsed.kind === "tag") {
        found.tags = (found.tags || []).filter((row) => !(pathSame(row.p, parsed.path) && row.t === parsed.tag));
      }
      continue;
    }
    tagOver.removed[item] = 1;
    const p2 = item.split("|");
    if (p2[0] === "tags") {
      if (p2[1] === "cat") {
        tagLib.catSel.delete(p2[2]);
        for (const key of Array.from(tagLib.subSel)) {
          if (tagSubPair(key)[0] === p2[2]) tagLib.subSel.delete(key);
        }
      }
      if (p2[1] === "sub") tagLib.subSel.delete(tagSubKey(p2[2], p2[3]));
    }
    if (p2[0] === "chars" && p2[1] === "series") tagLib.seriesSel.delete(p2[2]);
    // 自己新增出来的对象：从「新增记录」里真删掉，否则只打隐藏标记它还会被重新列出来
    const added = tagOver.added || {};
    const nameOf = (entry) => String(entry && (entry.t || entry.name) || "");
    const dropFrom = (bucketKey, name) => {
      if (!Object.prototype.hasOwnProperty.call(added, bucketKey)) return;
      const bucket = Array.isArray(added[bucketKey]) ? added[bucketKey] : [];
      added[bucketKey] = bucket.filter((entry) => nameOf(entry) !== name);
    };
    if (p2[0] === "tags" && p2[1] === "cat") {
      const catName = p2[2];
      dropFrom("tags|cat|", catName);
      delete added[keyCat("tags", catName)];
      Object.keys(added).forEach((bucketKey) => {
        if (bucketKey.startsWith("tags|sub|" + catName + "|")) delete added[bucketKey];
      });
    } else if (p2[0] === "tags" && p2[1] === "sub") {
      dropFrom(keyCat("tags", p2[2]), p2[3]);
      delete added[keySub("tags", p2[2], p2[3])];
    } else if (p2[0] === "tags" && p2[1] === "tag") {
      dropFrom(keySub("tags", p2[2], p2[3]), p2[4]);
    } else if (p2[0] === "chars" && p2[1] === "series") {
      dropFrom("chars|series", p2[2]);
      delete added[keySeries(p2[2])];
    } else if (p2[0] === "chars" && p2[1] === "char") {
      dropFrom(keySeries(p2[2]), p2[3]);
    } else if (p2[0] === "mine") {
      tagOver.fav = (tagOver.fav || []).filter((entry) => nameOf(entry) !== p2[2]);
    }
  }
  syncTagLegacy();
  saveTagOver();
  if (tagLibSel && tagLibSel.size) tagLibSel.clear();
  renderTagLib();
};

const tagLibTwoStep = (() => {
  let armed = "";
  let timer = 0;
  let lastBtn = null;
  const reset = () => {
    armed = "";
    if (timer) clearTimeout(timer);
    timer = 0;
    if (lastBtn) {
      lastBtn.textContent = lastBtn.dataset.yxLabel || "删除";
      lastBtn.classList.remove("yx-tag-act-warn");
      lastBtn = null;
    }
  };
  return (key, label, run, btn) => {
    if (armed !== key) {
      reset();
      armed = key;
      lastBtn = btn || null;
      if (lastBtn) {
        if (lastBtn.dataset.yxLabel === undefined) lastBtn.dataset.yxLabel = lastBtn.textContent;
        lastBtn.textContent = "确认";
        lastBtn.classList.add("yx-tag-act-warn");
      }
      timer = setTimeout(reset, 4000);
      showToast("再点一次「确认」就删掉：" + label + "（4 秒内有效）");
      return;
    }
    reset();
    run();
  };
})();

// 删除就地二次确认：第一次点变红色「确认」，第二次才真删
const armConfirm = (btn, onConfirm, text) => {
  if (!btn) return false;
  btn.__yxDisarm?.();
  const label = text || "确认";
  const old = btn.textContent;
  btn.__yxArmed = true;
  btn.textContent = label;
  btn.classList.add("yx-tag-act-warn");
  const disarm = () => {
    clearTimeout(timer);
    btn.__yxArmed = false;
    btn.__yxArmRun = null;
    btn.__yxDisarm = null;
    btn.textContent = old;
    btn.classList.remove("yx-tag-act-warn");
  };
  const timer = setTimeout(disarm, 4000);
  btn.__yxDisarm = disarm;
  btn.__yxArmRun = () => {
    disarm();
    onConfirm();
  };
  return true;
};

const tagLibConfirmSpan = (label, title, onConfirm) => {
  const span = el("span", "yx-tag-cact", label);
  span.title = title || "点一次变确认，再点一次才执行";
  let armed = false;
  let timer = 0;
  const disarm = () => {
    armed = false;
    if (timer) clearTimeout(timer);
    timer = 0;
    span.textContent = label;
    span.classList.remove("yx-tag-act-warn");
  };
  span.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    if (!armed) {
      armed = true;
      span.textContent = "确认";
      span.classList.add("yx-tag-act-warn");
      timer = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    onConfirm();
  });
  return span;
};

const tagLibFavList = () => (Array.isArray(tagOver.fav) ? tagOver.fav : []);

const tagLibFavHas = (row) => {
  const key = String(row && row.key || "");
  const tag = String(row && row.tag || "");
  return (tagOver.fav || []).some((entry) => (key && String(entry.key || "") === key) || (!key && String(entry.t || "") === tag));
};

const tagLibRemoveFav = (row) => {
  const key = String(row && row.key || "");
  const tag = String(row && row.tag || "");
  if (!tagLibFavHas(row)) return false;
  editorPushUndo();
  tagOver.fav = (tagOver.fav || []).filter((entry) => !((key && String(entry.key || "") === key) || (!key && String(entry.t || "") === tag)));
  saveTagOver();
  renderTagLib();
  return true;
};

const tagLibAddFav = (row) => {
  if (!row) return;
  if (!Array.isArray(tagOver.fav)) tagOver.fav = [];
  const hit = tagOver.fav.find((item) => item.key === row.key);
  editorPushUndo();
  const payload = {
    key: row.key || keyTag(row.lib || "tags", row.cat, row.sub, row.tag),
    t: row.tag,
    cn: row.cn || "",
    mid: row.mid || row.series || "",
    kind: row.kind,
    lib: row.lib,
    app: row.appearance || "",
    cloth: row.clothing || "",
  };
  if (hit) Object.assign(hit, payload);
  else tagOver.fav.unshift(payload);
  saveTagOver();
  showToast(hit ? "已在收藏里：" + row.tag : "已收藏：" + row.tag);
  renderTagLib();
};

const openTagMoveDialog = (keys, label) => {
  const list = Array.from(new Set(keys || []));
  if (!list.length) return;
  ensureEditorStyle();
  const overlay = el("div", "yx-modal");
  overlay.style.zIndex = "100006";
  const box = el("div", "yx-tagact-box");
  box.appendChild(el("div", "yx-tagact-title", "移动：" + label));
  box.appendChild(el("div", "yx-tagact-note", "先选目标库：库有几层就出现几个分类选项。可以下拉选已有分类，也可以直接输入新名字（移动时自动新建）。"));
  const libs = [{ id: "tags", name: "原始标签" }, { id: "chars", name: "角色库" }]
    .concat(libList().map((lib) => ({ id: "lib:" + lib.id, name: lib.name })));
  const rowLib = el("div", "yx-set-row");
  rowLib.appendChild(el("span", "yx-set-lab", "库"));
  const libSel = el("select", "yx-set-input");
  for (const item of libs) { const opt = el("option", "", item.name); opt.value = item.id; libSel.appendChild(opt); }
  rowLib.appendChild(libSel);
  box.appendChild(rowLib);
  const host = el("div", "yx-tagact-levels");
  box.appendChild(host);
  const levels = [];
  const targetLib = () => String(libSel.value || "tags");
  const build = () => {
    host.textContent = "";
    levels.length = 0;
    const target = targetLib();
    const isLib = target.startsWith("lib:");
    const found = isLib ? libById(target.slice(4)) : null;
    const depthCount = isLib ? Math.max(0, libLevelsOf(found) - 1) : (target === "tags" ? 2 : 1);
    if (!depthCount) {
      host.appendChild(el("div", "yx-set-note", isLib ? "这个库只有一层：会直接放进库里。" : "角色库只有一层（作品系列）。"));
    }
    for (let depth = 1; depth <= depthCount; depth += 1) {
      const line = el("div", "yx-set-row");
      line.appendChild(el("span", "yx-set-lab", depth === 1 ? "一级分类" : "第 " + depth + " 级分类"));
      const sel = el("select", "yx-set-input");
      const search = el("input", "yx-set-input yx-pick-search");
      search.placeholder = "搜索…";
      const input = el("input", "yx-set-input");
      input.placeholder = "下拉选已有，或输入新名字";
      line.appendChild(search);
      line.appendChild(sel);
      line.appendChild(input);
      host.appendChild(line);
      const cur = { sel, input, search, depth, q: "" };
      const fill = () => {
        const at = levels.indexOf(cur);
        const prefix = [];
        for (let k = 0; k < at; k += 1) {
          const prev = levels[k];
          prefix.push(String(prev.input.value || prev.sel.value || "").trim());
        }
        const keep = String(sel.value || "");
        sel.textContent = "";
        const empty = el("option", "", "（未选）");
        empty.value = "";
        sel.appendChild(empty);
        let names = [];
        if (isLib) {
          names = libCatItems(found, depth, prefix).map((it) => it.name);
        } else if (target === "tags") {
          if (depth === 1) names = (tagLib.groups || []).map((g) => String(g.n || ""));
          else {
            const cat = prefix[0] || "";
            const group = (tagLib.groups || []).find((g) => String(g.n || "") === cat);
            names = ((group && group.s) || []).map((x) => String(x.n || ""));
          }
        } else {
          names = (tagLib.seriesList || []).map((x) => String(x.name || "")).slice(0, 200);
        }
        const needle = String(cur.q || "").trim().toLowerCase();
        if (needle) names = names.filter((name) => String(name).toLowerCase().includes(needle));
        for (const name of names) { const opt = el("option", "", name); opt.value = name; sel.appendChild(opt); }
        if (keep && names.includes(keep)) sel.value = keep;
      };
      cur.search.addEventListener("input", () => { cur.q = String(cur.search.value || ""); fill(); });
      levels.push(cur);
      if (depth > 1) {
        const prev = levels[depth - 2];
        prev.sel.addEventListener("change", fill);
        prev.input.addEventListener("input", fill);
      }
      fill();
    }
  };
  libSel.addEventListener("change", build);
  build();
  const foot = el("div", "yx-tagact-foot");
  const cancel = el("button", "yx-chip", "取消");
  const ok = el("button", "yx-chip yx-chip-main", "移动");
  foot.appendChild(cancel);
  foot.appendChild(ok);
  box.appendChild(foot);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch (error) { /* 忽略 */ } };
  cancel.addEventListener("click", close);
  overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay) close(); });
  ok.addEventListener("click", () => {
    const target = targetLib();
    const names = levels.map((item) => String(item.input.value || item.sel.value || "").trim());
    for (let i = 0; i < names.length; i += 1) {
      if (!names[i] && names.slice(i + 1).some(Boolean)) { showToast("分类要按顺序填：第 " + (i + 1) + " 级不能空"); return; }
    }
    const path = names.filter(Boolean);
    editorPushUndo();
    if (target.startsWith("lib:")) {
      const id = target.slice(4);
      const found = libById(id);
      if (!found) { showToast("目标库不存在"); return; }
      for (let k = 1; k <= path.length; k += 1) {
        const pp = path.slice(0, k);
        if (!(found.cats || []).some((c) => pathSame(c.p, pp))) found.cats.push({ p: pp.slice() });
      }
      for (const item of list) {
        const src = findRowByKey(item);
        if (!src) continue;
        found.tags.push({ p: path.slice(), t: src.tag, cn: src.cn || "" });
        if (item.startsWith("lib:")) {
          const parsed = tagLibKeyParse(item);
          const from = parsed && libById(parsed.id);
          if (from) {
            if (parsed.kind === "tag") from.tags = (from.tags || []).filter((row) => !(pathSame(row.p, parsed.path) && row.t === parsed.tag));
            else {
              from.cats = (from.cats || []).filter((c) => !pathUnder(c.p, parsed.path));
              from.tags = (from.tags || []).filter((row) => !pathUnder(row.p, parsed.path));
            }
          }
        } else {
          tagOver.removed[item] = 1;
        }
      }
      const deepPath = path.slice(0, Math.max(0, libLevelsOf(found) - 1));
      const moveSet = libSelSet();
      moveSet.clear();
      if (deepPath.length) moveSet.add(libCatKey(found.id, deepPath));
      syncTagLegacy();
    } else if (target === "chars") {
      const series = path[0] || "";
      if (!series) { showToast("要选一个作品系列"); return; }
      for (const item of list) {
        const src = findRowByKey(item);
        if (!src) continue;
        const bucket = tagOver.added[keySeries(series)] || [];
        bucket.push({ t: src.tag, cn: src.cn || "", app: src.appearance || "", cloth: src.clothing || "" });
        tagOver.added[keySeries(series)] = bucket;
        const seriesList = tagOver.added["chars|series"] || [];
        if (!seriesList.some((x) => x.t === series)) seriesList.push({ t: series });
        tagOver.added["chars|series"] = seriesList;
        tagOver.removed[item] = 1;
      }
      tagLib.seriesSel.add(series);
      syncTagLegacy();
    } else {
      const cat = path[0] || "";
      const sub = path[1] || "";
      if (!cat) { showToast("一级分类不能为空"); return; }
      for (const item of list) {
        const src = findRowByKey(item);
        if (!src) continue;
        tagOver.moved[item] = { cat, sub, lib: target };
      }
      tagLib.catSel.add(cat);
      if (sub) tagLib.subSel.add(tagSubKey(cat, sub));
      syncTagLegacy();
    }
    saveTagOver();
    tagLibSel.clear();
    close();
    renderTagLib();
  });
};

const findRowByKey = (key) => {
  const rows = tagRows();
  return rows.find((row) => row.key === key) || null;
};

const tagLibEditDialog = (row) => {
  if (!row) return;
  const overlay = el("div", "yx-modal");
  overlay.style.zIndex = "100006";
  const box = el("div", "yx-tagact-box");
  box.appendChild(el("div", "yx-tagact-title", "编辑：" + (row.tag || "")));
  const mkRow = (label, value, placeholder) => {
    const line = el("div", "yx-set-row");
    line.appendChild(el("span", "yx-set-lab", label));
    const input = el("input", "yx-set-input");
    input.value = value || "";
    input.placeholder = placeholder || "";
    line.appendChild(input);
    box.appendChild(line);
    return input;
  };
  const tagIn = mkRow("英文 tag", row.tag, "要插入输入框的英文内容");
  const cnIn = mkRow("中文 / 别名", row.cn, row.kind === "chars" ? "角色的中文名或别名" : "中文说明");
  let appIn = null;
  let clothIn = null;
  if (row.kind === "chars") {
    appIn = mkRow("外貌 tag", row.appearance, "例如 1girl, long hair（逗号分隔）");
    clothIn = mkRow("服装 tag", row.clothing, "例如 santa hat, santa costume");
  }
  const foot = el("div", "yx-tagact-foot");
  const cancel = el("button", "yx-chip", "取消");
  const ok = el("button", "yx-chip yx-chip-main", "保存");
  if (tagLibFavHas(row)) {
    const unpin = el("button", "yx-chip", "取消收藏");
    unpin.type = "button";
    unpin.addEventListener("click", () => {
      tagLibRemoveFav(row);
      close();
      renderTagLib();
      showToast("已取消收藏");
    });
    foot.appendChild(unpin);
  }
  foot.appendChild(cancel);
  foot.appendChild(ok);
  box.appendChild(foot);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch (error) { /* 忽略 */ } };
  cancel.addEventListener("click", close);
  overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay) close(); });
  ok.addEventListener("click", () => {
    editorPushUndo();
    const nextTag = String(tagIn.value || "").trim();
    const nextCn = String(cnIn.value || "").trim();
    if (!nextTag) { showToast("英文 tag 不能为空"); return; }
    const patch = { t: nextTag, cn: nextCn };
    if (appIn) patch.app = String(appIn.value || "").trim();
    if (clothIn) patch.cloth = String(clothIn.value || "").trim();
    tagOver.rename[row.key] = patch;
    if (row.kind === "mine") {
      const target = (tagOver.mine || []).find((item) => keyMine(item.t) === row.key || item.t === row.tag);
      if (target) { target.t = nextTag; target.cn = nextCn; }
    }
    if (row.kind === "chars" && (patch.app !== undefined || patch.cloth !== undefined)) {
      const list = tagOver.mine || [];
      void list;
      // 角色信息单独存一份，避免污染 rename 结构
      if (!tagOver.added["chars|edit"]) tagOver.added["chars|edit"] = [];
      const edits = tagOver.added["chars|edit"];
      const hit = edits.find((item) => item.t === row.key);
      if (hit) { hit.app = patch.app; hit.cloth = patch.cloth; }
      else edits.push({ t: row.key, app: patch.app, cloth: patch.cloth });
    }
    saveTagOver();
    close();
    renderTagLib();
  });
};

const tagLibAddDialog = (lib, cat, sub) => {
  ensureEditorStyle();
  const libName = lib === "tags" ? "原始标签" : lib === "chars" ? "角色库" : lib === "mine" ? "收藏"
    : lib.startsWith("lib:") ? ((libById(lib.slice(4)) || {}).name || "自定义库") : "Tag 库";
  const found = lib.startsWith("lib:") ? libById(lib.slice(4)) : null;
  const prefix = lib.startsWith("lib:") ? libPrefix() : [];
  const levels = found ? Math.max(1, Number(found.levels) || 1) : 0;
  let depth = 1;
  let leaf = true;
  let leafKind = "tag";
  if (lib === "tags") {
    if (sub) { depth = 3; leaf = true; leafKind = "tag"; }
    else if (cat) { depth = 2; leaf = false; }
    else { depth = 1; leaf = false; }
  } else if (lib === "chars") {
    if (cat) { depth = 2; leaf = true; leafKind = "char"; }
    else { depth = 1; leaf = false; }
  } else if (lib === "mine") {
    depth = 1; leaf = true; leafKind = "tag";
  } else if (found) {
    depth = prefix.length + 1;
    leaf = depth >= levels;
    leafKind = "tag";
  } else {
    depth = 1; leaf = true; leafKind = "tag";
  }
  const levelName = (n) => (n === 1 ? "一级分类" : n === 2 ? "二级分类" : "第 " + n + " 级分类");
  const whereCat = prefix.length ? " / " + prefix.join(" / ") : "";
  const title = leaf
    ? "新增" + (leafKind === "char" ? "角色" : "标签") + "到：" + libName + (lib === "tags" && cat ? " / " + cat + (sub ? " / " + sub : "") : "") + (lib === "chars" && cat ? " / " + cat : "") + (found ? whereCat : "")
    : "新增" + levelName(depth) + "到：" + libName + (found ? whereCat : "") + (lib === "tags" && cat && depth === 2 ? " / " + cat : "");
  const overlay = el("div", "yx-modal");
  overlay.style.zIndex = "100006";
  const box = el("div", "yx-tagact-box");
  box.appendChild(el("div", "yx-tagact-title", title));
  const mkRow = (label, value, hint, titleHint) => {
    const line = el("div", "yx-set-row");
    const lab = el("span", "yx-set-lab", label);
    if (titleHint) lab.title = titleHint;
    line.appendChild(lab);
    const input = el("input", "yx-set-input");
    input.value = value || "";
    input.placeholder = hint || "";
    line.appendChild(input);
    box.appendChild(line);
    return input;
  };
  let nameIn = null;
  let cnIn = null;
  let appIn = null;
  let clothIn = null;
  if (!leaf) {
    nameIn = mkRow(levelName(depth) === "一级分类" && lib === "chars" ? "作品名称" : "名称", "", "", "只填名称就够了");
  } else if (leafKind === "char") {
    nameIn = mkRow("名称", "", "", "角色的英文名，例如 santa claus");
    cnIn = mkRow("提示词名字", "", "", "中文名或常用别名，可留空");
    appIn = mkRow("外貌 tag", "", "1boy, beard, white hair（可留空）", "点击该角色时会一起插入");
    clothIn = mkRow("服装 tag", "", "santa hat, santa costume（可留空）", "点击该角色时会一起插入");
  } else {
    nameIn = mkRow("提示词", "", "", "点这个标签时真正写进输入框的文字，例如 long hair");
    cnIn = mkRow("显示名称", "", "", "卡片上显示的名字，可留空（留空就显示上面的提示词）");
  }
  const foot = el("div", "yx-tagact-foot");
  const cancel = el("button", "yx-chip", "取消");
  const ok = el("button", "yx-chip yx-chip-main", "添加");
  foot.appendChild(cancel);
  foot.appendChild(ok);
  box.appendChild(foot);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch (error) { /* 忽略 */ } };
  cancel.addEventListener("click", close);
  overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay) close(); });
  ok.addEventListener("click", () => {
    const name = String(nameIn && nameIn.value || "").trim();
    const cn = String(cnIn && cnIn.value || "").trim();
    if (!name) { showToast(leaf ? "内容不能为空" : "名称不能为空"); return; }
    editorPushUndo();
    if (leaf) {
      if (lib === "mine") {
        const bucket = tagOver.fav || [];
        if (!bucket.some((item) => item.t === name)) bucket.push({ t: name, cn, key: "fav|" + name, kind: "tags", lib: "mine" });
        tagOver.fav = bucket;
      } else if (leafKind === "char") {
        const target = String(cat || "").trim() || "未分类";
        const bucket = tagOver.added[keySeries(target)] || [];
        bucket.push({ t: name, cn, app: String(appIn && appIn.value || "").trim(), cloth: String(clothIn && clothIn.value || "").trim() });
        tagOver.added[keySeries(target)] = bucket;
        if (!(tagOver.added["chars|series"] || []).some((item) => item.t === target)) {
          const series = tagOver.added["chars|series"] || [];
          series.push({ t: target });
          tagOver.added["chars|series"] = series;
        }
        tagLib.seriesSel.add(target);
        syncTagLegacy();
      } else if (found) {
        if (!Array.isArray(found.tags)) found.tags = [];
        found.tags.push({ p: prefix.slice(0), t: name, cn });
        if (prefix.length) libSelSet().add(libCatKey(found.id, prefix));
        syncTagLegacy();
      } else if (cat) {
        const bucket = tagOver.added[keySub("tags", cat, sub || "未分类")] || [];
        bucket.push({ t: name, cn });
        tagOver.added[keySub("tags", cat, sub || "未分类")] = bucket;
        tagLib.subSel.add(tagSubKey(cat, sub || "未分类"));
        syncTagLegacy();
      } else {
        const bucket = tagOver.added["tags|cat|未分类"] || [];
        bucket.push({ t: name, cn });
        tagOver.added["tags|cat|未分类"] = bucket;
        tagLib.catSel.add("未分类");
        syncTagLegacy();
      }
    } else if (lib === "chars") {
      const series = tagOver.added["chars|series"] || [];
      if (!series.some((item) => item.t === name)) series.push({ t: name });
      tagOver.added["chars|series"] = series;
      tagLib.lib = "chars";
      tagLib.seriesSel.add(name);
      syncTagLegacy();
    } else if (found) {
      if (!Array.isArray(found.cats)) found.cats = [];
      found.cats.push({ p: prefix.concat(name) });
      libSelSet().add(libCatKey(found.id, prefix.concat(name)));
      syncTagLegacy();
    } else {
      const bucket = tagOver.added["tags|cat|"] || [];
      if (!bucket.some((item) => item.t === name)) bucket.push({ t: name });
      tagOver.added["tags|cat|"] = bucket;
      tagLib.lib = "tags";
      tagLib.catSel.add(name);
      syncTagLegacy();
    }
    saveTagOver();
    close();
    renderTagLib();
  });
};

const tagLibAddLibrary = () => {
  const overlay = el("div", "yx-modal");
  overlay.style.zIndex = "100006";
  const box = el("div", "yx-tagact-box");
  box.appendChild(el("div", "yx-tagact-title", "新建一个库"));
  box.appendChild(el("div", "yx-tagact-note", "库名称 + 层级数。1 层＝打开就是标签（直接点就插入）；3 层＝一级分类 / 二级分类 / 标签。内容存你自己的用户目录，更新插件不会丢。"));
  const nameLine = el("div", "yx-set-row");
  nameLine.appendChild(el("span", "yx-set-lab", "库名称"));
  const nameIn = el("input", "yx-set-input");
  nameIn.placeholder = "例如 常用风格";
  nameLine.appendChild(nameIn);
  box.appendChild(nameLine);
  const lvLine = el("div", "yx-set-row");
  lvLine.appendChild(el("span", "yx-set-lab", "层级数"));
  const lvIn = el("input", "yx-set-input");
  lvIn.type = "number";
  lvIn.min = "1";
  lvIn.max = "6";
  lvIn.value = "2";
  lvLine.appendChild(lvIn);
  box.appendChild(lvLine);
  box.appendChild(el("div", "yx-set-note", "1～6 之间的整数：除最底层（标签）外，每层都是分类，只填名称。"));
  const foot = el("div", "yx-tagact-foot");
  const cancel = el("button", "yx-chip", "取消");
  const ok = el("button", "yx-chip yx-chip-main", "创建");
  foot.appendChild(cancel);
  foot.appendChild(ok);
  box.appendChild(foot);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch (error) { /* 忽略 */ } };
  cancel.addEventListener("click", close);
  overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay) close(); });
  ok.addEventListener("click", () => {
    const name = String(nameIn.value || "").trim();
    const levels = Math.max(1, Math.min(6, Math.round(Number(lvIn.value) || 2)));
    if (!name) { showToast("库名称不能为空"); return; }
    editorPushUndo();
    if (!Array.isArray(tagOver.libs)) tagOver.libs = [];
    const id = "u" + Date.now().toString(36);
    tagOver.libs.push({ id, name, levels, cats: [], tags: [] });
    saveTagOver();
    libPick("lib:" + id);
    close();
    renderTagLib();
    showToast("已新建「" + name + "」（" + levels + " 层）");
  });
};

const openLibAddDialog = () => {
  const lib = tagLib.lib;
  if (!lib.startsWith("lib:")) return;
  const found = libById(lib.slice(4));
  if (!found) return;
  const levels = libLevelsOf(found);
  const prefix = libPrefix().slice(0, Math.max(0, levels - 1));
  const depth = prefix.length + 1;
  const isLeaf = depth >= levels;
  const overlay = el("div", "yx-modal");
  overlay.style.zIndex = "100006";
  const box = el("div", "yx-tagact-box");
  box.appendChild(el("div", "yx-tagact-title", "新增到：" + found.name + (prefix.length ? " / " + prefix.join(" / ") : "")));
  box.appendChild(el("div", "yx-tagact-note", isLeaf ? "最底层是标签：英文 tag 会插进输入框，中文可留空。" : "第 " + depth + " 层是分类，只需要名称。"));
  const mkRow = (label, value, ph) => {
    const line = el("div", "yx-set-row");
    line.appendChild(el("span", "yx-set-lab", label));
    const input = el("input", "yx-set-input");
    input.value = value || "";
    input.placeholder = ph || "";
    line.appendChild(input);
    box.appendChild(line);
    return input;
  };
  const nameIn = mkRow(isLeaf ? "英文 tag" : "名称", "", isLeaf ? "例如 long hair" : "例如 人物");
  const cnIn = isLeaf ? mkRow("中文", "", "中文说明（可留空）") : null;
  const foot = el("div", "yx-tagact-foot");
  const cancel = el("button", "yx-chip", "取消");
  const ok = el("button", "yx-chip yx-chip-main", "添加");
  foot.appendChild(cancel);
  foot.appendChild(ok);
  box.appendChild(foot);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch (error) { /* 忽略 */ } };
  cancel.addEventListener("click", close);
  overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay) close(); });
  ok.addEventListener("click", () => {
    const name = String(nameIn.value || "").trim();
    if (!name) { showToast(isLeaf ? "英文 tag 不能为空" : "名称不能为空"); return; }
    editorPushUndo();
    if (isLeaf) {
      found.tags.push({ p: prefix.slice(), t: name, cn: String((cnIn && cnIn.value) || "").trim() });
      tagOver.removed[libTagKey(found.id, prefix, name)] = 0;
    } else {
      const p = prefix.concat([name]);
      if (!found.cats.some((c) => pathSame(c.p, p))) found.cats.push({ p });
    }
    saveTagOver();
    close();
    renderTagLib();
  });
};

// ── 渲染 ────────────────────────────────────────────────────────────────
const tagLibChip = (label, count, active, onClick, opts) => {
  const chip = el("button", "yx-chip yx-tag-lv2chip" + (active ? " yx-tag-lv2chip-on" : ""));
  chip.type = "button";
  chip.appendChild(el("span", "yx-tag-lv2name", label));
  if (typeof count === "number") chip.appendChild(el("span", "yx-tag-lv2num", String(count)));
  if (opts && opts.key && tagLib.selectMode) {
    const key = opts.key;
    const box = el("span", "yx-tag-selbox", tagLibSel.has(key) ? "✓" : "");
    if (tagLibSel.has(key)) box.classList.add("yx-tag-selbox-on");
    box.title = "勾选它（连同它下面的全部内容）";
    box.addEventListener("click", (event) => {
      event.stopPropagation();
      tagLibToggleSelect(key);
      onClick();
    });
    chip.appendChild(box);
  }
  chip.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return chip;
};
const overShowName = (key, fallback) => {
  const rn = key ? overRename(key) : null;
  return rn && rn.t ? String(rn.t) : String(fallback || "");
};

const tagLibParentOn = (key) => {
  if (!key) return false;
  for (const sel of tagLibSel) {
    if (sel === key) continue;
    if (sel.startsWith(key + "|") || sel.startsWith(key + LSEP)) return true;
  }
  return false;
};
const tagLibKeyParse = (key) => {
  const text = String(key || "");
  if (!text.startsWith("lib:")) return null;
  const p1 = text.indexOf("|");
  const id = text.slice(4, p1);
  const rest = text.slice(p1 + 1);
  const p2 = rest.indexOf("|");
  const kind = rest.slice(0, p2);
  const body = rest.slice(p2 + 1);
  if (kind === "cat") return { id, kind, path: body.split(LSEP).filter(Boolean), tag: "" };
  const idx = body.lastIndexOf(LSEP);
  return { id, kind, path: idx < 0 ? [] : body.slice(0, idx).split(LSEP).filter(Boolean), tag: body.slice(idx + 1) };
};

const tagLibCatRow = (items, label, active, onPick, level) => {
  const wrap = el("div", "yx-tag-crow yx-tag-" + level);
  wrap.appendChild(el("span", "yx-tag-lvlab yx-tag-" + level + "lab", label));
  const body = el("div", "yx-tag-cwrap");
  // active 可以是：字符串（旧用法）/ 函数（多选判断）/ Set —— 多选时同一行允许多个 chip 同时点亮
  const isActive = (item) => {
    if (typeof active === "function") return !!active(item);
    if (active instanceof Set) return active.has(item.key) || active.has(item.name);
    return !!active && item.name === active;
  };
  for (const item of items) {
    const chip = tagLibChip(item.show || item.name, item.count, isActive(item), () => onPick(item.name, item), { key: item.key, path: item.path, level });
    if (item.key && tagLibSel.size) {
      if (tagLibSel.has(item.key)) chip.classList.add("yx-tag-sel-on");
      if (tagLibParentOn(item.key)) chip.classList.add("yx-tag-lv2chip-parent-on");
    }
    if (!tagLib.selectMode && item.key) {
      const acts = el("span", "yx-tag-cacts");
      const edit = el("span", "yx-tag-cact", "✎");
      edit.title = "编辑名称";
      edit.addEventListener("click", (event) => {
        event.stopPropagation();
        tagLibEditChip(item, level);
      });
      const del = tagLibConfirmSpan("✕", "删除这一层对象（再点一次确认）", () => {
        tagLibDeleteKeys(collectKeys(item.key));
      });
      acts.appendChild(edit);
      acts.appendChild(del);
      chip.appendChild(acts);
    }
    body.appendChild(chip);
  }
  const add = el("button", "yx-chip yx-tag-cadd", "＋");
  add.type = "button";
  add.title = "在这一层新增";
  add.addEventListener("click", () => {
    add.title = tagLib.lib.startsWith("lib:") ? "在当前这一层新增分类/标签" : "在这一层新增";
    if (tagLib.lib.startsWith("lib:")) { openLibAddDialog(); return; }
    if (label === "一级分类") tagLibAddDialog(tagLib.lib, "", "");
    else tagLibAddDialog(tagLib.lib, tagLib.cat, "");
  });
  body.appendChild(add);
  wrap.appendChild(body);
  return wrap;
};

const collectKeys = (key) => {
  const text = String(key || "");
  const parts = text.split("|");
  if (parts[0] === "chars" && parts[1] === "series") {
    const series = parts[2];
    const rows = (tagLib.charsBySeries && tagLib.charsBySeries.get(series)) || [];
    return rows.map((row) => keyChar(String(row[0] || ""))).concat([text]);
  }
  if (parts[0] === "tags" && parts[1] === "cat") {
    const cat = parts[2];
    const out = [text];
    const group = (tagLib.groups || []).find((g) => String(g.n || "") === cat);
    for (const sub of (group && group.s) || []) {
      const subName = String(sub.n || "");
      out.push(keySub("tags", cat, subName));
      for (const item of sub.t || []) out.push(keyTag("tags", cat, subName, String(item[0] || "")));
      for (const add of tagOver.added[keySub("tags", cat, subName)] || []) out.push(keyTag("tags", cat, subName, String(add.t || "")));
    }
    for (const add of tagOver.added[keyCat("tags", cat)] || []) out.push(keySub("tags", cat, String(add.t || "")));
    return out;
  }
  if (parts[0] === "tags" && parts[1] === "sub") {
    const cat = parts[2];
    const sub = parts[3];
    const out = [text];
    const group = (tagLib.groups || []).find((g) => String(g.n || "") === cat);
    const subRow = ((group && group.s) || []).find((item) => String(item.n || "") === sub);
    for (const item of (subRow && subRow.t) || []) out.push(keyTag("tags", cat, sub, String(item[0] || "")));
    for (const add of tagOver.added[keySub("tags", cat, sub)] || []) out.push(keyTag("tags", cat, sub, String(add.t || "")));
    return out;
  }
  return [text];
};

const tagLibEditChip = (item, level) => {
  const overlay = el("div", "yx-modal");
  overlay.style.zIndex = "100006";
  const box = el("div", "yx-tagact-box");
  box.appendChild(el("div", "yx-tagact-title", "编辑：" + item.name));
  const line = el("div", "yx-set-row");
  line.appendChild(el("span", "yx-set-lab", "名称"));
  const input = el("input", "yx-set-input");
  input.value = item.name;
  line.appendChild(input);
  box.appendChild(line);
  const foot = el("div", "yx-tagact-foot");
  const cancel = el("button", "yx-chip", "取消");
  const ok = el("button", "yx-chip yx-chip-main", "保存");
  foot.appendChild(cancel);
  foot.appendChild(ok);
  box.appendChild(foot);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch (error) { /* 忽略 */ } };
  cancel.addEventListener("click", close);
  overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay) close(); });
  ok.addEventListener("click", () => {
    const name = String(input.value || "").trim();
    if (!name) { showToast("名称不能为空"); return; }
    editorPushUndo();
    tagOver.rename[item.key] = Object.assign({}, overRename(item.key) || {}, { t: name });
    if (item.path && String(item.key || "").startsWith("lib:")) {
      const parsed = tagLibKeyParse(item.key);
      const found = parsed && libById(parsed.id);
      const oldPath = item.path;
      if (found && oldPath && oldPath.length) {
        const nextPath = oldPath.slice(0, -1).concat([name]);
        for (const cat of found.cats || []) {
          if (pathUnder(cat.p, oldPath)) cat.p = nextPath.concat(cat.p.slice(oldPath.length));
        }
        for (const row of found.tags || []) {
          if (pathUnder(row.p, oldPath)) row.p = nextPath.concat(row.p.slice(oldPath.length));
        }
        const setNow = libSelSet();
        for (const key of Array.from(setNow)) {
          const parsed = tagLibKeyParse(key);
          if (!parsed || !parsed.path.length) continue;
          if (parsed.path.length < oldPath.length || !pathUnder(parsed.path, oldPath)) continue;
          setNow.delete(key);
          setNow.add(libCatKey(found.id, nextPath.concat(parsed.path.slice(oldPath.length))));
        }
        syncTagLegacy();
      }
    }
    saveTagOver();
    close();
    renderTagLib();
  });
};

let tagActsFloat = null;
let tagActsHideTimer = 0;
const hideTagActsFloat = () => {
  if (!tagActsFloat) return;
  tagActsFloat.style.display = "none";
};
const scheduleHideTagActsFloat = () => {
  if (tagActsHideTimer) clearTimeout(tagActsHideTimer);
  tagActsHideTimer = setTimeout(hideTagActsFloat, 240);
};
const showTagActsFloat = (row, card) => {
  ensureEditorStyle();
  if (tagActsHideTimer) { clearTimeout(tagActsHideTimer); tagActsHideTimer = 0; }
  if (!tagActsFloat) {
    const bar = el("div", "yx-tag-acts-float");
    bar.addEventListener("pointerenter", () => {
      if (tagActsHideTimer) { clearTimeout(tagActsHideTimer); tagActsHideTimer = 0; }
    });
    bar.addEventListener("pointerleave", scheduleHideTagActsFloat);
    document.body.appendChild(bar);
    tagActsFloat = bar;
  }
  const bar = tagActsFloat;
  while (bar.firstChild) bar.removeChild(bar.firstChild);
  const add = (label, title, run) => {
    const btn = el("span", "yx-tag-act", label);
    btn.title = title;
    btn.addEventListener("pointerdown", (event) => { event.stopPropagation(); });
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      run();
    });
    bar.appendChild(btn);
    return btn;
  };
  if (row.lib !== "mine") {
    const isFav = tagLibFavHas(row);
    add(isFav ? "取消收藏" : "收藏", isFav ? "从「收藏」里移除" : "收进「收藏」页签", () => {
      if (isFav) { tagLibRemoveFav(row); showToast("已取消收藏"); }
      else { tagLibAddFav(row); showToast("已加入收藏"); }
      hideTagActsFloat();
    });
  }
  add("编辑", "改名字 / 改中文说明" + (row.kind === "chars" ? " / 改外貌服装" : ""), () => {
    hideTagActsFloat();
    tagLibEditDialog(row);
  });
  add("移动", "移动到别的分类（也可以新建分类）", () => {
    hideTagActsFloat();
    openTagMoveDialog([row.key], row.tag);
  });
  const del = add(row.lib === "mine" ? "移出收藏" : "删除", "再点一次确认，仅处理当前标签", () => {});
  del.addEventListener("click", (event) => {
    event.stopPropagation();
    if (del.__yxArmed) return del.__yxArmRun();
    armConfirm(del, () => {
      hideTagActsFloat();
      tagLibDeleteKeys([row.key]);
    }, "确认");
  });
  bar.style.display = "flex";
  const rect = card.getBoundingClientRect();
  const bh = bar.offsetHeight || 26;
  const bw = bar.offsetWidth || 220;
  let left = rect.left + rect.width / 2 - bw / 2;
  const maxLeft = (window.innerWidth || 1200) - bw - 8;
  left = Math.max(8, Math.min(maxLeft, left));
  let top = rect.top - bh - 6;
  if (top < 8) top = rect.top + rect.height + 6;
  bar.style.left = Math.round(left) + "px";
  bar.style.top = Math.round(top) + "px";
};

const TAG_PAGE = 120;
const appendTagCards = (rows, host, from, to) => {
  for (let index = from; index < to && index < rows.length; index += 1) {
    const row = rows[index];
    const card = el("div", "yx-tag-card" + (tagLibSel.has(row.key) ? " yx-tag-card-on" : "") + (tagLibSel.size && tagLibParentOn(row.key) ? " yx-tag-card-parent-on" : ""));
    card.title = row.kind === "chars"
      ? "点击插入：" + charInsertText(row)
      : "点击插入：" + row.tag;
    if (tagLib.selectMode) {
      const box = el("span", "yx-tag-selbox" + (tagLibSel.has(row.key) ? " yx-tag-selbox-on" : ""), tagLibSel.has(row.key) ? "✓" : "");
      card.appendChild(box);
    }
    if (previewStore.on) {
      const stamp = previewStore.map && previewStore.map[row.key] || previewStore.map && previewStore.map[row.tag];
      const thumbWrap = el("div", "yx-tag-card-thumb" + (stamp ? " yx-tag-card-thumb-on" : " yx-tag-card-thumb-empty"));
      thumbWrap.title = stamp ? "点击看大图（大图里可以换图 / 删图）" : "点击选一张图当这个标签的预览图";
      thumbWrap.addEventListener("click", (event) => {
        event.stopPropagation();
        if (stamp) openPreviewViewer(row.key || row.tag);
        else previewImport(row.key || row.tag);
      });
      thumbWrap.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        previewImport(row.key || row.tag);
      });
      if (stamp) {
        const img = el("img", "yx-tag-thumb");
        img.src = previewUrlFor(row.key || row.tag);
        img.loading = "lazy";
        img.title = "点击查看大图";
        img.addEventListener("click", (event) => {
          event.stopPropagation();
          openPreviewViewer(row.key || row.tag);
        });
        thumbWrap.appendChild(img);
      } else {
        thumbWrap.appendChild(el("span", "yx-tag-pv-add", "＋"));
      }
      card.appendChild(thumbWrap);
    }
    const cn = el("span", "yx-tag-card-cn", row.cn || row.tag);
    const en = el("span", "yx-tag-card-en", row.tag);
    card.appendChild(cn);
    card.appendChild(en);
    if (row.kind === "chars" && row.mid) {
      card.appendChild(el("span", "yx-tag-card-mid", row.mid.slice(0, 48)));
    } else if (row.kind === "tags" && row.sub) {
      card.appendChild(el("span", "yx-tag-card-mid", row.sub));
    }
    if (!tagLib.selectMode) {
      card.addEventListener("pointerenter", () => showTagActsFloat(row, card));
      card.addEventListener("pointerleave", scheduleHideTagActsFloat);
    }
    card.addEventListener("click", () => {
      if (tagLib.selectMode) { tagLibToggleSelect(row.key); return; }
      tagLibInsert(row);
    });
    host.appendChild(card);
  }
};
const paintTagCardGrid = (rows, hostArg) => {
  const host = hostArg || (tagLib.dom && (tagLib.dom.grid || tagLib.dom.cards));
  if (!host) return;
  host.textContent = "";
  tagLib.gridRows = rows;
  tagLib.gridHost = host;
  tagLib.gridShown = 0;
  if (!rows.length) {
    const chooseSeries = tagLib.lib === "chars" && !tagLib.seriesSel.size;
    const message = chooseSeries ? "请先点选上方的作品系列，再查看角色。" : tagLib.q ? "没有匹配的标签" : "这一层还没有内容";
    host.appendChild(el("div", "yx-tag-empty", message));
    return;
  }
  appendTagCards(rows, host, 0, Math.min(TAG_PAGE, rows.length));
  tagLib.gridShown = Math.min(TAG_PAGE, rows.length);
};
const tagGridMore = () => {
  const rows = tagLib.gridRows;
  const host = tagLib.gridHost;
  if (!rows || !host) return;
  const shown = Number(tagLib.gridShown) || 0;
  if (shown >= rows.length) return;
  appendTagCards(rows, host, shown, Math.min(shown + TAG_PAGE, rows.length));
  tagLib.gridShown = Math.min(shown + TAG_PAGE, rows.length);
};

const tagLibCountLabel = () => {
  const lib = tagLib.lib;
  if (lib === "chars") {
    const n = tagLib.seriesSel.size;
    if (!n) return "角色（先点上面的作品系列，可多选）";
    if (n === 1) return "角色（" + Array.from(tagLib.seriesSel)[0] + "）";
    return "角色（已点亮 " + n + " 个系列）";
  }
  if (lib === "mine") return "收藏内容";
  if (lib.startsWith("lib:")) return "标签";
  return "三级内容";
};

const renderTagLib = () => {
  const dom = tagLib.dom;
  if (!dom) return;
  // 页签、筛选、勾选或撤销改变后，旧的确认绝不能继续指向原来的对象。
  hideTagActsFloat();
  const controls = editorState.dom;
  controls?.delSelBtn.__yxDisarm?.();
  if (dom.renderedLib !== tagLib.lib) {
    tagLibSel.clear();
    dom.renderedLib = tagLib.lib;
    dom.scroll.scrollTop = 0;
  }
  if (controls) {
    controls.selCheck.checked = tagLib.selectMode;
    controls.selLabel.textContent = tagLib.selectMode ? `标签已选 ${tagLibSel.size} 项` : "选择标签";
    controls.moveSelBtn.disabled = controls.delSelBtn.disabled = !tagLibSel.size;
    controls.delSelBtn.textContent = tagLib.lib === "mine" ? "移出收藏" : "删除";
  }
  tagLibRefreshHeader();
  if (!dom.cards) return;
  const lib = tagLib.lib;
  dom.search.placeholder = lib === "chars"
    ? (tagLib.seriesSel.size ? "搜索作品系列或已选系列中的角色 / 别名 / 外貌" : "先搜索并点选作品系列，再搜索其中的角色（可多选系列）")
    : lib === "mine" || lib.startsWith("lib:")
      ? "搜索：英文 tag / 中文说明"
      : "搜索：英文 tag / 中文说明（当前分类内）";
  const loading = (lib === "tags" && tagLib.tagsLoading) || (lib === "chars" && tagLib.charsLoading)
    || ((lib === "mine" || lib.startsWith("lib:")) && tagOver.loading);
  const err = (lib === "tags" && tagLib.tagsError) || (lib === "chars" && tagLib.charsError)
    || ((lib === "mine" || lib.startsWith("lib:")) && tagOver.loadError) || tagLib.error;
  if (loading) {
    dom.lv1.textContent = "";
    dom.lv2.textContent = "";
    dom.cards.textContent = "";
    dom.foot.textContent = "";
    dom.cards.appendChild(el("div", "yx-tag-empty", lib === "chars" ? "正在读取角色库（首次约 1-3 秒）…" : "正在读取标签库…"));
    return;
  }
  if (err) {
    dom.lv1.textContent = "";
    dom.lv2.textContent = "";
    dom.cards.textContent = "";
    dom.foot.textContent = "";
    dom.cards.appendChild(el("div", "yx-tag-empty", err));
    if ((lib === "mine" || lib.startsWith("lib:")) && tagOver.loadError) {
      const retry = el("button", "yx-chip", "重新读取");
      retry.type = "button";
      retry.addEventListener("click", loadTagOver);
      dom.cards.appendChild(retry);
    }
    return;
  }
  // 一级
  dom.lv1.textContent = "";
  dom.lv2.textContent = "";
  let lv2 = [];
  if (lib === "mine") {
    dom.lv1.appendChild(el("span", "yx-tag-lvlab yx-tag-lv1lab", "这个库只有一层：下面所有标签都能点"));
  } else if (lib.startsWith("lib:")) {
    const found = libById(lib.slice(4));
    const levelName = (depth) => (depth === 1 ? "一级分类" : depth === 2 ? "二级分类" : depth === 3 ? "三级分类" : "第 " + depth + " 级分类");
    if (found) {
      const levels = libLevelsOf(found);
      const selSet = libSelSet();
      const selectedPaths = libSelPathsOf(selSet);
      if (levels > 1) {
        let shownRow = false;
        for (let depth = 1; depth <= levels - 1; depth += 1) {
          // 多选：这一层显示「更浅一层已点亮项下面」的全部分类（同级已点亮的兄弟项保持可见，才能继续点其它项）；更浅一层都没点亮就显示这一层全部
          const shallower = selectedPaths.filter((prefix) => prefix.length < depth);
          const items = (found.cats || [])
            .filter((cat) => cat.p.length === depth && (!shallower.length || shallower.some((prefix) => pathUnder(cat.p, prefix))))
            .map((cat) => ({ key: libCatKey(found.id, cat.p), name: cat.p[cat.p.length - 1], count: libTagCount(found, cat.p), path: cat.p }));
          if (!items.length) break;
          dom.lv1.appendChild(tagLibCatRow(items, levelName(depth), (item) => selSet.has(item.key), (name, item) => {
            const set = libSelSet();
            if (set.has(item.key)) {
              set.delete(item.key);
              // 取消一项时，把它下面的已点亮项一起取消
              for (const key of Array.from(set)) {
                const parsed = tagLibKeyParse(key);
                if (parsed && parsed.path.length > item.path.length && pathUnder(parsed.path, item.path)) set.delete(key);
              }
            } else {
              set.add(item.key);
            }
            syncTagLegacy();
            renderTagLib();
          }, depth === 1 ? "lv1" : "lv2"));
          shownRow = true;
        }
        if (!shownRow) dom.lv1.appendChild(el("span", "yx-tag-note", "这一层还没有分类：点右边的「＋」加第 1 级分类"));
      } else {
        dom.lv1.appendChild(el("span", "yx-tag-note", "这个库只有一层：下面所有标签都能点"));
      }
    }
  } else if (lib === "chars") {
    const items = lv1List().filter((item) => !tagLib.q || lowerOf(item.name).includes(lowerOf(tagLib.q).trim()));
    const mineSeries = new Set((tagOver.added["chars|series"] || []).map((item) => String(item.t || "")));
    const custom = items.filter((item) => mineSeries.has(item.name));
    const shown = items.filter((item) => !mineSeries.has(item.name)).slice(0, 400).concat(custom);
    dom.lv1.appendChild(tagLibCatRow(shown, "作品系列", (item) => tagLib.seriesSel.has(item.name), (name) => {
      toggleInSet(tagLib.seriesSel, name);
      syncTagLegacy();
      renderTagLib();
    }, "lv1"));
    if (items.length > shown.length) dom.lv1.appendChild(el("span", "yx-tag-note", "（系列太多，搜索框可以缩小范围；显示前 " + shown.length + " 个）"));
  } else {
    const items = lv1List();
    dom.lv1.appendChild(tagLibCatRow(items, "一级分类", (item) => tagLib.catSel.has(item.name), (name) => {
      if (tagLib.catSel.has(name)) {
        tagLib.catSel.delete(name);
        // 取消一级分类时，把它下面的已点亮子分类一起取消
        for (const key of Array.from(tagLib.subSel)) {
          if (tagSubPair(key)[0] === name) tagLib.subSel.delete(key);
        }
      } else {
        tagLib.catSel.add(name);
      }
      syncTagLegacy();
      renderTagLib();
    }, "lv1"));
    lv2 = lv2List();
    if (lv2.length) {
      dom.lv2.appendChild(tagLibCatRow(lv2, "二级分类", (item) => tagLib.subSel.has(tagSubKey(item.cat, item.name)), (name, item) => {
        toggleInSet(tagLib.subSel, tagSubKey(item.cat, item.name));
        syncTagLegacy();
        renderTagLib();
      }, "lv2"));
    }
  }
  // 三级
  dom.cards.textContent = "";
  dom.foot.textContent = "";
  const rows = tagRows();
  const head = el("div", "yx-tag-lv3head");
  head.appendChild(el("span", "yx-tag-lvlab yx-tag-lv3lab", tagLibCountLabel()));
  const scope = lib === "tags" ? (tagLib.subSel.size ? `已选 ${tagLib.subSel.size} 个子类` : tagLib.catSel.size ? `已选 ${tagLib.catSel.size} 个分类` : "全部分类") : "";
  head.appendChild(el("span", "yx-tag-lv3count", `${scope ? scope + " · " : ""}${tagLib.q.trim() ? "匹配" : "共"} ${rows.length} 个`));
  const spacer = el("span", "yx-tag-lv3space");
  head.appendChild(spacer);
  if (!tagLib.selectMode) {
    const add = el("button", "yx-chip yx-tag-cadd", lib === "mine" ? "＋ 新增收藏" : lib === "chars" ? (tagLib.series ? "＋ 新增角色" : "＋ 新增系列") : "＋ 新增");
    add.type = "button";
    add.title = "往这一层加一个标签";
    add.addEventListener("click", () => {

      if (tagLib.lib.startsWith("lib:")) openLibAddDialog();
      else if (lib === "mine") tagLibAddDialog("mine", "", "");
      else if (lib === "chars") tagLibAddDialog("chars", tagLib.series || "", "");
      else {
        const [cat, sub] = tagLib.subSel.size ? tagSubPair(tagLib.subSel.values().next().value) : [tagLib.cat, "未分类"];
        tagLibAddDialog("tags", cat, sub);
      }
    });
    head.appendChild(add);
  }
  dom.cards.appendChild(head);
  const grid = el("div", "yx-tag-grid");
  dom.cards.appendChild(grid);
  dom.grid = grid;
  paintTagCardGrid(rows, grid);
  dom.foot.textContent = "";
  dom.foot.appendChild(el("span", "yx-tag-note", tagLib.selectMode
    ? ("已选中 " + tagLibSel.size + " 个 · 用底部「移动 / 删除」处理")
    : "点文字插入到光标处；悬停卡片可编辑 / 移动 / 删除"));
};

const libDeepCopy = (lib) => JSON.parse(JSON.stringify({ name: lib.name, levels: lib.levels, cats: lib.cats || [], tags: lib.tags || [] }));

const openLibMenu = (libId, x, y) => {
  const found = libById(libId);
  if (!found) return;
  tagLib.closeLibMenu?.();
  document.getElementById("yx-lib-menu")?.remove();
  const menu = el("div", "yx-mini-menu");
  menu.id = "yx-lib-menu";
  menu.style.position = "fixed";
  menu.style.zIndex = "100007";
  const closeMenu = () => {
    document.removeEventListener("pointerdown", away, true);
    menu.remove();
    if (tagLib.closeLibMenu === closeMenu) tagLib.closeLibMenu = null;
  };
  const item = (label, run) => {
    const btn = el("button", "yx-mini-item", label);
    btn.type = "button";
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      closeMenu();
      run();
    });
    menu.appendChild(btn);
    return btn;
  };
  item("重命名", () => {
    const next = prompt("库名称", found.name || "");
    if (next == null) return;
    const name = String(next).trim();
    if (!name) { showToast("名称不能为空"); return; }
    editorPushUndo();
    found.name = name;
    saveTagOver();
    tagLibRefreshHeader();
    renderTagLib();
  });
  item("复制粘贴", () => {
    const copy = libDeepCopy(found);
    copy.id = "lib" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    copy.name = found.name || "库";
    tagOver.libs = tagOver.libs || [];
    editorPushUndo();
    tagOver.libs.push(copy);
    saveTagOver();
    tagLib.lib = "lib:" + copy.id;
    syncTagLegacy();
    tagLibRefreshHeader();
    renderTagLib();
    showToast("已复制为同名库");
  });
  const runDelete = () => {
    editorPushUndo();
    tagOver.libs = (tagOver.libs || []).filter((lib) => lib.id !== libId);
    saveTagOver();
    if (tagLib.lib === "lib:" + libId) { tagLib.lib = "tags"; syncTagLegacy(); }
    tagLibRefreshHeader();
    renderTagLib();
    showToast("已删除该库");
  };
  const delBtn = el("button", "yx-mini-item", "删除");
  delBtn.type = "button";
  delBtn.title = "点一次变确认，再点一次才删除整个库";
  delBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    if (delBtn.__yxArmed && delBtn.__yxArmRun) { delBtn.__yxArmRun(); return; }
    armConfirm(delBtn, () => { closeMenu(); runDelete(); }, "确认删除");
  });
  menu.appendChild(delBtn);
  document.body.appendChild(menu);
  menu.style.left = `${clamp(x, 8, Math.max(8, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${clamp(y, 8, Math.max(8, window.innerHeight - menu.offsetHeight - 8))}px`;
  const away = (event) => {
    if (menu.contains(event.target)) return;
    closeMenu();
  };
  tagLib.closeLibMenu = closeMenu;
  document.addEventListener("pointerdown", away, true);
};

const tagLibRefreshHeader = () => {
  const head = tagLib.head;
  if (!head) return;
  const previous = head.querySelector(".yx-tag-tabs");
  const scrollLeft = previous?.scrollLeft || 0;
  const changed = previous?.dataset.lib !== tagLib.lib;
  head.textContent = "";
  head.appendChild(el("span", "yx-tag-title", tagLib.selectMode ? "Tag 库 · 勾选要移动或删除的项目" : "Tag 库 · 点文字插入到光标处"));
  const tabs = el("div", "yx-tag-tabs");
  tabs.dataset.lib = tagLib.lib;
  const entries = [{ id: "tags", name: "原始标签" }, { id: "chars", name: "角色库" }, { id: "mine", name: "收藏" }]
    .concat(libList().map((lib) => ({ id: "lib:" + lib.id, name: lib.name })));
  for (const item of entries) {
    const btn = el("button", "yx-tag-tab" + (tagLib.lib === item.id ? " yx-tag-tab-on" : ""), item.name);
    btn.type = "button";
    btn.title = item.id === "tags" ? "内置原始标签（10 个分类 / 3926 个；可改名、移动、删除、新增）"
      : item.id === "chars" ? "角色库（74162 个角色，按作品系列；点击会把名字 + 作品 + 外貌 + 服装一起插入）"
        : item.id === "mine" ? "你收藏的标签（存在用户目录，更新不丢）"
          : "你新建的库";
    btn.addEventListener("click", () => tagLibPick(item.id));
    if (String(item.id).startsWith("lib:")) {
      btn.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        openLibMenu(String(item.id).slice(4), event.clientX, event.clientY);
      });
    }
    tabs.appendChild(btn);
  }
  const addLib = el("button", "yx-tag-tabadd", "＋ 新建库");
  addLib.type = "button";
  addLib.title = "新建一个库（可以设置层级数；和 原始标签 / 角色库 / 收藏 并列）";
  addLib.addEventListener("click", tagLibAddLibrary);
  tabs.appendChild(addLib);
  head.appendChild(tabs);
  const pv = el("label", "yx-tag-pv");
  const box = el("input", "");
  box.type = "checkbox";
  box.checked = !!previewStore.on;
  box.disabled = !previewStore.loaded;
  box.addEventListener("change", () => {
    previewStore.on = !!box.checked;
    savePreviewStore();
    renderTagLib();
  });
  pv.appendChild(box);
  pv.appendChild(el("span", "", "预览图"));
  pv.title = "打开后卡片上方显示预览图（你导入过的才有）";
  head.appendChild(pv);
  if (previewStore.loadError) {
    const retry = el("button", "yx-chip", "重读预览索引");
    retry.type = "button";
    retry.title = previewStore.loadError;
    retry.addEventListener("click", loadPreviewStore);
    head.appendChild(retry);
  }
  if (changed && entries.length > 3) {
    const active = tabs.querySelector(".yx-tag-tab-on");
    if (active) tabs.scrollLeft = active.offsetLeft - tabs.offsetLeft - 6;
  } else if (scrollLeft) tabs.scrollLeft = scrollLeft;
};

const tagLibPick = (id) => {
  // 切库只换当前库，各级点亮的筛选状态都保留（切回来还是原样）
  tagLib.lib = id;
  tagLib.q = "";
  if (tagLib.dom && tagLib.dom.search) tagLib.dom.search.value = "";
  if (id === "tags") loadTagLib();
  if (id === "chars") loadCharLib();
  if (id === "mine" || id.startsWith("lib:")) loadTagOver();
  renderTagLib();
};

const tagLibSelectMode = (on) => {
  tagLib.selectMode = !!on;
  if (!tagLib.selectMode) tagLibSel.clear();
  renderTagLib();
};

const tagLibSelectionAction = (kind, btn) => {
  const keys = Array.from(tagLibSel);
  if (!keys.length) { showToast("先打开「选择标签」并勾选要处理的项目"); return; }
  if (kind === "move") {
    editorState.dom?.delSelBtn.__yxDisarm?.();
    openTagMoveDialog(keys, keys.length + " 个对象"); return;
  }
  const lib = tagLib.lib;
  const run = () => {
    if (lib !== tagLib.lib || !tagLib.selectMode || keys.length !== tagLibSel.size || keys.some(key => !tagLibSel.has(key))) return;
    const all = [];
    for (const key of keys) all.push.apply(all, collectKeys(key));
    tagLibDeleteKeys(all);
    tagLibSel.clear();
    renderTagLib();
  };
  if (!btn) { run(); return; }
  if (btn.__yxArmed && btn.__yxArmRun) { btn.__yxArmRun(); return; }
  armConfirm(btn, run, lib === "mine" ? "确认移出" : "确认删除");
};

const openTagAction = (kind, row) => {
  if (kind === "add") tagLibAddDialog(row && row.lib || tagLib.lib, row && row.cat || tagLib.cat, row && row.sub || "");
  else tagLibEditDialog(row);
};

const buildTagLib = (host) => {
  const dom = {};
  host.classList.add("yx-tag-lib");
  const search = el("input", "yx-chip yx-tag-search");
  search.type = "search";
  let timer = 0;
  search.addEventListener("input", () => {
    editorState.dom?.delSelBtn.__yxDisarm?.();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = 0;
      tagLib.q = search.value || "";
      scroll.scrollTop = 0;
      renderTagLib();
    }, 180);
  });
  host.appendChild(search);
  const scroll = el("div", "yx-tag-scroll");
  const lv1 = el("div", "yx-tag-row yx-tag-lv1");
  const lv2 = el("div", "yx-tag-row yx-tag-lv2");
  const cards = el("div", "yx-tag-lv3");
  const foot = el("div", "yx-tag-foot");
  scroll.appendChild(lv1);
  scroll.appendChild(lv2);
  scroll.appendChild(cards);
  scroll.appendChild(foot);
  host.appendChild(scroll);
  scroll.addEventListener("scroll", () => {
    if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 260) tagGridMore();
  });
  Object.assign(dom, { search, scroll, lv1, lv2, cards, foot });
  dom.list = cards;
  tagLib.dom = dom;
  loadTagOver();
  loadTagLib();
  loadPreviewStore();
  renderTagLib();
  return dom;
};


  // ── Tag 预览图（用户自己的图片，存用户目录 previews/ 下；与工作流无关）──────────
  const previewStore = { on: false, map: {}, stamp: Date.now(), loaded: false, loading: false, putTimer: 0, viewer: null };
  const previewHash = (text) => {
    let h = 2166136261;
    const s = String(text || "");
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(36);
  };
  const previewNameFor = (tag) => "p" + previewHash(tag) + ".webp";
  const previewUrlFor = (tag) => {
    const name = previewStore.map[String(tag || "")];
    return name ? "/moss_yxbox/preview/" + name + "?t=" + (previewStore.stamp || 0) : "";
  };
  const savePreviewStore = () => {
    if (!previewStore.loaded) {
      showToast("预览索引尚未读完，暂不覆盖现有存档");
      return false;
    }
    if (previewStore.putTimer) clearTimeout(previewStore.putTimer);
    previewStore.putTimer = setTimeout(() => {
      previewStore.putTimer = 0;
      serverStorePut("preview_index", { v: 1, on: !!previewStore.on, tags: previewStore.map }).then((ok) => {
        if (!ok) showToast("预览图索引保存失败，请检查存档目录后重试");
      });
    }, 300);
    return true;
  };
  const loadPreviewStore = () => {
    if (previewStore.loaded || previewStore.loading) return;
    previewStore.loading = true;
    previewStore.loadError = "";
    renderTagLib();
    serverStoreGet("preview_index", true)
      .then((data) => {
        if (data && typeof data === "object") {
          previewStore.on = !!data.on;
          if (data.tags && typeof data.tags === "object") previewStore.map = data.tags;
        }
        previewStore.loaded = true;
        previewStore.loading = false;
        renderTagLib();
      })
      .catch((error) => {
        previewStore.loadError = String(error?.message || error || "读取失败");
        previewStore.loading = false;
        renderTagLib();
      });
  };
  const previewPut = (name, dataUrl) => {
    const body = JSON.stringify({ data: String(dataUrl || "") });
    if (globalThis.api && typeof globalThis.api.fetchApi === "function") {
      return globalThis.api.fetchApi("/moss_yxbox/preview/" + name, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
    }
    return fetch("/moss_yxbox/preview/" + name, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  };
  const previewRemove = (name) => {
    const url = "/moss_yxbox/preview/" + name;
    if (globalThis.api && typeof globalThis.api.fetchApi === "function") {
      return globalThis.api.fetchApi(url, { method: "DELETE" });
    }
    return fetch(url, { method: "DELETE" });
  };
  const previewFromFile = (file) => new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const img = new Image();
          img.onload = () => {
            try {
              const max = 256;
              const w0 = img.naturalWidth || img.width || 1;
              const h0 = img.naturalHeight || img.height || 1;
              const scale = Math.min(1, max / Math.max(w0, h0));
              const w = Math.max(1, Math.round(w0 * scale));
              const h = Math.max(1, Math.round(h0 * scale));
              const cv = document.createElement("canvas");
              cv.width = w;
              cv.height = h;
              const ctx = cv.getContext && cv.getContext("2d");
              if (!ctx) return resolve("");
              ctx.drawImage(img, 0, 0, w, h);
              // 256px 的小图用 WebP（体积约为 PNG 的 1/10），不支持就退回 JPEG / PNG
              let out = "";
              try { out = cv.toDataURL ? cv.toDataURL("image/webp", 0.85) : ""; } catch (error) { out = ""; }
              if (out && out.indexOf("data:image/webp") === 0) resolve(out);
              else {
                try { out = cv.toDataURL ? cv.toDataURL("image/jpeg", 0.85) : ""; } catch (error) { out = ""; }
                resolve(out || (cv.toDataURL ? cv.toDataURL("image/png") : ""));
              }
            } catch (error) {
              resolve("");
            }
          };
          img.onerror = () => resolve("");
          img.src = String(reader.result || "");
        } catch (error) {
          resolve("");
        }
      };
      reader.onerror = () => resolve("");
      reader.readAsDataURL(file);
    } catch (error) {
      resolve("");
    }
  });
  const previewImport = (tag) => {
    const input = el("input", "");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.style.display = "none";
    try { document.body.appendChild(input); } catch (error) { /* 忽略 */ }
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (!file) return;
      previewFromFile(file).then((dataUrl) => {
        if (!dataUrl) {
          showToast("预览图读取失败：请换一张 png / jpg / webp");
          return;
        }
        const name = previewNameFor(tag);
        previewPut(name, dataUrl)
          .then((res) => {
            if (!res?.ok) throw new Error("保存失败");
            previewStore.map[String(tag)] = name;
            previewStore.stamp = Date.now();
            savePreviewStore();
            renderTagLib();
            showToast("已保存「" + String(tag).slice(0, 24) + "」的预览图");
          })
          .catch(() => showToast("预览图保存失败：用户目录不可写？"));
      });
      try { input.remove(); } catch (error) { /* 忽略 */ }
    });
    input.click();
  };
  const previewDeleteTag = async (tag) => {
    const key = String(tag || "");
    const name = previewStore.map[key];
    if (!name) return;
    try {
      if (!(await previewRemove(name))?.ok) throw new Error("删除失败");
    } catch (_error) {
      showToast("预览图删除失败，未更改索引");
      return;
    }
    if (previewStore.map[key] !== name) return;
    delete previewStore.map[key];
    previewStore.stamp = Date.now();
    savePreviewStore();
    if (previewStore.viewer) previewStore.viewer.style.display = "none";
    renderTagLib();
    showToast("已删除「" + key.slice(0, 24) + "」的预览图");
  };
  const buildPreviewViewer = () => {
    if (previewStore.viewer) return previewStore.viewer;
    ensureEditorStyle();
    const overlay = el("div", "yx-modal yx-pv-modal");
    overlay.style.display = "none";
    overlay.style.zIndex = "100070";
    const box = el("div", "yx-pv-box");
    overlay.appendChild(box);
    const bar = el("div", "yx-pv-bar");
    const title = el("div", "yx-pv-title", "");
    bar.appendChild(title);
    const grow = el("div", "yx-editor-grow", "");
    bar.appendChild(grow);
    box.appendChild(bar);
    const body = el("div", "yx-pv-body");
    box.appendChild(body);
    const foot = el("div", "yx-pv-foot");
    const replaceBtn = el("button", "yx-chip", "换一张");
    replaceBtn.type = "button";
    const delBtn = el("button", "yx-chip", "删除");
    delBtn.type = "button";
    const closeBtn = el("button", "yx-chip", "关闭");
    closeBtn.type = "button";
    foot.appendChild(replaceBtn);
    foot.appendChild(delBtn);
    foot.appendChild(closeBtn);
    box.appendChild(foot);
    overlay.addEventListener("pointerdown", (event) => {
      if (event.target === overlay) overlay.style.display = "none";
    });
    document.body.appendChild(overlay);
    closeBtn.addEventListener("click", () => { overlay.style.display = "none"; });
    Object.assign(previewStore, { viewer: overlay, pvBody: body, pvTitle: title, pvTag: "" });
    replaceBtn.addEventListener("click", () => {
      const tag = String(previewStore.pvTag || "");
      overlay.style.display = "none";
      if (tag) previewImport(tag);
    });
    let delArmed = false;
    let delTimer = 0;
    const disarmDel = () => {
      delArmed = false;
      if (delTimer) clearTimeout(delTimer);
      delTimer = 0;
      delBtn.textContent = "删除";
      delBtn.classList.remove("yx-tag-act-warn");
    };
    delBtn.addEventListener("click", () => {
      if (!delArmed) {
        delArmed = true;
        delBtn.textContent = "确认删除";
        delBtn.classList.add("yx-tag-act-warn");
        delTimer = setTimeout(disarmDel, 4000);
        return;
      }
      disarmDel();
      previewDeleteTag(previewStore.pvTag);
    });
    return overlay;
  };
  const openPreviewViewer = (tag) => {
    const overlay = buildPreviewViewer();
    const url = previewUrlFor(tag);
    previewStore.pvTag = String(tag || "");
    previewStore.pvTitle.textContent = String(tag || "");
    previewStore.pvBody.textContent = "";
    const img = el("img", "yx-pv-img");
    img.src = url || "";
    img.alt = String(tag || "");
    previewStore.pvBody.appendChild(img);
    overlay.style.display = "flex";
  };


  // ===== 编辑库设置（通用 / 数据与存档）=====
const setState = { tab: "common", dom: null };

const renderStorageSettings = (host) => {
  host.textContent = "";
  host.appendChild(el("div", "yx-set-lab", "存档目录"));
  const pathBox = el("div", "yx-set-note", String(state.storeDir || storeDirPath || "读取中…"));
  host.appendChild(pathBox);
  const copyRow = el("div", "yx-set-row");
  const copyBtn = el("button", "yx-chip", "复制路径");
  copyBtn.type = "button";
  copyBtn.addEventListener("click", () => {
    const text = String(state.storeDir || storeDirPath || "");
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        Promise.resolve(navigator.clipboard.writeText(text)).then(() => showToast("路径已复制")).catch(() => showToast(text));
      } else showToast(text);
    } catch (error) { showToast(text); }
  });
  copyRow.appendChild(copyBtn);
  const reloadBtn = el("button", "yx-chip", "重新读取");
  reloadBtn.type = "button";
  reloadBtn.addEventListener("click", () => {
    serverStoreGet("presets", true).then((data) => {
      if (data && Array.isArray(data.items) && Array.isArray(data.folders)) storeCache.presets = data;
      pathBox.textContent = String(state.storeDir || storeDirPath || "（没读到）");
      showToast("已重新读取存档目录");
    }).catch(() => showToast("读取失败，看控制台"));
  });
  copyRow.appendChild(reloadBtn);
  host.appendChild(copyRow);

  host.appendChild(el("div", "yx-set-sep", ""));
  host.appendChild(el("div", "yx-set-lab", "自定义存档路径（留空＝默认 user/default/moss_yxbox）"));
  const dirRow = el("div", "yx-set-row");
  const dirInput = el("input", "yx-set-input");
  dirInput.placeholder = "如 D:/moss_yxbox_data（必须是能写的目录）";
  Promise.resolve(serverStoreGet("config")).then((cfg) => {
    if (cfg && typeof cfg === "object" && cfg.dir) dirInput.value = String(cfg.dir);
  }).catch(() => {});
  dirInput.addEventListener("keydown", (event) => { if (event.key === "Enter") event.preventDefault(); });
  dirRow.appendChild(dirInput);
  const saveDir = el("button", "yx-chip", "保存路径");
  saveDir.type = "button";
  saveDir.addEventListener("click", () => {
    const dir = String(dirInput.value || "").trim();
    Promise.resolve(serverStorePut("config", { dir }))
      .then((ok) => {
        if (!ok) throw new Error("存档目录未更改，请检查路径和写入权限");
        return serverStoreGet("presets", true);
      })
      .then((presets) => {
        storeCache.presets = presets || { version: 1, folders: [], items: [] };
        pathBox.textContent = String(state.storeDir || storeDirPath || "（没读到）");
        showToast("存档路径已保存，请刷新页面以加载该目录的编辑库");
      })
      .catch((error) => showToast("保存失败：" + String((error && error.message) || error).slice(0, 90)));
  });
  dirRow.appendChild(saveDir);
  const resetDir = el("button", "yx-chip", "恢复默认");
  resetDir.type = "button";
  resetDir.addEventListener("click", () => { dirInput.value = ""; saveDir.click(); });
  dirRow.appendChild(resetDir);
  host.appendChild(dirRow);
  host.appendChild(el("div", "yx-set-note",
    "改路径后，新的存档会写到新目录；旧目录里的文件不会自动搬过去（想搬就先把旧目录文件拷过去再改）。"));

  host.appendChild(el("div", "yx-set-sep", ""));
  host.appendChild(el("div", "yx-set-lab", "插件存档备份与恢复"));
  const ioRow = el("div", "yx-set-row");
  const names = ["presets", "editor", "tags_custom", "preview_index", "config"];
  const exportBtn = el("button", "yx-chip", "导出插件存档");
  exportBtn.type = "button";
  exportBtn.title = "导出预设、编辑库偏好、自定义标签、预览图索引和存档设置；不含图片文件";
  exportBtn.addEventListener("click", async () => {
    try {
      const pack = { v: 1, at: new Date().toISOString(), items: {} };
      for (const name of names) {
        const data = await storeCacheGet(name);
        if (data !== null && data !== undefined) pack.items[name] = data;
      }
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = el("a", "");
      link.href = url;
      link.download = "moss_yxbox_backup_" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".json";
      document.body.appendChild(link);
      link.click();
      setTimeout(() => { try { URL.revokeObjectURL(url); link.remove(); } catch (_e) { /* 忽略 */ } }, 2000);
      showToast("已导出 " + Object.keys(pack.items).length + " 份存档");
    } catch (error) {
      showToast("导出失败：" + String((error && error.message) || error).slice(0, 100));
    }
  });
  ioRow.appendChild(exportBtn);
  const importBtn = el("button", "yx-chip", "导入插件存档");
  importBtn.type = "button";
  importBtn.addEventListener("click", () => {
    const inp = el("input", "");
    inp.type = "file";
    inp.accept = ".json,application/json";
    inp.style.display = "none";
    inp.addEventListener("change", async () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      try {
        const pack = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
        const items = pack && pack.items ? pack.items : null;
        if (!items || typeof items !== "object" || Array.isArray(items) || !names.some(key => Object.hasOwn(items, key))) throw new Error("不是本插件导出的备份文件");
        let count = 0;
        // 先确定目标目录，否则恢复的数据会留在旧目录，切换后看似丢失。
        for (const name of ["config", ...names.filter(key => key !== "config")]) {
          if (!Object.hasOwn(items, name)) continue;
          if (!await serverStorePut(name, items[name])) throw new Error(`${name} 写入失败（已写入 ${count} 份，后续未执行）`);
          count += 1;
        }
        if (items.presets) storeCache.presets = items.presets;
        pathBox.textContent = String(state.storeDir || storeDirPath || "（没读到）");
        if (tagOver.loaded && items.tags_custom) { tagOver.loaded = false; loadMine(); }
        showToast("已导入 " + count + " 份存档（重开编辑库 / 刷新页面后生效）");
      } catch (error) {
        showToast("导入失败：" + String((error && error.message) || error).slice(0, 100));
      } finally {
        inp.remove();
      }
    });
    document.body.appendChild(inp);
    inp.click();
  });
  ioRow.appendChild(importBtn);
  host.appendChild(ioRow);
  host.appendChild(el("div", "yx-set-note",
    "包含预设、编辑库偏好、自定义标签、预览图索引和存档设置。不含图片文件或浏览器配色方案。备份可能含私人信息，请勿公开分享。"));
};

const renderEditorSettings = () => {
  const dom = setState.dom;
  if (!dom) return;
  dom.tabCommon.classList.toggle("yx-set-tab-on", setState.tab === "common");
  dom.tabData.classList.toggle("yx-set-tab-on", setState.tab === "data");
  dom.body.textContent = "";
  if (setState.tab === "common") {
    const mkCheck = (label, checked, onChange) => {
      const row = el("label", "yx-set-row");
      const box = el("input", "");
      box.type = "checkbox";
      box.checked = !!checked;
      box.addEventListener("change", onChange);
      row.appendChild(box);
      row.appendChild(el("span", "", label));
      dom.body.appendChild(row);
      return box;
    };
    mkCheck("悬停说明（指向按钮/标签时显示用法）", editorState.tipOn, (event) => {
      editorState.tipOn = !!event.target.checked;
      saveEditorPrefs();
    });
    mkCheck("在 Tag 列表里显示预览图（只显示你导入过的）", previewStore.on, (event) => {
      if (!previewStore.loaded) {
        event.target.checked = !!previewStore.on;
        loadPreviewStore();
        showToast("正在读取预览索引，请稍后再试");
        return;
      }
      previewStore.on = !!event.target.checked;
      savePreviewStore();
      renderTagLib();
    });
    const row = el("div", "yx-set-row");
    const reset = el("button", "yx-chip", "重置窗口位置");
    reset.type = "button";
    reset.addEventListener("click", () => {
      editorCenterPos();
      applyEditorPos();
      saveEditorPrefs();
      showToast("窗口位置已重置");
    });
    row.appendChild(reset);
    row.appendChild(el("span", "yx-set-note", "拖动窗口顶部的标题栏可以移动；双击标题栏也能重置。"));
    dom.body.appendChild(row);
    dom.body.appendChild(el("div", "yx-set-sep", ""));
    dom.body.appendChild(el("div", "yx-set-note",
      "点击对象行切换编辑目标，描述和文字只改当前框。框内容和配色需点「应用并关闭」；标签库改动独立保存。"));
  } else {
    const host = el("div", "");
    dom.body.appendChild(host);
    renderStorageSettings(host);
  }
};

const openEditorSettings = () => {
  if (setState.dom) {
    setState.dom.overlay.style.display = "flex";
    renderEditorSettings();
    return;
  }
  ensureEditorStyle();
  const overlay = el("div", "yx-modal yx-set-modal");
  overlay.style.display = "none";
  const box = el("div", "yx-set-box");
  overlay.appendChild(box);
  const head = el("div", "yx-set-head");
  head.appendChild(el("div", "yx-set-title", "编辑库设置"));
  head.appendChild(el("div", "yx-set-grow", ""));
  const x = el("button", "yx-chip", "×");
  x.type = "button";
  x.addEventListener("click", () => { overlay.style.display = "none"; });
  head.appendChild(x);
  box.appendChild(head);
  const tabs = el("div", "yx-set-tabs");
  const tabCommon = el("button", "yx-set-tab", "通用");
  const tabData = el("button", "yx-set-tab", "数据与存档");
  for (const pair of [[tabCommon, "common"], [tabData, "data"]]) {
    pair[0].type = "button";
    pair[0].addEventListener("click", () => { setState.tab = pair[1]; renderEditorSettings(); });
    tabs.appendChild(pair[0]);
  }
  box.appendChild(tabs);
  const body = el("div", "yx-set-body");
  box.appendChild(body);
  overlay.addEventListener("pointerdown", (event) => {
    if (event.target === overlay) overlay.style.display = "none";
  });
  document.body.appendChild(overlay);
  setState.dom = { overlay, box, body, tabCommon, tabData };
  overlay.style.display = "flex";
  renderEditorSettings();
};

// ── 编辑库内的撤销 / 重做 + Tag 库备份与恢复 ────────────────────────────────
const editorEditSnapshot = () => {
  const boxes = editorBoxes().map((box) => ({ id: boxKey(box), desc: String(box.desc || ""), text: String(box.text || "") }));
  const tags = tagOver.loaded ? JSON.stringify(tagOverPayload()) : null;
  return { boxes, tags, palettes: new Map(state.paletteDrafts) };
};

const editorApplySnapshot = (snap) => {
  if (!snap) return;
  editorState.lastUndoAt = 0;
  state.paletteDrafts = new Map(snap.palettes);
  const byId = new Map(editorBoxes().map((box) => [boxKey(box), box]));
  for (const item of snap.boxes || []) {
    const box = byId.get(item.id);
    if (!box) continue;
    box.desc = item.desc;
    box.text = item.text;
  }
  // 仅文字或调色板的撤销不应把尚未加载的标签库写回空值。
  if (snap.tags && snap.tags !== JSON.stringify(tagOverPayload())) {
    const data = JSON.parse(snap.tags);
    tagOver.mine = Array.isArray(data.mine) ? data.mine : tagOver.mine;
    tagOver.fav = Array.isArray(data.fav) ? data.fav : tagOver.fav;
    tagOver.libs = Array.isArray(data.libs) ? data.libs : tagOver.libs;
    tagOver.rename = data.rename && typeof data.rename === "object" ? data.rename : {};
    tagOver.removed = data.removed && typeof data.removed === "object" ? data.removed : {};
    tagOver.moved = data.moved && typeof data.moved === "object" ? data.moved : {};
    tagOver.added = data.added && typeof data.added === "object" ? data.added : {};
    tagLib.mine = tagOver.mine;
    tagLib.libs = tagOver.libs;
    if (tagLib.lib.startsWith("lib:") && !libById(tagLib.lib.slice(4))) libPick("tags");
    tagLibSel.clear();
    saveTagOver();
    renderTagLib();
  }
  editorState.restoring = true;
  editorLoadActive();
  editorSchedulePreview();
  editorState.restoring = false;
};

const editorPushUndo = () => {
  if (!editorState.open) return;
  editorState.undo.push(editorEditSnapshot());
  if (editorState.undo.length > 60) editorState.undo.shift();
  editorState.redo.length = 0;
  editorState.lastUndoAt = 0;
};

const editorUndo = () => {
  if (!editorState.open) return;
  if (state.cancelPalette && !state.cancelPalette.canSwitch()) return;
  if (!editorState.undo.length) {
    showToast("没有可以撤销的编辑库操作");
    return;
  }
  const current = editorEditSnapshot();
  const prev = editorState.undo.pop();
  editorState.redo.push(current);
  editorApplySnapshot(prev);
  showToast("已撤销（编辑库内）");
};

const editorRedo = () => {
  if (!editorState.open) return;
  if (state.cancelPalette && !state.cancelPalette.canSwitch()) return;
  if (!editorState.redo.length) {
    showToast("没有可以重做的编辑库操作");
    return;
  }
  const current = editorEditSnapshot();
  const next = editorState.redo.pop();
  editorState.undo.push(current);
  editorApplySnapshot(next);
  showToast("已重做（编辑库内）");
};

// ── 备份与恢复（只针对 Tag 库数据：我的标签 / 自定义库 / 改名移动删除记录）──
const tagBackupState = { dir: "", dirInput: null, listEl: null, files: [], includePreviews: false };

const bkConfigDir = () => {
  const prefs = state.editorPrefs || {};
  return String(prefs.bkDir || tagBackupState.dir || "").trim();
};

const defaultBackupDir = () => "D:/YXbox Tags Backup";

const bkPost = async (url, body, method) => {
  const api = globalThis.api;
  const init = { method: method || "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) };
  const res = api && typeof api.fetchApi === "function" ? await api.fetchApi(url, init) : await fetch(url, init);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) {
    const detail = (data && (data.error || data.message)) || "HTTP " + res.status;
    throw new Error(detail);
  }
  return data;
};

const bkUrl = (path, params) => {
  const query = Object.keys(params || {}).map((key) => encodeURIComponent(key) + "=" + encodeURIComponent(params[key])).join("&");
  return "/moss_yxbox/" + path + (query ? "?" + query : "");
};

const bkPreviewNames = () => Object.keys(previewStore.map || {}).map((tag) => String(previewStore.map[tag] || "")).filter(Boolean);
const bkFetchPreviewData = async (name) => {
  const url = "/moss_yxbox/preview/" + encodeURIComponent(name) + "?t=" + Date.now();
  try {
    const res = (globalThis.api && typeof globalThis.api.fetchApi === "function")
      ? await globalThis.api.fetchApi(url, { cache: "no-store" })
      : await fetch(url, { cache: "no-store" });
    if (!res || !res.ok) return "";
    const blob = await res.blob();
    return await new Promise((resolve) => {
      try {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => resolve("");
        reader.readAsDataURL(blob);
      } catch (error) {
        resolve("");
      }
    });
  } catch (error) {
    return "";
  }
};
const bkPutPreviewData = async (name, dataUrl) => {
  const body = JSON.stringify({ data: String(dataUrl || "") });
  const res = (globalThis.api && typeof globalThis.api.fetchApi === "function")
    ? await globalThis.api.fetchApi("/moss_yxbox/preview/" + encodeURIComponent(name), { method: "POST", headers: { "Content-Type": "application/json" }, body })
    : await fetch("/moss_yxbox/preview/" + encodeURIComponent(name), { method: "POST", headers: { "Content-Type": "application/json" }, body });
  return !!res?.ok;
};
// 整库快照：Tag 库的全部改动（库/分类/标签/收藏/改名/移动/删除）+ 预览图（dataURL 一起存）
const bkMakeSnapshot = (withPreviews) => {
  const snap = {
    v: 6,
    at: new Date().toISOString(),
    tagOver: tagOverPayload(),
    preview: { on: !!previewStore.on, map: Object.assign({}, previewStore.map || {}) },
    previewFiles: null,
  };
  // 预览图默认不进备份（一张 256px WebP 也有几十 KB，几千张就是几百 MB）；
  // 勾了「包含预览图」也只是写一份清单，图片由后端直接从 previews/ 拷进备份目录，不经过 HTTP body。
  if (withPreviews) {
    const files = [...new Set(bkPreviewNames())];
    if (files.length) snap.previewFiles = { folder: "previews", files };
  }
  return snap;
};


const renderBkList = () => {
  const dom = tagBackupState;
  if (!dom.listEl) return;
  dom.listEl.textContent = "";
  if (!dom.files.length) {
    dom.listEl.appendChild(el("div", "yx-tag-note", "这个目录里还没有备份文件"));
    return;
  }
  for (const item of dom.files) {
    const line = el("div", "yx-bk-item");
    line.appendChild(el("span", "", item.name));
    line.appendChild(el("span", "yx-tag-note", Math.round(Number(item.size || 0) / 1024) + " KB"));
    line.appendChild(el("span", "yx-tag-lv3space"));
    const use = el("button", "yx-chip", "恢复");
    use.type = "button";
    use.addEventListener("click", () => bkRestore(item.name));
    const del = el("button", "yx-chip", "删除");
    del.type = "button";
    del.addEventListener("click", () => del.__yxArmed ? del.__yxArmRun() : armConfirm(del, () => bkDelete(item.name), "确认删除"));
    line.appendChild(use);
    line.appendChild(del);
    dom.listEl.appendChild(line);
  }
};

const bkSave = async () => {
  if (!tagOver.loaded || !previewStore.loaded) return showToast("标签库或预览索引尚未读好，请稍后再备份");
  let dir = String(tagBackupState.dirInput ? tagBackupState.dirInput.value : "").trim();
  if (!dir) {
    dir = defaultBackupDir();
    if (tagBackupState.dirInput) tagBackupState.dirInput.value = dir;
  }
  const name = "moss_yxbox_tags_" + new Date().toISOString().replace(/\D/g, "") + ".json";
  const snap = bkMakeSnapshot(!!tagBackupState.includePreviews);
  try {
    if (snap.previewFiles) snap.previewFiles.folder = name + ".previews";
    const res = await bkPost(bkUrl("backup"), { dir, name, data: snap });
    let imageNote = "";
    if (snap.previewFiles) {
      try {
        const cp = await bkPost(bkUrl("backup/previews"), { dir, name, names: snap.previewFiles.files });
        imageNote = `（预览图 ${Number(cp.count) || 0}/${snap.previewFiles.files.length} 张）`;
      } catch (error) {
        imageNote = "（预览图拷贝失败：" + error.message + "）";
      }
    }
    tagBackupState.dir = dir;
    if (!state.editorPrefs) state.editorPrefs = {};
    state.editorPrefs.bkDir = dir;
    saveEditorPrefs();
    await bkRefreshList();
    showToast("标签库已备份到：" + res.path + imageNote);
  } catch (error) {
    const msg = error && error.message ? error.message : String(error);
    try {
      const blob = new Blob([JSON.stringify({ ...snap, previewFiles: null }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = el("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e2) { /* 忽略 */ } }, 4000);
      showToast("写盘失败（" + msg + "），已改为下载标签库 JSON，不含预览图文件");
    } catch (e2) {
      showToast("备份失败：" + msg);
    }
  }
};

const bkRefreshList = async () => {
  const dir = String(tagBackupState.dirInput ? tagBackupState.dirInput.value : "").trim();
  if (!dir) return;
  try {
    const res = await bkPost(bkUrl("backup", { dir }), undefined, "GET");
    tagBackupState.dir = dir;
    tagBackupState.files = Array.isArray(res.files) ? res.files : [];
    renderBkList();
  } catch (error) {
    tagBackupState.files = [];
    renderBkList();
    showToast("读取备份目录失败：" + (error && error.message ? error.message : String(error)));
  }
};

const bkApplyPayload = async (data, opts) => {
  if (!tagOver.loaded) {
    showToast("标签库尚未读完，暂不恢复备份");
    return false;
  }
  if (!data || typeof data !== "object") {
    showToast("这个文件不是插件的 Tag 库备份");
    return false;
  }
  // v5 起备份是整库包裹（{v,tagOver,preview,images}）；v4 及更早是扁平的 tagOver。
  const wrap = data.tagOver && typeof data.tagOver === "object" ? data.tagOver : data;
  const hasTagPayload = Array.isArray(wrap.mine) || Array.isArray(wrap.fav) || Array.isArray(wrap.libs)
    || (wrap.rename && typeof wrap.rename === "object") || (wrap.removed && typeof wrap.removed === "object")
    || (wrap.moved && typeof wrap.moved === "object") || (wrap.added && typeof wrap.added === "object");
  if (!hasTagPayload || Array.isArray(wrap)) {
    showToast("这个文件不是有效的 Tag 库备份，当前数据未改变");
    return false;
  }
  const restoredTags = {
    v: 4,
    mine: Array.isArray(wrap.mine) ? wrap.mine : [],
    fav: Array.isArray(wrap.fav) ? wrap.fav : [],
    libs: Array.isArray(wrap.libs) ? wrap.libs.map(libMigrate).filter(Boolean) : [],
    rename: wrap.rename && typeof wrap.rename === "object" ? wrap.rename : (wrap.renamed && typeof wrap.renamed === "object" ? wrap.renamed : {}),
    removed: wrap.removed && typeof wrap.removed === "object" ? wrap.removed : {},
    moved: wrap.moved && typeof wrap.moved === "object" ? wrap.moved : {},
    added: wrap.added && typeof wrap.added === "object" ? wrap.added : {},
  };
  if (!await serverStorePut("tags_custom", restoredTags)) {
    showToast("恢复失败：标签库写入失败，当前数据未改变");
    return false;
  }
  editorPushUndo();
  Object.assign(tagOver, restoredTags);
  tagLib.mine = tagOver.mine;
  tagLib.libs = tagOver.libs;

  const images = data.images && typeof data.images === "object" ? data.images : null;
  const preview = data.preview && typeof data.preview === "object" ? data.preview : null;
  const files = data.previewFiles && Array.isArray(data.previewFiles.files) ? data.previewFiles.files : null;
  let restored = 0;
  let imageError = "";
  if (files && files.length) {
    const baseDir = String((opts && opts.dir) || tagBackupState.dir || (tagBackupState.dirInput ? tagBackupState.dirInput.value : "") || "").trim().replace(/[\\/]+$/, "");
    const folder = String(data.previewFiles.folder || "").trim();
    if (baseDir && folder) {
      try {
        const res = await bkPost(bkUrl("preview/restore"), { dir: baseDir + "/" + folder, names: files });
        restored = Number(res && res.count) || 0;
      } catch (error) {
        imageError = "预览图恢复失败：" + (error && error.message ? error.message : String(error));
      }
    } else imageError = "未找到预览图备份目录";
    if (!imageError && restored < files.length) imageError = `预览图仅恢复 ${restored}/${files.length} 张`;
  }
  if (images) {
    for (const name of Object.keys(images)) {
      const dataUrl = String(images[name] || "");
      if (!/^data:image\//i.test(dataUrl)) continue;
      try {
        if (await bkPutPreviewData(name, dataUrl)) restored += 1;
        else imageError = "部分预览图写入失败";
      } catch (error) { imageError = "部分预览图写入失败"; }
    }
  }
  if (preview) {
    const map = preview.map && typeof preview.map === "object" ? preview.map : {};
    if (await serverStorePut("preview_index", { v: 1, on: !!preview.on, tags: map })) {
      previewStore.map = map;
      previewStore.on = !!preview.on;
      previewStore.stamp = Date.now();
    } else {
      imageError = "预览图索引写入失败";
    }
  }

  renderTagLib();
  showToast(imageError ? "标签库已恢复，" + imageError : (restored ? "已从备份恢复（预览图 " + restored + " 张）" : "已从备份恢复"));
  return true;
};

const bkRestore = async (name) => {
  const dir = String(tagBackupState.dirInput ? tagBackupState.dirInput.value : "").trim();
  try {
    // 恢复前先把手上的状态存一份，万一后悔还能退回来
    try {
      const before = "before_restore_" + new Date().toISOString().replace(/\D/g, "") + ".json";
      await bkPost(bkUrl("backup"), { dir, name: before, data: await bkMakeSnapshot() });
    } catch (error) { /* 存不下也不挡恢复 */ }
    const res = await bkPost(bkUrl("backup/file", { dir, name }), undefined, "GET");
    if (!await bkApplyPayload(JSON.parse(String(res.data || "{}")), { dir })) throw new Error("备份内容无效");
    await bkRefreshList();
  } catch (error) {
    const msg = error && error.message ? error.message : String(error);
    const hint = /404|not found|未找到/i.test(msg) ? "（后端接口没生效的话，请重启一次 ComfyUI）" : "";
    showToast("恢复失败：" + msg + hint);
  }
};

const bkDelete = async (name) => {
  const dir = String(tagBackupState.dirInput ? tagBackupState.dirInput.value : "").trim();
  try {
    await bkPost(bkUrl("backup/file", { dir, name }), undefined, "DELETE");
    showToast("已删除备份：" + name);
    await bkRefreshList();
  } catch (error) {
    showToast("删除失败：" + (error && error.message ? error.message : String(error)));
  }
};

const bkImportDb = async (file, target) => {
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    const res = await bkPost(bkUrl("taglib/import"), { name: file.name || "tags.db", data: btoa(binary) });
    const groups = Array.isArray(res.groups) ? res.groups : [];
    if (!groups.length) {
      showToast("这个文件里没有读到标签分类");
      return;
    }
    editorPushUndo();
    if (!Array.isArray(tagOver.libs)) tagOver.libs = [];
    const baseName = String(file.name || "导入的标签库").replace(/\.[^.]+$/, "").slice(0, 40);
    const useMine = target === "mine";
    const lib = { id: "i" + Date.now().toString(36), name: useMine ? "导入-" + baseName : baseName, cats: [] };
    for (const group of groups) {
      const cat = { name: String(group.name || "分类"), tags: [] };
      for (const sub of group.subs || []) {
        for (const tag of sub.tags || []) {
          const text = String((tag && tag[0]) || "").trim();
          if (!text) continue;
          cat.tags.push({ t: text, cn: String((tag && tag[1]) || "").trim() });
        }
      }
      if (cat.tags.length) lib.cats.push(cat);
    }
    if (!lib.cats.length) {
      showToast("这个文件里没有标签内容");
      return;
    }
    if (useMine) {
      for (const cat of lib.cats) {
        for (const tag of cat.tags) tagOver.mine.push({ t: tag.t, cn: tag.cn });
      }
      showToast("已导入 " + lib.cats.length + " 个分类、" + res.total + " 个标签到「我的」");
    } else {
      tagOver.libs.push(lib);
      tagLib.lib = "lib:" + lib.id;
      syncTagLegacy();
      showToast("已导入 " + lib.cats.length + " 个分类、" + res.total + " 个标签（页签最右边）");
    }
    saveTagOver();
    renderTagLib();
  } catch (error) {
    showToast("导入失败：" + (error && error.message ? error.message : String(error)));
  }
};

const bkImportJsonFile = (file) => {
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => showToast("读取文件失败");
  reader.onload = () => {
    try {
      bkApplyPayload(JSON.parse(String(reader.result || "{}"))).then((ok) => {
        if (!ok) showToast("备份未应用，当前数据未改变");
      }).catch((error) => {
        showToast("恢复失败：" + String(error?.message || error || "未知错误").slice(0, 100));
      });
    } catch (error) {
      showToast("这个文件不是有效的备份 JSON");
    }
  };
  reader.readAsText(file);
};

const openTagBackup = () => {
  ensureEditorStyle();
  const overlay = el("div", "yx-modal yx-bk-modal");
  overlay.style.zIndex = "100006";
  const box = el("div", "yx-set-box");
  const head = el("div", "yx-set-head");
  head.appendChild(el("div", "yx-set-title", "Tag 库备份"));
  const closeX = el("button", "yx-chip yx-editor-xbtn", "×");
  closeX.type = "button";
  head.appendChild(closeX);
  box.appendChild(head);
  const body = el("div", "yx-set-body");

  body.appendChild(el("div", "yx-set-note", "备份只包含 Tag 库：你的标签、自定义库、改名/移动/删除记录；不涉及框对象与画布。"));
  const dirRow = el("div", "yx-bk-row");
  dirRow.appendChild(el("span", "yx-set-lab", "备份文件夹"));
  const dirInput = el("input", "yx-set-input");
  dirInput.placeholder = "D:/YXbox Tags Backup（留空就用它，会自动创建）";
  dirInput.value = bkConfigDir() || defaultBackupDir();
  dirRow.appendChild(dirInput);
  const saveDir = el("button", "yx-chip", "记住这个目录");
  saveDir.type = "button";
  saveDir.addEventListener("click", () => {
    const dir = String(dirInput.value || "").trim();
    if (!dir) { showToast("先填目录"); return; }
    tagBackupState.dir = dir;
    if (!state.editorPrefs) state.editorPrefs = {};
    state.editorPrefs.bkDir = dir;
    saveEditorPrefs();
    showToast("已记住备份目录");
    bkRefreshList();
  });
  dirRow.appendChild(saveDir);
  const doBackup = el("button", "yx-chip yx-chip-main", "立即备份");
  doBackup.type = "button";
  doBackup.addEventListener("click", bkSave);
  dirRow.appendChild(doBackup);
  body.appendChild(dirRow);
  const pvRow = el("div", "yx-bk-row");
  const pvLab = el("label", "yx-tag-pv");
  const pvChk = el("input", "");
  pvChk.type = "checkbox";
  pvChk.checked = !!tagBackupState.includePreviews;
  pvChk.addEventListener("change", () => {
    tagBackupState.includePreviews = !!pvChk.checked;
    showToast(pvChk.checked ? "备份会连预览图一起拷到备份文件夹的 .previews 子目录（体积大）" : "备份只存 Tag 库数据，不含预览图");
  });
  pvLab.appendChild(pvChk);
  pvLab.appendChild(el("span", "", "包含预览图（体积大）"));
  pvLab.title = "勾上以后会把预览图原文件拷到备份旁边的 <备份名>.previews 文件夹；恢复时一起拷回来。不勾则只备份标签库本身，体积小很多。";
  pvRow.appendChild(pvLab);
  pvRow.appendChild(el("span", "yx-set-note", "预览图默认不进备份；勾上后按文件夹拷贝，不塞进 JSON。"));
  body.appendChild(pvRow);
  const listEl = el("div", "yx-bk-list");
  body.appendChild(listEl);

  const restoreRow = el("div", "yx-bk-row");
  const jsonIn = el("input", "");
  jsonIn.type = "file";
  jsonIn.accept = ".json";
  jsonIn.style.display = "none";
  jsonIn.addEventListener("change", () => {
    const file = jsonIn.files && jsonIn.files[0];
    if (file) bkImportJsonFile(file);
    jsonIn.value = "";
  });
  const restoreBtn = el("button", "yx-chip", "从本机文件恢复");
  restoreBtn.type = "button";
  restoreBtn.addEventListener("click", () => jsonIn.click());
  restoreRow.appendChild(restoreBtn);
  restoreRow.appendChild(jsonIn);
  body.appendChild(restoreRow);

  box.appendChild(body);

  const foot = el("div", "yx-set-foot");
  const closeBtn = el("button", "yx-chip", "关闭");
  closeBtn.type = "button";
  foot.appendChild(closeBtn);
  box.appendChild(foot);
  overlay.appendChild(box);
  document.body.appendChild(overlay);

  tagBackupState.dirInput = dirInput;
  tagBackupState.listEl = listEl;
  tagBackupState.files = [];
  renderBkList();
  if (dirInput.value) bkRefreshList();

  const close = () => { try { overlay.remove(); } catch (error) { /* 忽略 */ } };
  closeX.addEventListener("click", close);
  closeBtn.addEventListener("click", close);
  overlay.addEventListener("pointerdown", (event) => { if (event.target === overlay) close(); });
};

const buildEditor = () => {
    if (editorState.dom) return editorState.dom;
    ensureEditorStyle();
    const overlay = el("div", "yx-float yx-editor-modal");
    overlay.style.display = "none";
    const panel = el("div", "yx-editor");
    overlay.appendChild(panel);

    const head = el("div", "yx-editor-head");
    head.appendChild(el("div", "yx-editor-title", "提示词编辑库"));
    const countEl = el("div", "yx-editor-count", "");
    head.appendChild(countEl);
    head.appendChild(el("div", "yx-editor-grow", ""));
    const tipBtn = el("button", "yx-chip yx-editor-tipbtn", "悬停说明：开");
    tipBtn.type = "button";
    tipBtn.title = "打开后把鼠标停在参数/按钮上会显示说明；关掉就不再显示提示气泡";
    const syncTip = () => {
      tipBtn.textContent = "悬停说明：" + (editorState.tipOn === false ? "关" : "开");
      tipBtn.classList.toggle("yx-chip-on", editorState.tipOn !== false);
    };
    syncTip();
    tipBtn.addEventListener("click", () => {
      editorState.tipOn = editorState.tipOn === false;
      syncTip();
      saveEditorPrefs();
    });
    head.appendChild(tipBtn);
    const backupBtn = el("button", "yx-chip yx-editor-bkbtn", "Tag 库备份");
    backupBtn.type = "button";
    backupBtn.title = "备份 / 恢复 / 导入 Tag 库（只针对 Tag 库，不含框对象）";
    backupBtn.addEventListener("click", () => openTagBackup());
    head.appendChild(backupBtn);
    const closeX = el("button", "yx-chip yx-editor-xbtn", "×");
    closeX.type = "button";
    closeX.title = "放弃框内容与配色预览，标签库改动独立保存";
    closeX.addEventListener("click", () => closePromptEditor(false));
    head.appendChild(closeX);
    head.style.cursor = "move";
    let editorDrag = null;
    let dragMove = null;
    let dragUp = null;
    const stopDrag = () => {
      if (dragMove) globalThis.removeEventListener("pointermove", dragMove, true);
      if (dragUp) {
        globalThis.removeEventListener("pointerup", dragUp, true);
        globalThis.removeEventListener("pointercancel", dragUp, true);
      }
      dragMove = null;
      dragUp = null;
    };
    head.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const tag = String((event.target && event.target.tagName) || "").toLowerCase();
      if (tag === "button" || tag === "input" || tag === "textarea" || tag === "select" || tag === "a") return;
      const pos = editorState.pos || { x: 0, y: 0 };
      editorDrag = { x: event.clientX, y: event.clientY, bx: Number(pos.x) || 0, by: Number(pos.y) || 0 };
      // 移动/抬起挂 window 捕获阶段，鼠标移出标题栏（甚至移出窗口）也能继续拖
      dragMove = (moveEvent) => {
        if (!editorDrag) return;
        editorState.pos = editorClampPos(editorDrag.bx + (moveEvent.clientX - editorDrag.x), editorDrag.by + (moveEvent.clientY - editorDrag.y));
        applyEditorPos();
      };
      dragUp = () => {
        editorDrag = null;
        stopDrag();
        saveEditorPrefs();
      };
      globalThis.addEventListener("pointermove", dragMove, true);
      globalThis.addEventListener("pointerup", dragUp, true);
      globalThis.addEventListener("pointercancel", dragUp, true);
      event.preventDefault();
    });
    head.addEventListener("dblclick", () => {
      editorCenterPos();
      applyEditorPos();
      saveEditorPrefs();
    });
    panel.appendChild(head);

    const body = el("div", "yx-editor-body");
    const topWrap = el("div", "yx-editor-topwrap");
    // 左：对象列表（固定，不随 Tag 区滚动）
    const left = el("div", "yx-editor-col yx-editor-left");
    left.appendChild(el("div", "yx-editor-colhead", "框对象 · 点击行切换编辑目标"));
    const objList = el("div", "yx-editor-objs");
    left.appendChild(objList);
    topWrap.appendChild(left);

    // 右：描述 | 文字 同一行
    const mid = el("div", "yx-editor-fields");
    const fieldOf = (labelText, key, placeholder) => {
      const wrap = el("div", "yx-editor-field");
      const bar = el("div", "yx-editor-fieldbar");
      bar.appendChild(el("span", "yx-editor-flabel", labelText));
      const hint = el("span", "yx-editor-fhint", "");
      bar.appendChild(hint);
      wrap.appendChild(bar);
      const area = el("textarea", "yx-editor-area");
      area.placeholder = placeholder;
      area.spellcheck = false;
      area.dataset.yxKey = key;
      area.addEventListener("focus", () => {
        if (editorState.dom) editorState.dom.lastKey = key;
      });
      area.addEventListener("input", () => editorWriteField(key, area.value));
      wrap.appendChild(area);
      return { wrap, area, hint };
    };
    const descField = fieldOf("描述", "desc", "这个框的画面描述（自然语言，可插入 tag）");
    const textField = fieldOf("文字", "text", "要画在框里的文字（可插入 tag）");
    mid.appendChild(descField.wrap);
    mid.appendChild(textField.wrap);
    topWrap.appendChild(mid);
    body.appendChild(topWrap);

    const paletteTools = el("div", "yx-pal-tools");
    const itemPalette = makePaletteButton("yx-pal-active", () => editorState.active);
    const overallPalette = makePaletteButton("yx-pal-overall", () => null);
    const paletteHint = el("span", "yx-pal-hint");
    paletteTools.append(itemPalette, overallPalette, paletteHint);
    body.appendChild(paletteTools);

    // 下：tag 库（顶部一行＝标题 + 页签 + 预览图开关；搜索 + 单一滚动容器）
    const tagsWrap = el("div", "yx-editor-tags");
    const tagHead = el("div", "yx-editor-taghead");
    tagsWrap.appendChild(tagHead);
    const tagPanel = el("div", "yx-editor-taghost");
    tagsWrap.appendChild(tagPanel);
    body.appendChild(tagsWrap);
    tagLib.head = tagHead;
    try { buildTagLib(tagPanel); tagLibRefreshHeader(); } catch (error) { console.error("[MOSS YXBOX] Tag 库初始化失败", error); }
    panel.appendChild(body);

    const foot = el("div", "yx-editor-foot");
    const note = el("div", "yx-editor-note", "框内容和配色需点应用；标签库独立保存");
    note.title = "还原或关闭不保存只放弃框内容和配色预览，不会回退标签库改动。";
    foot.appendChild(note);
    const undoBtn = el("button", "yx-chip yx-editor-btn", "撤销");
    undoBtn.type = "button";
    undoBtn.title = "撤销编辑库里的操作（只影响本弹窗，不动节点撤销栈）";
    undoBtn.addEventListener("click", editorUndo);
    foot.appendChild(undoBtn);
    const redoBtn = el("button", "yx-chip yx-editor-btn", "重做");
    redoBtn.type = "button";
    redoBtn.title = "重做编辑库里的操作";
    redoBtn.addEventListener("click", editorRedo);
    foot.appendChild(redoBtn);
    const selWrap = el("label", "yx-editor-sync");
    const selCheck = el("input", "yx-editor-check");
    selCheck.type = "checkbox";
    selCheck.title = "勾选分类或标签进行移动、删除；点分类名称只切换筛选。切换库会清空批量选择。";
    selCheck.addEventListener("change", () => tagLibSelectMode(selCheck.checked));
    selWrap.appendChild(selCheck);
    const selLabel = el("span", "", "选择标签");
    selWrap.appendChild(selLabel);
    foot.appendChild(selWrap);
    const moveSelBtn = el("button", "yx-chip yx-editor-btn", "移动");
    moveSelBtn.type = "button";
    moveSelBtn.title = "移动勾选的标签库项目，不操作画布上的框";
    moveSelBtn.disabled = true;
    moveSelBtn.addEventListener("click", () => tagLibSelectionAction("move"));
    foot.appendChild(moveSelBtn);
    const delSelBtn = el("button", "yx-chip yx-editor-btn", "删除");
    delSelBtn.type = "button";
    delSelBtn.title = "移除勾选的标签库项目（分类包含下级内容），需再次确认";
    delSelBtn.disabled = true;
    delSelBtn.addEventListener("click", (event) => tagLibSelectionAction("delete", event.currentTarget));
    foot.appendChild(delSelBtn);
    const syncCheck = null;
    const revertBtn = el("button", "yx-chip yx-editor-btn", "还原");
    revertBtn.type = "button";
    revertBtn.title = "还原本次文字、描述和调色板预览，不影响 Tag 库";
    revertBtn.addEventListener("click", () => {
      if (state.cancelPalette && !state.cancelPalette.canSwitch()) return;
      editorPushUndo();
      state.paletteDrafts.clear();
      for (const item of editorState.snap || []) {
        item.box.desc = item.desc;
        item.box.text = item.text;
      }
      editorLoadActive();
      editorSchedulePreview();
      showToast("已还原文字、描述和调色板（还没应用）");
    });
    foot.appendChild(revertBtn);
    const cancelBtn = el("button", "yx-chip yx-editor-btn", "关闭不保存");
    cancelBtn.type = "button";
    cancelBtn.title = closeX.title;
    cancelBtn.addEventListener("click", () => closePromptEditor(false));
    foot.appendChild(cancelBtn);
    const applyBtn = el("button", "yx-chip yx-editor-btn yx-editor-btn-ok", "应用并关闭");
    applyBtn.type = "button";
    applyBtn.title = "把预览写进框（并记一步撤销），然后关闭";
    applyBtn.addEventListener("click", () => closePromptEditor(true));
    foot.appendChild(applyBtn);
    panel.appendChild(foot);
    // 右下角缩放把手：像节点一样自由改弹窗大小（双击回默认大小）
    const grip = el("div", "yx-editor-grip");
    grip.title = "拖动这里改弹窗大小（双击回到默认大小）";
    panel.appendChild(grip);
    let gripStart = null;
    let gripMove = null;
    let gripUp = null;
    const stopGrip = () => {
      if (gripMove) globalThis.removeEventListener("pointermove", gripMove, true);
      if (gripUp) {
        globalThis.removeEventListener("pointerup", gripUp, true);
        globalThis.removeEventListener("pointercancel", gripUp, true);
      }
      gripMove = null;
      gripUp = null;
    };
    grip.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const size = editorPanelSize();
      gripStart = { x: event.clientX, y: event.clientY, w: size.pw, h: size.ph };
      gripMove = (moveEvent) => {
        if (!gripStart) return;
        const vw = Number(globalThis.innerWidth) || 1280;
        const vh = Number(globalThis.innerHeight) || 800;
        const w = Math.max(760, Math.min(vw - 16, gripStart.w + (moveEvent.clientX - gripStart.x)));
        const h = Math.max(460, Math.min(vh - 16, gripStart.h + (moveEvent.clientY - gripStart.y)));
        editorState.size = { w: Math.round(w), h: Math.round(h) };
        applyEditorPos();
      };
      gripUp = () => {
        gripStart = null;
        stopGrip();
        saveEditorPrefs();
      };
      globalThis.addEventListener("pointermove", gripMove, true);
      globalThis.addEventListener("pointerup", gripUp, true);
      globalThis.addEventListener("pointercancel", gripUp, true);
      event.preventDefault();
      event.stopPropagation();
    });
    grip.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      editorState.size = null;
      applyEditorPos();
      saveEditorPrefs();
    });

    // 点遮罩不关：避免手一滑把没应用的改动弄没
    overlay.addEventListener("pointerdown", (event) => event.stopPropagation());

    document.body.appendChild(overlay);
    editorState.dom = {
      overlay, panel, countEl, objList, descField, textField, tagPanel, note, syncCheck,
      selCheck, selLabel, moveSelBtn, delSelBtn,
      itemPalette, overallPalette, paletteHint,
      lastKey: "desc", areas: { desc: descField.area, text: textField.area }, tagLib,
    };
    return editorState.dom;
  };

  const editorUpdateCount = () => {
    const dom = editorState.dom;
    if (!dom) return;
    const total = editorBoxes().length;
    const on = editorState.checked.size;
    const current = editorState.active ? ` · 正在编辑 ${itemLabel(editorState.active)}` : "";
    const label = `勾选 ${on} / 共 ${total} 个框${current}`;
    if (dom.countEl.textContent !== label) dom.countEl.textContent = label;
  };

  const editorLoadActive = () => {
    const dom = editorState.dom;
    if (!dom) return;
    editorUpdateCount();
    syncPaletteTools();
    const box = editorState.active;
    dom.activeType = box?.type;
    dom.activeNo = box?.__no;
    if (!box) {
      dom.descField.area.value = "";
      dom.textField.area.value = "";
      dom.descField.area.disabled = true;
      dom.textField.area.disabled = true;
      dom.textField.area.placeholder = "请先选择要编辑的框";
      dom.descField.hint.textContent = "";
      dom.textField.hint.textContent = "";
      return;
    }
    dom.descField.area.disabled = !!box.lock?.desc;
    dom.textField.area.disabled = !!box.lock?.text;
    dom.descField.area.value = String(box.desc || "");
    dom.textField.area.value = String(box.text || "");
    const where = `仅编辑 ${itemLabel(box)}`;
    dom.descField.hint.textContent = box.lock?.desc ? "描述已锁定" : where;
    dom.textField.area.title = HEAD_HINT.文字;
    dom.textField.area.placeholder = box.type === TYPE_TEXT ? "要画在框里的文字（可插入 tag）" : "保留输入，切换为文字框后生效";
    dom.textField.hint.textContent = box.lock?.text ? "文字已锁定" : box.type === TYPE_TEXT ? where : "非文字框不输出 text";
  };

  const editorWriteField = (key, value, discrete = false) => {
    const box = editorState.active;
    if (!editorState.open || editorState.restoring || !box || !S.boxes.includes(box)
      || !["desc", "text"].includes(key) || box.lock?.[key] || box[key] === value) return;
    const now = Date.now();
    if (discrete || editorState.lastBox !== box || editorState.lastField !== key
      || !editorState.lastUndoAt || now - editorState.lastUndoAt > 700) editorPushUndo();
    editorState.lastBox = box;
    editorState.lastField = key;
    editorState.lastUndoAt = discrete ? 0 : now;
    box[key] = value;
    editorSchedulePreview();
  };

  const editorSchedulePreview = () => {
    if (editorState.timer) return;
    editorState.timer = setTimeout(() => {
      editorState.timer = 0;
      try { refreshRows(); } catch (_error) { /* 忽略 */ }
      try { paint(); } catch (_error) { /* 忽略 */ }
    }, 120);
  };

  const editorPollSync = () => {
  if (!editorState.open || !editorState.dom) return;
  try {
    editorSyncFromNode();
    const box = editorState.active;
    const areas = editorState.dom.areas || {};
    const desc = String(box && box.desc || "");
    const text = String(box && box.text || "");
    const activeEl = document.activeElement;
    if (areas.desc && activeEl !== areas.desc && areas.desc.value !== desc) areas.desc.value = desc;
    if (areas.text && activeEl !== areas.text && areas.text.value !== text) areas.text.value = text;
  } catch (error) {
    /* 同步失败不影响编辑 */
  }
};

const editorSyncToNode = () => {
    if (!editorState.open || !editorState.dom) return;
    const boxes = editorBoxes().filter((box) => editorState.checked.has(box));
    editorState.syncing = true;
    try {
      S.selected.clear();
      for (const box of boxes) S.selected.add(box);
      if (boxes.length > 1 && !state.multi) {
        state.multi = true;
        try { multiBtn && multiBtn.classList.add("yx-on"); } catch (error) { /* 忽略 */ }
      }
    } finally {
      editorState.syncing = false;
    }
    try { syncRows(); } catch (error) { /* 忽略 */ }
    try { paint(); } catch (error) { /* 忽略 */ }
  };

  const editorSyncFromNode = () => {
    if (!editorState.open || !editorState.dom || editorState.syncing) return;
    const boxes = editorBoxes();
    const picked = boxes.filter((box) => S.selected.has(box));
    const listChanged = boxes.length !== editorState.list?.length || boxes.some((box, i) => editorState.list[i] !== box);
    if (listChanged) {
      // 编辑库为非模态，打开期间也可能新建、排序或删除框。
      for (const box of boxes) {
        if (state.editorOriginals.has(box)) continue;
        const item = { box, desc: box.desc, text: box.text };
        state.editorOriginals.set(box, item);
        editorState.snap.push(item);
      }
    }
    const same = picked.length === editorState.checked.size && picked.every((box) => editorState.checked.has(box));
    if (same && !listChanged) {
      const active = editorState.active;
      const dom = editorState.dom;
      if (active && (dom.activeType !== active.type || dom.activeNo !== active.__no ||
          dom.descField.area.disabled !== !!active.lock?.desc || dom.textField.area.disabled !== !!active.lock?.text)) {
        if (dom.activeNo !== active.__no) renderEditorObjects();
        editorLoadActive();
      }
      return;
    }
    editorState.checked = new Set(picked);
    if (!editorState.checked.has(editorState.active)) editorState.active = picked[0] || null;
    renderEditorObjects();
    editorUpdateCount();
    editorLoadActive();
  };

  const editorNodeEdited = (box, field, value) => {
    if (!editorState.open || !editorState.dom || !S.boxes.includes(box) || box.lock?.[field]) return;
    if (!editorState.checked.has(box)) {
      if (!state.multi) editorState.checked.clear();
      editorState.checked.add(box);
      editorState.active = box;
      editorUpdateCount();
      renderEditorObjects();
      editorSyncToNode();
      editorLoadActive();
    }
    if (editorState.active !== box) editorSetActive(box);
    editorWriteField(field, value);
    const dom = editorState.dom;
    if (field === "desc") dom.descField.area.value = String(value || "");
    else dom.textField.area.value = String(value || "");
  };

  const editorSetActive = (box) => {
    editorState.active = box || null;
    const dom = editorState.dom;
    if (dom) {
      for (const row of dom.objList.children) {
        row.classList.toggle("yx-editor-obj-on", row.__yxBox === box);
      }
    }
    editorLoadActive();
  };

  const renderEditorObjects = () => {
    const dom = editorState.dom;
    if (!dom) return;
    dom.objList.textContent = "";
    const boxes = editorBoxes();
    editorState.list = boxes;
    if (!boxes.length) {
      dom.objList.appendChild(el("div", "yx-editor-empty", "还没有框，可以先编辑下方的整体调色板。"));
      return;
    }
    for (const box of boxes) {
      const row = el("div", "yx-editor-obj");
      row.__yxBox = box;
      if (box === editorState.active) row.classList.add("yx-editor-obj-on");
      const check = el("input", "yx-editor-check");
      check.type = "checkbox";
      check.checked = editorState.checked.has(box);
      check.addEventListener("change", () => {
        if (check.checked) editorState.checked.add(box);
        else editorState.checked.delete(box);
        if (!editorState.checked.has(editorState.active)) editorSetActive(editorState.checked.values().next().value);
        editorUpdateCount();
        editorSyncToNode();
        editorLoadActive();
      });
      row.appendChild(check);
      row.appendChild(el("span", "yx-editor-objnum", itemLabel(box)));
      row.appendChild(el("span", "yx-editor-objsum", editorSummary(box)));
      row.addEventListener("click", (event) => {
        if (event.target === check) return;
        if (!editorState.checked.has(box)) {
          editorState.checked.add(box);
          check.checked = true;
        }
        editorUpdateCount();
        editorSyncToNode();
        editorSetActive(box);
      });
      dom.objList.appendChild(row);
    }
  };

  const editorPanelSize = () => {
    const vw = Number(globalThis.innerWidth) || 1280;
    const vh = Number(globalThis.innerHeight) || 800;
    const want = editorState.size && typeof editorState.size === "object" ? editorState.size : null;
    // 居中与应用宽高使用同一组值，不沿用上一次打开时的 max-width / max-height。
    const pw = Math.round(Math.min(vw - 16, Number(want?.w) > 0 ? Math.max(760, Number(want.w)) : Math.min(1340, vw * 0.96)));
    const ph = Math.round(Math.min(vh - 16, Number(want?.h) > 0 ? Math.max(460, Number(want.h)) : Math.min(840, vh * 0.92)));
    return { vw, vh, pw, ph };
  };

  // 把面板左上角夹进「标题栏一定完整可见」的范围：top 必须在屏内，left 至少留 120px 面板
  const editorClampPos = (x, y) => {
    const { vw, vh, pw } = editorPanelSize();
    const minX = -(pw - 120);
    const maxX = vw - 120;
    const minY = 0;
    const maxY = Math.max(0, vh - 56);
    return {
      x: Math.min(maxX, Math.max(minX, Number(x) || 0)),
      y: Math.min(maxY, Math.max(minY, Number(y) || 0)),
    };
  };

  const editorCenterPos = () => {
    const { vw, vh, pw, ph } = editorPanelSize();
    editorState.pos = editorClampPos(Math.round((vw - pw) / 2), Math.round(Math.max(0, (vh - ph) / 2)));
  };

  const applyEditorPos = () => {
    const panel = editorState.dom && editorState.dom.panel;
    if (!panel) return;
    const { vw, vh, pw, ph } = editorPanelSize();
    if (!editorState.pos) editorState.pos = { x: 0, y: 0 };
    // 如果之前存的是「相对屏幕中心」的老值，先按新规则夹一次，保证拖不丢
    editorState.pos = editorClampPos(editorState.pos.x, editorState.pos.y);
    panel.style.position = "fixed";
    panel.style.transform = "none";
    panel.style.margin = "0";
    panel.style.left = Math.round(editorState.pos.x) + "px";
    panel.style.top = Math.round(editorState.pos.y) + "px";
    panel.style.width = pw + "px";
    panel.style.height = ph + "px";
  };

  const keepEditorInView = () => {
    if (!editorState.open) return;
    const { vw, vh, pw, ph } = editorPanelSize();
    const pos = editorState.pos;
    editorState.pos = { x: clamp(pos.x, 0, vw - pw), y: clamp(pos.y, 0, vh - ph) };
    applyEditorPos();
  };

  const saveEditorPrefs = () => {
    const data = {
      tipOn: editorState.tipOn === true,
      pos: editorState.pos ? { x: Math.round(Number(editorState.pos.x) || 0), y: Math.round(Number(editorState.pos.y) || 0) } : null,
      size: editorState.size && editorState.size.w ? { w: Math.round(Number(editorState.size.w) || 0), h: Math.round(Number(editorState.size.h) || 0) } : null,
      bkDir: tagBackupState.dir || "",
    };
    state.editorPrefs = data;
    try { serverStorePut("editor", data); } catch (_error) { /* 忽略 */ }
  };

  let editorPrefsLoaded = false;
  const loadEditorPrefs = () => {
    if (editorPrefsLoaded) return;
    editorPrefsLoaded = true;
    Promise.resolve(serverStoreGet("editor")).then((data) => {
      if (!data || typeof data !== "object") return;
      if (typeof data.tipOn === "boolean") editorState.tipOn = data.tipOn;
      if (typeof data.bkDir === "string") tagBackupState.dir = data.bkDir;
      if (data.size && typeof data.size === "object" && data.size.w) {
        editorState.size = { w: Number(data.size.w) || 0, h: Number(data.size.h) || 0 };
        if (editorState.open) {
          editorCenterPos();
          applyEditorPos();
        }
      }
      void data;
    }).catch(() => { /* 忽略 */ });
  };

  const openPromptEditor = () => {
    if (editorState.open) {
      editorState.dom?.panel.classList.add("yx-editor-flash");
      return;
    }
    if (state.cancelPalette && !state.cancelPalette.canSwitch()) return;
    const boxes = editorBoxes();
    const dom = buildEditor();
    state.paletteDrafts = new Map();
    editorState.snap = boxes.map((box) => ({ box, desc: box.desc, text: box.text }));
    state.editorOriginals = new Map(editorState.snap.map(item => [item.box, item]));
    // 默认：节点上选中的框进编辑库；没选中就勾第一个（用户要求：不要一上来全勾）
    const picked = [];
    for (const box of S.selected) if (boxes.includes(box)) picked.push(box);
    editorState.checked = new Set(picked.length ? picked : boxes.slice(0, 1));
    editorState.active = picked[0] || boxes[0] || null;
    editorState.syncAll = false;
    editorState.syncing = false;
    editorState.undo.length = 0;
    editorState.redo.length = 0;
    editorState.lastUndoAt = 0;
    if (dom.syncCheck) dom.syncCheck.checked = false;
    editorState.open = true;
    state.editorOpen = true;
    state.modal = dom.overlay;
    // 每次打开都回到屏幕正中（用户要求：不要记住上次拖走的位置）
    dom.overlay.style.display = "flex";
    loadEditorPrefs();
    editorState.pos = null;
    editorCenterPos();
    applyEditorPos();
    window.addEventListener("resize", keepEditorInView);
    renderEditorObjects();
    editorUpdateCount();
    editorLoadActive();
    editorSyncToNode();
  };

  const closePromptEditor = (apply) => {
    if (!editorState.open) return;
    if (apply && state.cancelPalette && !state.cancelPalette.canSwitch()) return;
    window.removeEventListener("resize", keepEditorInView);
    tagLib.closeLibMenu?.();
    hideTagActsFloat();
    editorState.dom.delSelBtn.__yxDisarm?.();
    if (tagLib.selectMode) tagLibSelectMode(false);
    editorState.undo.length = 0;
    editorState.redo.length = 0;
    if (editorState.timer) {
      clearTimeout(editorState.timer);
      editorState.timer = 0;
    }
    state.cancelPalette?.();
    state.editorOriginals = null;
    editorState.lastBox = null;
    editorState.list = null;
    const changedBoxes = new Set();
    for (const item of editorState.snap || []) {
      if (!S.boxes.includes(item.box)) continue;
      if (String(item.box.desc || "") !== String(item.desc || "")
        || String(item.box.text || "") !== String(item.text || "")) {
        changedBoxes.add(item.box);
      }
    }
    let summaryChanged = false;
    const drafts = state.paletteDrafts;
    state.paletteDrafts = null;
    for (const [box, colors] of drafts) {
      if (box && !S.boxes.includes(box)) continue;
      const old = visiblePalette(box);
      if (old.length === colors.length && old.every((c, i) => c === colors[i])) continue;
      if (box) {
        changedBoxes.add(box);
        if (apply) box.palette = colors;
      } else {
        summaryChanged = true;
        if (apply) S.summaryPalette = colors;
      }
    }
    const changed = changedBoxes.size || summaryChanged;
    if (apply) {
      if (changed) {
        commit(); // 只记一步撤销（快照 key 变了才会入栈）
        showToast("已应用：" + [changedBoxes.size ? `${changedBoxes.size} 个框` : "", summaryChanged ? "整体调色板" : ""].filter(Boolean).join("、"));
      } else {
        showToast("没有改动，不需要应用");
      }
    } else {
      for (const item of editorState.snap || []) {
        item.box.desc = item.desc;
        item.box.text = item.text;
      }
    }
    editorState.open = false;
    state.editorOpen = false;
    state.modal = null;
    editorState.snap = null;
    editorState.checked = new Set();
    editorState.active = null;
    if (editorState.dom) editorState.dom.overlay.style.display = "none";
    syncRows();
    paint();
  };

  state.root = root;
  state.wheelHandler = onWheelCapture;
  state.serialize = serialize;
  state.commit = commit;
  state.paint = paint;
  state.layout = layout;
  state.beginEdit = beginEdit;
  state.commitEdit = commitEdit;
  state.syncBackgrounds = syncBackgrounds;
  state.attachBackgroundByURL = attachBackgroundByURL;
  state.compileLayoutText = compileLayoutText;
  state.parseLayoutText = parseLayoutText;
  state.openExport = openExport;
  state.openImport = openImport;
  state.syncLayoutSocket = syncLayoutSocket;
  state.openSavePreset = openSavePreset;
  state.openPresetManager = openPresetManager;
  state.openPromptEditor = openPromptEditor;
  state.closePromptEditor = closePromptEditor;
  state.loadPresetStore = loadPresetStore;
  state.applyPreset = applyPreset;
  state.fitNode = fitNode;
  state.fitNodeInitial = fitNodeInitial;
  state.neededNodeHeight = neededNodeHeight;
  state.domDesiredHeight = domDesiredHeight;
  state.closeModal = closeModal;
  state.scrollEl = bgScroll;
  state.rowsEl = rows;
  state.ensureBgInputs = ensureBgInputs;
  state.geo = geo;
  state.undo = undoStep;
  state.redo = redoStep;
  state.copyBoxes = copySelection;
  state.pasteBoxes = pasteClipboard;
  state.itemLabel = itemLabel;
  state.clipboardLabel = clipboardLabel;
  state.resetUndo = resetUndo;
  syncBarButtons();
  if (wData && (!wData.value || wData.value === "{}")) wData.value = serialize();
  resetUndo();
  loadPresetStore();
  loadEditorPrefs();
}

app.registerExtension({
  name: "MOSS.YXBOX",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData?.name !== NODE_ID) return;
    const originalCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const result = originalCreated?.apply(this, arguments);
      try {
        setup(this);
      } catch (error) {
        console.error("[MOSS YXBOX] 初始化失败", error);
      }
      return result;
    };
  },
});
