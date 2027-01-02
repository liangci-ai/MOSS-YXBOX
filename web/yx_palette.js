// Independent of LiteGraph: all edits, including the local library, are drafts until Apply.
function normalizeHex(value) {
  if (typeof value !== "string") return null;
  const match = /^#?([a-f\d]{3}|[a-f\d]{6})$/i.exec(value.trim());
  if (!match) return null;
  const hex = match[1].toUpperCase();
  return "#" + (hex.length === 3 ? hex.replace(/./g, "$&$&") : hex);
}

export function normalizePalette(values) {
  return Array.isArray(values) ? values.map(normalizeHex).filter(Boolean) : [];
}

function parsePalette(text) {
  // A copied property line is not a standalone JSON object; extract its array only.
  const raw = text.trim().replace(/^"(?:palette|color_palette|colors)"\s*:\s*(\[[\s\S]*\])\s*,?$/, "$1");
  if (!raw) throw new Error("请先粘贴色号或 JSON。");
  let items;
  if (/^[\[{]/.test(raw)) {
    let data;
    try { data = JSON.parse(raw); }
    catch { throw new Error("JSON 格式有误，请检查引号、逗号和括号。"); }
    items = Array.isArray(data) ? data : data?.palette ?? data?.colors ?? data?.color_palette;
    if (!Array.isArray(items)) throw new Error("请输入色号数组，或含 palette / colors 数组的 JSON 对象。");
  } else {
    items = raw.split(/[\s,，、;；|]+/).filter(Boolean);
  }
  if (!items.length) throw new Error("没有可导入的色号。清空配色请使用「清空」。");
  const result = items.map(normalizeHex);
  const bad = result.indexOf(null);
  if (bad !== -1) throw new Error(`第 ${bad + 1} 项不是有效色号，请使用 #RGB 或 #RRGGBB。`);
  return result;
}

const clamp = (v, max = 1) => Math.max(0, Math.min(max, v));
const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hexOf = rgb => "#" + rgb.map(c => Math.round(c).toString(16).padStart(2, "0")).join("").toUpperCase();

function toHSV(hex, fallbackHue = 0) {
  const [r, g, b] = rgbOf(hex).map(c => c / 255);
  const v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  if (!d) return { h: fallbackHue, s: 0, v };
  const sector = v === r ? (g - b) / d : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (sector * 60 + 360) % 360, s: d / v, v };
}

function fromHSV({ h, s, v }) {
  return hexOf([5, 3, 1].map(offset => {
    const k = (offset + h / 60) % 6;
    return 255 * v * (1 - s * clamp(Math.min(k, 4 - k)));
  }));
}

const STORAGE = "moss.yxbox.palette.v1";
let cancelActive;

// The style element lives and is removed with the overlay. No global element rules.
const styles = `
.yx-pal-overlay {
  --pal-line:#343947; --pal-dim:#a4adbf; --pal-ink:#edf1fa; --pal-accent:#88bcff;
  position:fixed; z-index:2147483646; container:yx-palette / size; pointer-events:auto;
  box-sizing:border-box; color:var(--pal-ink); color-scheme:dark;
  font:13px/1.45 system-ui,"Microsoft YaHei UI",sans-serif; text-align:left; user-select:none;
  overscroll-behavior:contain; isolation:isolate;
}
.yx-pal-overlay * { box-sizing:border-box; min-width:0; }
.yx-pal-overlay [hidden] { display:none!important; }
.yx-pal-overlay :is(button,input,select,textarea) {
  font:inherit; line-height:1.35; margin:0; padding:5px 9px; min-height:30px; border-radius:6px;
  border:1px solid var(--pal-line); background:#11141c; color:var(--pal-ink); box-shadow:none;
}
.yx-pal-overlay :is(input,textarea) { user-select:text; }
.yx-pal-overlay :is(input,select,textarea) { width:100%; }
.yx-pal-overlay :is(input,textarea)::placeholder { color:#828ca1; opacity:1; }
.yx-pal-overlay :is(button,select) { cursor:pointer; }
.yx-pal-overlay button { background:#262c39; white-space:nowrap; flex-shrink:0; }
.yx-pal-overlay button:hover:not(:disabled) { color:white; background:#354257; border-color:#5978a1; }
.yx-pal-overlay :is(button,select):disabled { opacity:.42; cursor:default; }
.yx-pal-overlay :focus-visible { outline:2px solid var(--pal-accent); outline-offset:1px; }
.yx-pal-overlay input[aria-invalid=true] { border-color:#ff8787; }
.yx-pal-overlay button.warn:hover:not(:disabled) { color:#ffadae; background:#402327; border-color:#80464b; }
.yx-pal-overlay button:is(.accent,[aria-pressed=true]) { background:#1c3555; border-color:#365e90; color:#bcd9ff; }
.yx-pal-overlay .yx-pal-apply { background:#76affb; border-color:#83baff; font-weight:700; color:#101d35; padding-inline:19px; }
.yx-pal-overlay .yx-pal-apply:hover:not(:disabled) { background:#a2ceff; color:#081829; }
.yx-pal-overlay .pal-box {
  position:relative; display:flex; flex-direction:column; width:100%; height:100%;
  background:#171a23; border:1px solid #414857; border-radius:14px; overflow:hidden; box-shadow:0 22px 80px #0009;
}
.yx-pal-overlay .pal-row { display:flex; align-items:center; gap:7px; }
.yx-pal-overlay .wrap { flex-wrap:wrap; }
.yx-pal-overlay .grow { flex:1; }
.yx-pal-overlay .push { margin-left:auto; }
.yx-pal-overlay .muted { color:var(--pal-dim); font-size:12px; }
.yx-pal-overlay .mono { font:13px/1.4 ui-monospace,Consolas,monospace; font-variant-numeric:tabular-nums; }
.yx-pal-overlay .pal-head { flex:none; padding:10px 15px; border-bottom:1px solid var(--pal-line); gap:10px; background:#1d2330; cursor:move; touch-action:none; }
.yx-pal-overlay .pal-grip { position:absolute; right:2px; bottom:2px; width:21px; height:21px; cursor:nwse-resize; touch-action:none; }
.yx-pal-overlay .pal-grip::after { content:""; position:absolute; inset:2px; background:repeating-linear-gradient(135deg,transparent 0 3px,#90a3bf 3px 5px); clip-path:polygon(0 100%,100% 0,100% 100%); }
.yx-pal-overlay .pal-head::before {
  content:""; width:20px; height:20px; flex:none; border-radius:50%; background:conic-gradient(#fa8096,#f7ce74,#71daa6,#6ac8f9,#a38cf4,#fa8096);
  box-shadow:inset 0 0 0 1px #ffffff2b;
}
.yx-pal-overlay .pal-title { font-size:16px; font-weight:650; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.yx-pal-overlay .yx-pal-close { font-size:22px; padding:0; width:30px; line-height:1; border-color:transparent; background:transparent; }
.yx-pal-overlay .pal-body { flex:1; min-height:0; display:grid; grid-template-columns:minmax(0,.95fr) minmax(0,1.05fr); overflow:auto; overscroll-behavior:contain; }
.yx-pal-overlay .pal-col { display:flex; flex-direction:column; gap:12px; padding:15px 17px; }
.yx-pal-overlay .pal-col + .pal-col { border-left:1px solid var(--pal-line); background:#1c202b; }
.yx-pal-overlay .pal-group { display:grid; gap:8px; }
.yx-pal-overlay .pal-group + .pal-group { border-top:1px solid var(--pal-line); padding-top:11px; }
.yx-pal-overlay .pal-heading { font-size:14px; font-weight:650; }
.yx-pal-overlay .pal-tabs { display:flex; gap:4px; padding:3px; background:#0f121a; border-radius:8px; }
.yx-pal-overlay .pal-tabs button { flex:1; border-color:transparent; background:transparent; color:var(--pal-dim); }
.yx-pal-overlay .pal-tabs [aria-pressed=true] { background:#303b50; color:var(--pal-ink); }
.yx-pal-overlay .yx-pal-sv {
  position:relative; height:clamp(116px,26cqh,420px); border-radius:8px; touch-action:none; cursor:crosshair;
  background-image:linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,transparent);
  box-shadow:inset 0 0 0 1px #ffffff1c;
}
.yx-pal-overlay .pal-pointer { position:absolute; width:14px; height:14px; border:2px solid white; border-radius:50%; transform:translate(-50%,-50%); box-shadow:0 0 0 1px #000a,0 1px 4px #0007; pointer-events:none; }
.yx-pal-overlay .yx-pal-hue {
  display:block; appearance:none; height:14px; min-height:0; padding:0; margin:6px 0 3px; border:none; border-radius:9px; cursor:pointer;
  background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00);
}
.yx-pal-overlay .yx-pal-hue::-webkit-slider-thumb { appearance:none; height:18px; width:10px; border:2px solid white; border-radius:5px; background:transparent; box-shadow:0 0 0 1px #000a; }
.yx-pal-overlay .yx-pal-hue::-moz-range-thumb { height:16px; width:8px; border:2px solid white; border-radius:5px; background:transparent; box-shadow:0 0 0 1px #000a; }
.yx-pal-overlay .pal-values { display:grid; grid-template-columns:40px minmax(85px,1.7fr) repeat(3,minmax(38px,1fr)); gap:7px; align-items:end; }
.yx-pal-overlay .pal-values label { color:var(--pal-dim); font:12px/1.55 ui-monospace,Consolas,monospace; }
.yx-pal-overlay .pal-values input { padding:4px 5px; font-size:14px; text-align:center; }
.yx-pal-overlay .pal-color { display:block; flex:none; border-radius:6px; box-shadow:inset 0 0 0 1px #ffffff30; }
.yx-pal-overlay button.pal-current { height:40px; margin-bottom:1px; border:1px solid #ffffff30; padding:0; }
.yx-pal-overlay button.pal-current:hover { outline:2px solid var(--pal-accent); }
.yx-pal-overlay .pal-dot { width:17px; height:17px; border-radius:4px; }
.yx-pal-overlay .pal-subrow { font-size:12px; color:var(--pal-dim); min-height:20px; }
.yx-pal-overlay .pal-minis { display:flex; flex-wrap:wrap; align-content:flex-start; gap:5px; max-height:86px; overflow:auto; padding:3px; margin:-3px; }
.yx-pal-overlay button.pal-mini { min-height:0; width:26px; height:26px; padding:0; border:1px solid #ffffff36; border-radius:6px; }
.yx-pal-overlay button.pal-mini:hover { outline:2px solid #c4deff; outline-offset:0; }
.yx-pal-overlay .pal-count { font-size:12px; color:var(--pal-accent); font-weight:500; }
.yx-pal-overlay .yx-pal-swatches {
  display:grid; grid-template-columns:repeat(auto-fill,minmax(75px,1fr)); align-content:start; gap:6px; height:122px;
  overflow:auto; padding:4px; margin:-3px; border-radius:7px;
}
.yx-pal-overlay button.yx-pal-swatch {
  display:grid; gap:3px; position:relative; padding:3px; min-height:53px; background:#131722;
  color:#d6deeb; border-radius:7px; font:12px ui-monospace,Consolas,monospace; cursor:grab;
}
.yx-pal-overlay .yx-pal-swatch[aria-pressed=true] { outline:2px solid var(--pal-accent); outline-offset:0; color:#fff; }
.yx-pal-overlay .yx-pal-swatch .pal-color { height:24px; border-radius:4px; text-align:left; overflow:hidden; }
.yx-pal-overlay .pal-index { display:inline-block; margin:3px 0 0 3px; border-radius:3px; padding:1px 4px; font:11px/1.4 system-ui; background:#0d1126af; color:#fff; }
.yx-pal-overlay .yx-pal-swatch.drop-before { box-shadow:-4px 0 #8ad7ff; }
.yx-pal-overlay .yx-pal-swatch.drop-after { box-shadow:4px 0 #8ad7ff; }
.yx-pal-overlay .pal-none { grid-column:1/-1; display:grid; place-items:center; min-height:110px; border:1px dashed #414a5e; border-radius:7px; padding:10px; text-align:center; }
.yx-pal-overlay .pal-toolbar { gap:5px; }
.yx-pal-overlay .pal-toolbar button { padding-inline:8px; }
.yx-pal-overlay .pal-toolbar .yx-pal-replace { color:#f7c58d; border-color:#84603b; }
.yx-pal-overlay .yx-pal-paste { display:block; resize:vertical; min-height:55px; max-height:29vh; }
.yx-pal-overlay .pal-strip { display:flex; height:10px; border-radius:4px; overflow:hidden; box-shadow:0 0 0 1px #ffffff19; }
.yx-pal-overlay .pal-strip span { flex:1; }
.yx-pal-overlay .pal-stage {
  display:grid; place-items:center; height:clamp(180px,43cqh,780px); grid-template:minmax(0,1fr)/minmax(0,1fr); border-radius:7px;
  overflow:hidden; background:repeating-conic-gradient(#272d3a 0 25%,#1f2530 0 50%) 50%/16px 16px;
}
.yx-pal-overlay .yx-pal-image { display:block; width:100%; height:100%; cursor:crosshair; touch-action:none; }
.yx-pal-overlay .yx-pal-image.panning { cursor:grabbing; }
.yx-pal-overlay .pal-zoom { gap:5px; }
.yx-pal-overlay .pal-zoom button { min-height:26px; padding:2px 8px; font-size:12px; }
.yx-pal-overlay .pal-ratio { min-width:48px; text-align:center; color:var(--pal-accent); font-variant-numeric:tabular-nums; }
.yx-pal-overlay .pal-sample-info { font-variant-numeric:tabular-nums; }
.yx-pal-overlay .pal-box.large-sample .pal-body { grid-template-columns:minmax(0,1fr); }
.yx-pal-overlay .large-sample :is(.pal-col + .pal-col,.pal-values,.pal-col > .pal-group + .pal-group) { display:none; }
.yx-pal-overlay .large-sample .pal-stage { height:clamp(174px,calc(100cqh - 322px),1800px); }
.yx-pal-overlay .pal-image-note { padding:14px; max-width:275px; text-align:center; }
.yx-pal-overlay .pal-foot { flex:none; padding:11px 26px 11px 15px; gap:9px; border-top:1px solid var(--pal-line); background:#151821; }
.yx-pal-overlay .pal-status { flex:1 1 160px; color:var(--pal-dim); font-size:12px; overflow-wrap:anywhere; }
.yx-pal-overlay .pal-status.error { color:#ffaaaa; }
.yx-pal-overlay .pal-status.ok { color:#85dfbf; }
.yx-pal-overlay .pal-batch { cursor:pointer; font-size:12px; color:#f4cc83; overflow-wrap:anywhere; }
.yx-pal-overlay .yx-pal-batch { flex:none; width:15px; height:15px; min-height:0; padding:0; accent-color:#6fa9ff; }
@container yx-palette (max-width:730px){
  .yx-pal-overlay .pal-body { grid-template-columns:minmax(0,1fr); }
  .yx-pal-overlay .pal-col { padding:12px; }
  .yx-pal-overlay .pal-col + .pal-col { border-left:none; border-top:1px solid var(--pal-line); }
  .yx-pal-overlay .pal-foot { padding:9px 26px 9px 12px; }
  .yx-pal-overlay .pal-status { flex-basis:100%; }
}
@container yx-palette (max-width:385px){
  .yx-pal-overlay .pal-col { padding:9px; }
  .yx-pal-overlay .pal-values { grid-template-columns:27px minmax(79px,1.7fr) repeat(3,minmax(35px,1fr)); gap:4px; }
  .yx-pal-overlay .pal-values input { padding-inline:2px; }
  .yx-pal-overlay .pal-tabs button { padding-inline:5px; }
  .yx-pal-overlay button { padding-inline:6px; }
}
`;

const markup = `
<div class="pal-box" role="dialog" aria-modal="false" tabindex="-1">
  <div class="pal-head pal-row" title="拖动标题栏移动 · 双击回到屏幕中央">
    <div class="pal-title grow"></div>
    <button class="yx-pal-close" aria-label="关闭并取消" title="取消 (Esc)">×</button>
  </div>
  <div class="pal-body">
    <div class="pal-col">
      <div class="pal-group">
        <div class="pal-tabs">
          <button class="yx-pal-picker-tab" aria-pressed="true">调色器</button>
          <button class="yx-pal-image-tab" aria-pressed="false">吸管 · 图片取色</button>
        </div>
        <div class="pal-group pal-picker">
          <div class="pal-row pal-subrow"><span class="pal-edit grow"></span><span class="pal-hsv mono"></span></div>
          <div class="yx-pal-sv" tabindex="0" role="group" aria-label="饱和度与明度，方向键微调，Shift 加速" title="左右调饱和度，上下调明度"><span class="pal-pointer"></span></div>
          <input class="yx-pal-hue" type="range" min="0" max="360" step="1" aria-label="色相" title="色相">
        </div>
        <div class="pal-group pal-sampler" hidden>
          <select class="yx-pal-source" aria-label="取色图片"></select>
          <div class="pal-row pal-zoom wrap" hidden>
            <button class="yx-pal-out" aria-label="缩小图片">−</button>
            <span class="pal-ratio" title="相对于适应窗口的倍率">100%</span>
            <button class="yx-pal-in" aria-label="放大图片">＋</button>
            <button class="yx-pal-fit" title="恢复完整图片">适应</button>
            <button class="yx-pal-large push" aria-pressed="false">大图</button>
          </div>
          <div class="pal-stage" title="滚轮缩放 · 按住左键拖动平移 · 单击取色">
            <canvas class="yx-pal-image" hidden aria-label="点击图片添加原始像素色号"></canvas>
            <span class="muted pal-image-note"></span>
          </div>
          <div class="pal-row pal-subrow"><span class="pal-dot pal-color" hidden></span><span class="pal-sample-info"></span></div>
          <span class="muted">滚轮缩放 · 拖动平移 · 单击追加颜色</span>
        </div>
        <div class="pal-values">
          <button class="pal-color pal-current yx-pal-copy-one" title="复制当前单个色号" aria-label="复制当前单个色号"></button>
          <label>HEX<input class="yx-pal-hex" autocomplete="off" spellcheck="false" aria-label="HEX 色号"></label>
          <label>R<input class="yx-pal-r" inputmode="numeric" autocomplete="off" aria-label="红色 0 至 255"></label>
          <label>G<input class="yx-pal-g" inputmode="numeric" autocomplete="off" aria-label="绿色 0 至 255"></label>
          <label>B<input class="yx-pal-b" inputmode="numeric" autocomplete="off" aria-label="蓝色 0 至 255"></label>
        </div>
      </div>
      <div class="pal-group">
        <div class="pal-row"><span class="pal-heading">常用色</span><span class="muted">点击追加</span><button class="yx-pal-favorite push"></button></div>
        <div class="pal-minis yx-pal-favorites"></div>
        <div class="pal-heading">最近使用</div>
        <div class="pal-minis yx-pal-recent"></div>
      </div>
    </div>
    <div class="pal-col">
      <div class="pal-group">
        <div class="pal-row wrap"><span class="pal-heading">当前配色</span><span class="pal-count"></span><span class="muted push">点击编辑 · 拖动排序</span></div>
        <div class="yx-pal-swatches"></div>
        <div class="pal-row wrap pal-toolbar">
          <button class="yx-pal-add accent" title="将当前色追加到末尾，再调整新色块">＋ 加色</button>
          <button class="yx-pal-prev" title="前移选中色块" aria-label="前移">←</button>
          <button class="yx-pal-next" title="后移选中色块" aria-label="后移">→</button>
          <button class="yx-pal-remove warn">删除选中</button>
          <button class="yx-pal-clear warn push">清空</button>
        </div>
        <span class="muted">数量不限，建议优先保留主色，避免提示词过长。</span>
      </div>
      <div class="pal-group">
        <div class="pal-row wrap"><span class="pal-heading">配色方案库</span><span class="muted push">保存在此浏览器</span></div>
        <div class="pal-row"><select class="yx-pal-schemes grow" aria-label="已保存的配色方案"></select><button class="yx-pal-load accent">载入</button><button class="yx-pal-delete warn">删除</button></div>
        <div class="pal-strip" hidden></div>
        <div class="pal-row"><input class="yx-pal-name grow" placeholder="方案名称" aria-label="方案名称" autocomplete="off"><button class="yx-pal-rename" title="将选中方案改成输入的名称">重命名</button><button class="yx-pal-save accent" title="按输入的名称保存整套当前配色">保存方案</button></div>
      </div>
      <div class="pal-group">
        <div class="pal-row wrap"><span class="pal-heading">批量色号</span><span class="muted push">空格、逗号、换行或 JSON</span></div>
        <textarea class="yx-pal-paste mono" rows="2" aria-label="粘贴色号或 JSON" spellcheck="false" placeholder="#EF8354  #4F5D75  #FFF"></textarea>
        <div class="pal-row wrap pal-toolbar"><button class="yx-pal-append accent">追加</button><button class="yx-pal-replace">替换全部</button><button class="yx-pal-copy push" title="复制当前整套配色">复制色号</button><button class="yx-pal-copy-json" title="复制当前配色为 JSON 数组">复制 JSON</button></div>
      </div>
    </div>
  </div>
  <div class="pal-foot pal-row wrap">
    <span class="pal-status" role="status" aria-live="polite"></span>
    <label class="pal-batch pal-row" hidden><input class="yx-pal-batch" type="checkbox"><span></span></label>
    <div class="pal-row push"><button class="yx-pal-cancel">取消</button><button class="yx-pal-apply">确认</button></div>
  </div>
  <div class="pal-grip" title="拖动调整窗口大小 · 双击恢复默认尺寸"></div>
</div>`;

// Only this rectangle participates in hit testing. Never put a modal backdrop over LiteGraph.
function setupWindow(root, signal) {
  const key = STORAGE + ".size";
  const initial = { w: 870, h: 694 };
  let size = initial, left, top, drag;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Number.isFinite(saved?.w) && Number.isFinite(saved?.h)) size = saved;
  } catch { /* private browsing: size is optional */ }
  function place(center = false) {
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const w = Math.min(vw - 12, Math.max(360, size.w));
    const h = Math.min(vh - 12, Math.max(380, size.h));
    left = center ? Math.round((vw - w) / 2) : Math.max(6, Math.min(left, vw - w - 6));
    top = center ? Math.round((vh - h) / 2) : Math.max(6, Math.min(top, vh - h - 6));
    Object.assign(root.style, { left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px' });
  }
  function remember() {
    try { localStorage.setItem(key, JSON.stringify(size)); } catch { /* size is optional */ }
  }
  const head = root.querySelector('.pal-head'), grip = root.querySelector('.pal-grip');
  function start(event) {
    if (event.button !== 0 || !event.isPrimary || event.target.closest('button') || drag) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    root.querySelector('.pal-box').focus({ preventScroll: true });
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top,
      w: root.offsetWidth, h: root.offsetHeight, resize: handle === grip };
  }
  function move(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (drag.resize) {
      size = { w: Math.min(document.documentElement.clientWidth - left - 6, Math.max(360, drag.w + dx)),
        h: Math.min(document.documentElement.clientHeight - top - 6, Math.max(380, drag.h + dy)) };
    } else {
      left = drag.left + dx;
      top = drag.top + dy;
    }
    place();
    event.stopPropagation();
  }
  function end(event) {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.resize) remember();
    drag = null;
  }
  for (const handle of [head, grip]) {
    handle.onpointerdown = start;
    handle.onlostpointercapture = end;
    handle.ondblclick = event => {
      if (event.target.closest('button')) return;
      if (handle === grip) { size = initial; remember(); }
      place(true);
    };
  }
  window.addEventListener('pointermove', move, { capture: true, signal });
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, end, { capture: true, signal });
  window.addEventListener('resize', () => place(), { signal });
  place(true);
}

// Render only the viewport. The same transform maps clicks back to the full-resolution source.
function setupSampler(root, images, add, status, signal) {
  const find = selector => root.querySelector(selector);
  const box = find('.pal-box'), stage = find('.pal-stage'), toolbar = find('.pal-zoom');
  const ratio = find('.pal-ratio'), large = find('.yx-pal-large');
  const minus = find('.yx-pal-out'), plus = find('.yx-pal-in'), fit = find('.yx-pal-fit');
  const select = root.querySelector(".yx-pal-source");
  const canvas = root.querySelector(".yx-pal-image");
  const note = root.querySelector(".pal-image-note");
  const info = root.querySelector(".pal-sample-info");
  const dot = root.querySelector(".pal-dot");
  const pixel = document.createElement("canvas");
  pixel.width = pixel.height = 1;
  const ctx = pixel.getContext("2d", { willReadFrequently: true });
  const view = canvas.getContext('2d');
  let sources = [], source, blocked, drag, frame = 0;
  let zoom = 1, cx = .5, cy = .5;
  const MAX_ZOOM = 128;
  function refresh() {
    const list = typeof images === 'function' ? images() : images;
    sources = Array.isArray(list) ? list : [];
    const old = sources.findIndex(item => item.image === source);
    const ready = sources.findIndex(item => item.image?.complete && item.image.naturalWidth > 0);
    select.replaceChildren();
    sources.forEach((item, i) => select.add(new Option(item.label || `图片 ${i + 1}`, String(i))));
    select.hidden = !sources.length;
    if (sources.length) select.selectedIndex = old >= 0 ? old : Math.max(ready, 0);
    if (old === -1 || canvas.hidden) show();
    else schedule();
  }
  function geometry() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || !source?.naturalWidth) return null;
    const scale = Math.min(rect.width / source.naturalWidth, rect.height / source.naturalHeight) * zoom;
    const w = source.naturalWidth * scale, h = source.naturalHeight * scale;
    // Keep the original fit margins available on both axes. Forcing a letterboxed
    // axis to stay centered would move an off-center pixel away from the cursor.
    const margin = .5 / zoom;
    cx = Math.min(1 - margin, Math.max(margin, cx));
    cy = Math.min(1 - margin, Math.max(margin, cy));
    return { rect, scale, w, h, x: rect.width / 2 - cx * w, y: rect.height / 2 - cy * h };
  }
  function draw() {
    frame = 0;
    const g = geometry();
    if (!g) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(g.rect.width * dpr)), h = Math.max(1, Math.round(g.rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    view.setTransform(w / g.rect.width, 0, 0, h / g.rect.height, 0, 0);
    view.clearRect(0, 0, g.rect.width, g.rect.height);
    view.imageSmoothingEnabled = g.scale < 1;
    view.drawImage(source, g.x, g.y, g.w, g.h);
    ratio.textContent = Math.round(zoom * 100) + '%';
    minus.disabled = fit.disabled = zoom <= 1;
    plus.disabled = zoom >= MAX_ZOOM;
  }
  function schedule() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(draw);
  }
  function resizeImage(next, event) {
    const g = geometry();
    if (!g || drag) return;
    const target = Math.min(MAX_ZOOM, Math.max(1, next));
    if (event) {
      const dx = event.clientX - g.rect.left - g.rect.width / 2;
      const dy = event.clientY - g.rect.top - g.rect.height / 2;
      cx += dx / g.w * (1 - zoom / target);
      cy += dy / g.h * (1 - zoom / target);
    }
    zoom = target;
    if (zoom === 1) cx = cy = .5;
    schedule();
    if (event) inspectPoint(event);
    else resetInfo();
  }
  function wheel(event) {
    event.preventDefault();
    if (canvas.hidden || !event.deltaY) return;
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1);
    const g = geometry();
    if (!g) return;
    const x = event.clientX - g.rect.left - g.x, y = event.clientY - g.rect.top - g.y;
    const overImage = x >= 0 && x < g.w && y >= 0 && y < g.h;
    resizeImage(zoom * Math.exp(-Math.max(-300, Math.min(300, delta)) * .0025), overImage ? event : null);
  }
  function expand(on) {
    box.classList.toggle('large-sample', on);
    large.textContent = on ? '返回配色' : '大图';
    large.setAttribute('aria-pressed', String(on));
    find('.pal-body').scrollTop = 0;
    resetInfo();
    schedule();
  }
  plus.onclick = () => resizeImage(zoom * 1.5);
  minus.onclick = () => resizeImage(zoom / 1.5);
  fit.onclick = () => resizeImage(1);
  large.onclick = () => expand(!box.classList.contains('large-sample'));
  const observer = new ResizeObserver(schedule);
  observer.observe(stage);
  signal.addEventListener('abort', () => { observer.disconnect(); cancelAnimationFrame(frame); }, { once:true });
  function resetInfo() {
    dot.hidden = true;
    if (source && !blocked && !canvas.hidden) info.textContent = `${source.naturalWidth} × ${source.naturalHeight}　点击图片追加颜色`;
  }
  function show() {
    source?.removeEventListener('load', show);
    source?.removeEventListener('error', show);
    source = sources[select.selectedIndex]?.image;
    zoom = 1;
    cx = cy = .5;
    drag = null;
    canvas.classList.remove('panning');
    blocked = false;
    toolbar.hidden = canvas.hidden = dot.hidden = true;
    note.hidden = false;
    info.textContent = "";
    if (!source?.naturalWidth || !source.naturalHeight || !source.complete) {
      if (!source?.complete) {
        source?.addEventListener('load', show, { signal });
        source?.addEventListener('error', show, { signal });
      }
      expand(false);
      note.textContent = source && !source.complete ? "图片加载中…" : "暂无可用图片。请先在节点中载入原图或背景图。";
      return;
    }
    try {
      toolbar.hidden = canvas.hidden = false;
      note.hidden = true;
      resetInfo();
      schedule();
      pixel.width = 1; // A different source must not inherit a tainted canvas.
      ctx.imageSmoothingEnabled = false;
      sample(0, 0);
    } catch {
      if (canvas.hidden) note.textContent = "无法显示此图，请检查图片是否已加载。";
      else block();
    }
  }
  function block() {
    blocked = true;
    dot.hidden = true;
    info.textContent = "无法读取像素，可能受跨域限制。请换用本地图片。";
  }
  function sample(x, y) {
    ctx.clearRect(0, 0, 1, 1);
    ctx.drawImage(source, x, y, 1, 1, 0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data;
  }
  function inspectPoint(event, pick = false) {
    if (!source || canvas.hidden || blocked) return;
    const g = geometry();
    if (!g) return;
    const px = event.clientX - g.rect.left, py = event.clientY - g.rect.top;
    const x = Math.floor((px - g.x) / g.scale), y = Math.floor((py - g.y) / g.scale);
    if (px < 0 || py < 0 || px >= g.rect.width || py >= g.rect.height ||
        x < 0 || y < 0 || x >= source.naturalWidth || y >= source.naturalHeight) return resetInfo();
    let rgba;
    try { rgba = sample(x, y); }
    catch { block(); return; }
    dot.hidden = !rgba[3];
    const hex = hexOf([rgba[0], rgba[1], rgba[2]]);
    dot.style.background = hex;
    info.textContent = `${x}, ${y}　${rgba[3] ? hex + "　点击追加" : "透明像素，无法取色"}`;
    if (!pick) return;
    if (!rgba[3]) return status("此处完全透明，请选择其他像素。", "error");
    add(hex);
    status(`已追加 ${hex}${rgba[3] < 255 ? "（不含透明度）" : ""}`, "ok");
  }
  canvas.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary || drag) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drag = { id:event.pointerId, x:event.clientX, y:event.clientY, cx, cy, moved:false };
  };
  canvas.onpointermove = event => {
    if (!drag) return inspectPoint(event);
    if (drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    const g = geometry();
    if (!g || zoom <= 1) return;
    canvas.classList.add('panning');
    cx = drag.cx - dx / g.w;
    cy = drag.cy - dy / g.h;
    schedule();
    inspectPoint(event);
  };
  canvas.onlostpointercapture = canvas.onpointercancel = canvas.onpointerup = event => {
    if (drag?.id !== event.pointerId) return;
    const pick = event.type === 'pointerup' && !drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4;
    drag = null;
    canvas.classList.remove('panning');
    if (pick) inspectPoint(event, true);
  };
  canvas.onpointerleave = resetInfo;
  select.onchange = show;
  return { wheel, refresh, expand };
}

export function openPaletteEditor({ title, colors, images, onPreview, onApply, onCancel, batchLabel, validate } = {}) {
  if (cancelActive && !cancelActive.canSwitch()) return null;
  const previous = document.activeElement;
  const life = new AbortController();
  const root = document.createElement("div");
  root.className = "yx-pal-overlay";
  root.innerHTML = markup;
  const style = document.createElement("style");
  style.textContent = styles;
  root.prepend(style);
  const find = selector => root.querySelector(selector);
  const el = name => find(".yx-pal-" + name);
  const box = find(".pal-box");
  const caption = title || "调色板";
  find(".pal-title").textContent = caption;
  box.setAttribute("aria-label", caption);
  if (batchLabel) {
    find(".pal-batch").hidden = false;
    find(".pal-batch span").textContent = batchLabel;
  }
  function status(message = "确认后保存配色、方案库和常用色。", type = "") {
    const node = find(".pal-status");
    node.className = `pal-status ${type}`;
    node.textContent = message;
  }

  let draft = normalizePalette(colors);
  let dirty = false;
  const markDirty = () => { dirty = true; };
  root.addEventListener('input', event => {
    if (!event.target.matches('.yx-pal-source,.yx-pal-schemes')) markDirty();
  });
  let selected = draft.length ? 0 : -1;
  let current = draft[0] || "#609BFA";
  let hsv = toHSV(current);
  const swatches = el("swatches"), hexInput = el("hex"), rgbInputs = [el("r"), el("g"), el("b")];
  const valueInputs = [hexInput, ...rgbInputs];
  const schemes = [], favorites = [], recent = [];
  let storageSnapshot, storageUnavailable = false;
  try {
    storageSnapshot = localStorage.getItem(STORAGE);
    const data = JSON.parse(storageSnapshot ?? "{}");
    if (Array.isArray(data.schemes)) {
      for (const item of data.schemes) {
        const list = normalizePalette(item?.colors);
        if (typeof item?.name === "string" && item.name.trim() && list.length) schemes.push({ name: item.name, colors: list });
      }
    }
    for (const color of new Set(normalizePalette(data.favorites))) favorites.push(color);
    for (const color of new Set(normalizePalette(data.recent))) recent.push(color);
    status();
  } catch {
    storageUnavailable = true;
    status("无法读取本地方案库，仍可编辑配色。", "error");
  }

  function finish(apply) {
    if (life.signal.aborted) return;
    const restoreFocus = root.contains(document.activeElement);
    life.abort();
    cancelActive = undefined;
    root.remove();
    if (restoreFocus && previous?.isConnected) previous.focus?.({ preventScroll: true });
    if (apply) onApply?.(draft.slice(), !!batchLabel && el("batch").checked);
    else onCancel?.();
  }
  const cancel = () => finish(false);
  cancel.notify = (message = '请先确认或取消当前调色板的修改。') => {
    status(message, 'error');
    box.focus({ preventScroll: true });
  };
  cancel.canSwitch = () => {
    if (dirty) { cancel.notify(); return false; }
    cancel();
    return true;
  };
  cancelActive = cancel;
  el("cancel").onclick = el("close").onclick = cancel;
  let skipStorage = false;
  el("apply").onclick = () => {
    const problem = validate?.(!!batchLabel && el('batch').checked);
    if (problem) return status(problem, 'error');
    const invalid = find('input[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return status("请先修正色号或 RGB 数值。", "error");
    }
    if (!skipStorage) {
      try {
        if (storageUnavailable || localStorage.getItem(STORAGE) !== storageSnapshot) throw new Error();
        const history = Array.from(new Set([...draft, ...recent])).slice(0, 24);
        localStorage.setItem(STORAGE, JSON.stringify({ schemes, favorites, recent: history }));
      } catch {
        status("本地存储不可用、已满或方案库已在别处更新。再次确认将只应用配色。", "error");
        skipStorage = true;
        el("apply").textContent = "仅应用配色";
        return;
      }
    }
    finish(true);
  };

  // Paint only the edited tile while sliding, rather than rebuilding a long palette on every move.
  function paintTile(button, i) {
    const hex = draft[i];
    button.firstElementChild.style.background = hex;
    button.lastElementChild.textContent = hex;
    button.title = `第 ${i + 1} 色 · ${hex} · 点击编辑，拖动排序，右键移除`;
    button.setAttribute("aria-pressed", String(i === selected));
  }
  function paintFavorite() {
    const saved = favorites.includes(current);
    el("favorite").textContent = saved ? "★ 移出常用" : "☆ 加入常用";
    el("favorite").setAttribute("aria-pressed", String(saved));
  }
  function paintPicker(editing = null) {
    const { h, s, v } = hsv;
    el("sv").style.backgroundColor = `hsl(${h},100%,50%)`;
    const mark = find(".pal-pointer");
    mark.style.left = s * 100 + "%";
    mark.style.top = (1 - v) * 100 + "%";
    el("hue").value = Math.round(h);
    find(".pal-hsv").textContent = `H ${Math.round(h)}°  S ${Math.round(s * 100)}%  V ${Math.round(v * 100)}%`;
    find(".pal-edit").textContent = selected < 0 ? "选色即添加" : `编辑第 ${selected + 1} 色`;
    find(".pal-current").style.background = current;
    const values = [current, ...rgbOf(current)];
    valueInputs.forEach((input, i) => {
      if (input !== editing) input.value = values[i];
      input.removeAttribute("aria-invalid");
    });
    paintFavorite();
  }
  function paintList(reveal = true) {
    const frag = document.createDocumentFragment();
    if (!draft.length) {
      const hint = document.createElement("div");
      hint.className = "pal-none muted";
      hint.textContent = "还没有色块，调色、图片取色或粘贴色号开始。";
      frag.append(hint);
    }
    draft.forEach((_, i) => {
      const button = document.createElement("button");
      button.className = "yx-pal-swatch";
      button.draggable = true;
      button.dataset.index = i;
      button.innerHTML = '<span class="pal-color"><span class="pal-index"></span></span><span></span>';
      button.querySelector(".pal-index").textContent = i + 1;
      paintTile(button, i);
      frag.append(button);
    });
    swatches.replaceChildren(frag);
    find(".pal-count").textContent = `${draft.length} 色`;
    for (const name of ["remove", "clear", "copy", "save"]) el(name).disabled = !draft.length;
    moveButtons();
    if (reveal && selected >= 0) {
      const rect = swatches.children[selected].getBoundingClientRect(), area = swatches.getBoundingClientRect();
      if (rect.top < area.top) swatches.scrollTop += rect.top - area.top - 4;
      else if (rect.bottom > area.bottom) swatches.scrollTop += rect.bottom - area.bottom + 4;
    }
  }
  function moveButtons() {
    el("prev").disabled = selected <= 0;
    el("next").disabled = selected < 0 || selected === draft.length - 1;
  }
  function choose(i) {
    selected = i;
    if (i >= 0) {
      current = draft[i];
      hsv = toHSV(current, hsv.h);
    }
    paintPicker();
    status();
  }
  function change(list, i) {
    markDirty();
    draft = list;
    choose(i);
    paintList();
    onPreview?.(draft.slice());
  }
  function add(hex) { change([...draft, hex], draft.length); }
  function editColor(hex, field = null) {
    current = hex;
    if (field) hsv = toHSV(hex, hsv.h);
    const created = selected < 0;
    if (created) selected = 0;
    const changed = draft[selected] !== hex;
    draft[selected] = hex;
    if (created) paintList();
    else paintTile(swatches.children[selected], selected);
    paintPicker(field);
    if (find(".pal-status").classList.contains("error")) status();
    if (changed) { markDirty(); onPreview?.(draft.slice()); }
  }
  for (const input of valueInputs) {
    input.oninput = () => {
      const hex = input === hexInput ? normalizeHex(input.value)
        : rgbInputs.every(node => /^\d{1,3}$/.test(node.value) && Number(node.value) <= 255)
          ? hexOf(rgbInputs.map(node => Number(node.value))) : null;
      if (hex) return editColor(hex, input);
      input.setAttribute("aria-invalid", "true");
      status(input === hexInput ? "请输入 3 或 6 位十六进制色号，如 #F80、#FF8800。" : "RGB 各通道需为 0 至 255 的整数。", "error");
    };
    input.onblur = () => { if (!input.hasAttribute("aria-invalid")) input.value = input === hexInput ? current : Number(input.value); };
  }
  const sv = el("sv");
  function adjustSV(event) {
    const rect = sv.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    hsv.s = clamp((event.clientX - rect.left) / rect.width);
    hsv.v = 1 - clamp((event.clientY - rect.top) / rect.height);
    editColor(fromHSV(hsv));
  }
  sv.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    sv.setPointerCapture(event.pointerId);
    adjustSV(event);
  };
  sv.onpointermove = event => { if (sv.hasPointerCapture(event.pointerId)) adjustSV(event); };
  el("hue").oninput = () => {
    hsv.h = Number(el("hue").value);
    editColor(fromHSV(hsv));
  };
  let sampler;
  function tab(sampling) {
    el("picker-tab").setAttribute("aria-pressed", String(!sampling));
    el("image-tab").setAttribute("aria-pressed", String(sampling));
    find(".pal-picker").hidden = sampling;
    find(".pal-sampler").hidden = !sampling;
    if (sampling) {
      sampler ??= setupSampler(root, images, add, status, life.signal);
      sampler.refresh();
    } else if (sampler) sampler.expand(false);
  }
  el("picker-tab").onclick = () => tab(false);
  el("image-tab").onclick = () => tab(true);

  el("add").onclick = () => add(current);
  el("remove").onclick = () => change(draft.filter((_, i) => i !== selected), Math.min(selected, draft.length - 2));
  el("clear").onclick = () => change([], -1);
  swatches.oncontextmenu = event => {
    const tile = event.target.closest(".yx-pal-swatch");
    if (!tile) return;
    event.preventDefault();
    const index = Number(tile.dataset.index);
    const next = selected > index ? selected - 1 : Math.min(selected, draft.length - 2);
    change(draft.filter((_, i) => i !== index), next);
  };
  swatches.onclick = event => {
    const tile = event.target.closest(".yx-pal-swatch");
    if (!tile) return;
    swatches.children[selected].setAttribute("aria-pressed", "false");
    choose(Number(tile.dataset.index));
    tile.setAttribute("aria-pressed", "true");
    moveButtons();
    tab(false);
  };
  function move(from, to) {
    if (from === to || from < 0 || to < 0 || from >= draft.length || to >= draft.length) return;
    const list = draft.slice();
    list.splice(to, 0, list.splice(from, 1)[0]);
    change(list, to);
  }
  el("prev").onclick = () => move(selected, selected - 1);
  el("next").onclick = () => move(selected, selected + 1);
  let dragging = -1, dropTarget;
  function unmark() {
    dropTarget?.classList.remove("drop-before", "drop-after");
    dropTarget = null;
  }
  swatches.ondragstart = event => {
    const tile = event.target.closest(".yx-pal-swatch");
    if (!tile) return;
    dragging = Number(tile.dataset.index);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draft[dragging]);
  };
  swatches.ondragover = event => {
    if (dragging < 0) return;
    event.preventDefault();
    unmark();
    dropTarget = event.target.closest(".yx-pal-swatch");
    if (dropTarget) dropTarget.classList.add(dragging < Number(dropTarget.dataset.index) ? "drop-after" : "drop-before");
  };
  swatches.ondragleave = unmark;
  swatches.ondragend = () => { dragging = -1; unmark(); };
  // Dragging a swatch off the panel must not paste a HEX value into a graph widget.
  for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, event => {
      if (dragging < 0 || swatches.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      event.dataTransfer.dropEffect = 'none';
      unmark();
    }, { capture:true, signal:life.signal });
  }
  swatches.ondrop = event => {
    event.preventDefault();
    const tile = event.target.closest(".yx-pal-swatch");
    if (tile && dragging >= 0) move(dragging, Number(tile.dataset.index));
    dragging = -1;
    unmark();
  };

  function paintMini(container, list, empty) {
    container.replaceChildren();
    if (!list.length) {
      const hint = document.createElement("span");
      hint.className = "muted";
      hint.textContent = empty;
      container.append(hint);
    }
    for (const color of list) {
      const button = document.createElement("button");
      button.className = "pal-mini";
      button.style.background = color;
      button.title = `追加 ${color}`;
      button.setAttribute("aria-label", button.title);
      button.onclick = () => add(color);
      container.append(button);
    }
  }
  function paintFavorites() { paintMini(el("favorites"), favorites, "把喜欢的单色加入常用，方便下次取用。"); }
  el("favorite").onclick = () => {
    markDirty();
    const at = favorites.indexOf(current);
    if (at < 0) favorites.unshift(current);
    else favorites.splice(at, 1);
    paintFavorite();
    paintFavorites();
    status(at < 0 ? "已加入常用，确认后保存。" : "已移出常用，确认后保存。", "ok");
  };

  const schemeSelect = el("schemes"), nameInput = el("name");
  const chosen = () => schemes[schemeSelect.selectedIndex];
  let overwrite = null;
  function resetSave() {
    overwrite = null;
    el("save").textContent = "保存方案";
  }
  function showScheme() {
    const item = chosen();
    nameInput.value = item?.name || "";
    const strip = find(".pal-strip");
    strip.replaceChildren();
    strip.hidden = !item;
    for (const color of item?.colors || []) {
      const segment = document.createElement("span");
      segment.style.background = color;
      segment.title = color;
      strip.append(segment);
    }
    resetSave();
  }
  function paintSchemes(index = 0) {
    schemeSelect.replaceChildren();
    if (!schemes.length) schemeSelect.add(new Option("暂无方案", ""));
    schemes.forEach(({ name, colors }, i) => schemeSelect.add(new Option(`${name} · ${colors.length} 色`, String(i))));
    schemeSelect.selectedIndex = Math.min(index, schemeSelect.options.length - 1);
    for (const name of ["schemes", "load", "delete", "rename"]) el(name).disabled = !schemes.length;
    showScheme();
  }
  nameInput.oninput = resetSave;
  schemeSelect.onchange = showScheme;
  function save(rename) {
    markDirty();
    const name = nameInput.value.trim();
    if (!name) {
      nameInput.focus();
      return status("请先输入方案名称。", "error");
    }
    const existing = schemes.find(item => item.name === name);
    if (rename) {
      if (existing && existing !== chosen()) return status("此名称已被其他方案占用。", "error");
      chosen().name = name;
      paintSchemes(schemeSelect.selectedIndex);
      return status("已重命名，确认后保存。", "ok");
    }
    if (existing && existing !== overwrite) {
      overwrite = existing;
      el("save").textContent = "确认覆盖";
      return status("已有同名方案。再次点击将覆盖，或输入新名称另存。", "error");
    }
    if (existing) existing.colors = draft.slice();
    else schemes.unshift({ name, colors: draft.slice() });
    paintSchemes(existing ? schemes.indexOf(existing) : 0);
    status("整套配色已加入方案库，确认后保存。", "ok");
  }
  el("save").onclick = () => save(false);
  el("rename").onclick = () => save(true);
  el("load").onclick = () => change(chosen().colors.slice(), 0);
  el("delete").onclick = () => {
    markDirty();
    const pos = schemeSelect.selectedIndex;
    schemes.splice(pos, 1);
    paintSchemes(pos);
    status("已删除方案，确认后生效。取消可恢复。", "ok");
  };
  function paste(append) {
    let list;
    try { list = parsePalette(el("paste").value); }
    catch (error) { return status(error.message, "error"); }
    if (append) change(draft.concat(list), draft.length);
    else change(list, 0);
    status(`已${append ? "追加" : "导入"} ${list.length} 个色号。`, "ok");
  }
  el("append").onclick = () => paste(true);
  el("replace").onclick = () => paste(false);
  async function copy(text, single = false) {
    try {
      await navigator.clipboard.writeText(text);
      status(single ? `已复制 ${text}` : "已复制当前整套配色。", "ok");
    } catch {
      if (life.signal.aborted) return;
      const field = single ? hexInput : el("paste");
      if (!single) field.value = text;
      field.focus();
      field.select();
      status("浏览器不允许自动复制，已选中色号，请按 Ctrl / ⌘ + C。", "error");
    }
  }
  el("copy-one").onclick = () => copy(current, true);
  el("copy").onclick = () => copy(draft.join(", "));
  el("copy-json").onclick = () => copy(JSON.stringify(draft));

  // Intercept before document-level graph shortcuts and wheel handlers, preserving native editing.
  function isolate(event) {
    if (!(event.target instanceof Node) || !root.contains(event.target)) return;
    event.stopImmediatePropagation();
    if (event.type === "wheel") {
      if (event.ctrlKey || !event.target.closest('.pal-body')) event.preventDefault();
      if (event.target.closest('.pal-stage')) sampler?.wheel(event);
      return;
    }
    if (event.type !== "keydown" || event.isComposing) return;
    const { key, target } = event;
    if (key === "Escape") {
      event.preventDefault();
      cancel();
    } else if (target === sv && /^Arrow(Left|Right|Up|Down)$/.test(key)) {
      event.preventDefault();
      const step = event.shiftKey ? .1 : .01;
      hsv.s = clamp(hsv.s + (key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0));
      hsv.v = clamp(hsv.v + (key === "ArrowDown" ? -step : key === "ArrowUp" ? step : 0));
      editColor(fromHSV(hsv));
    }
  }
  for (const type of ["wheel", "keydown", "keyup", "keypress", "copy", "cut", "paste"]) {
    window.addEventListener(type, isolate, { capture: true, passive: false, signal: life.signal });
  }
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "mousedown", "mousemove", "mouseup", "click", "auxclick", "dblclick", "contextmenu", "dragstart", "dragover", "drop", "dragend", "touchstart", "touchmove", "touchend"]) {
    root.addEventListener(type, event => event.stopPropagation());
  }
  root.addEventListener('pointerdown', event => {
    if (!event.target.closest('button,input,textarea,select,[tabindex="0"]')) box.focus({ preventScroll: true });
  }, true);
  root.addEventListener('contextmenu', event => {
    if (!event.target.closest('input,textarea')) event.preventDefault();
  });
  paintList(false);
  paintPicker();
  paintFavorites();
  paintMini(el("recent"), recent, "确认配色后，最近使用的颜色将显示在这里。");
  paintSchemes();
  document.body.append(root);
  setupWindow(root, life.signal);
  box.focus({ preventScroll: true });
  return cancel;
}
