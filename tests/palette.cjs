// Run with: node tests/palette.cjs. No live ComfyUI server or personal browser profile.
'use strict';
const assert = require('node:assert/strict');
const { run } = require('./browser.cjs');
const colors = Array.from({ length: 127 }, (_, i) => '#' + (0xC0C0C0 + i).toString(16).toUpperCase());
const data = {
  width: 1536, height: 1536, summary: { caption: 'Poster', palette: colors },
  items: [
    { label: 'text', caption: 'Title', text: 'NEW', bbox: [900, 200, 1300, 600] },
    { label: 'character', caption: 'Coat', bbox: [128, 192, 768, 1280], palette: colors },
  ],
};

run(async ({ evaluate: e, click, rightClick, key, drag, resize, wheel }) => {
  const j = JSON.stringify;
  await e(`
    window.p = state.layoutProbe;
    window.q = (selector, n=0) => document.querySelectorAll(selector)[n];
    window.fixture = ${j(data)};
    window.draft = () => JSON.parse(state.serialize());
    window.compiled = () => JSON.parse(state.compileLayoutText());
    window.swatches = () => [...document.querySelectorAll('.yx-pal-swatch')].map(t=>t.lastChild.textContent);
    window.position = (selector, n) => {
      const target = q(selector,n);
      if(!target) throw Error('Missing: '+selector);
      target.scrollIntoView({block:'nearest', inline:'nearest'});
      const r = target.getBoundingClientRect(), x = r.x+r.width/2, y = r.y+r.height/2;
      if(!r.width || !target.contains(document.elementFromPoint(x,y))) throw Error('Covered: '+selector+' by '+document.elementFromPoint(x,y)?.className);
      return [x,y];
    };
    window.input = (selector, value) => {
      const t=q(selector); t.focus(); t.value=value;
      t.dispatchEvent(new Event('input',{bubbles:true}));
    };
  `);
  const pos = (s,n=0) => e(`position(${j(s)},${n})`);
  const tap = async (s,n=0) => click(...await pos(s,n));
  const pal = (s,n) => tap('.yx-pal-'+s,n);
  const input = (s,value) => e(`input('.yx-pal-${s}',${j(value)})`);
  const layout = () => e('state.compileLayoutText()');
  const load = () => e('p.applyLayoutText(JSON.stringify(fixture))');
  const apply = () => pal('apply');
  const undo = () => tap('.yx-ic-undo');
  const redo = () => tap('.yx-ic-redo');
  const first = () => e('draft().boxes[0]');
  const settle = () => e('await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  const rect = s => e(`const r=q(${j(s)}).getBoundingClientRect();return [r.x,r.y,r.width,r.height]`);
  const slide = async (s,dx,dy) => {
    const [x,y] = await pos(s);
    await drag(x,y,x+dx,y+dy);
    await settle();
  };

  // Use the actual import dialog. Check color strips in the rendered canvas, not just the model.
  const mixed = { width:1536,height:1536,summary:{caption:'Three',palette:['#CEBBAD','#AE917F','#313132']},items:[
    {label:'text',caption:'Title',text:'NEW',palette:['#123','#ABC'],bbox:[64,192,480,1160]},
    {label:'object',caption:'Bag',palette:['#007711','#FFE333'],bbox:[544,192,960,1160]},
    {label:'character',caption:'Coat',color_palette:['#994422','#555555'],bbox:[1024,192,1440,1160]},
  ]};
  const expected = [['#112233','#AABBCC'],mixed.items[1].palette,mixed.items[2].color_palette];
  await e(`state.openImport();input('.yx-modal textarea',${j(j(mixed))})`);
  await tap('.yx-modal .yx-actions .yx-on');
  await settle();
  assert.deepEqual(await e('compiled().summary.palette'),mixed.summary.palette);
  assert.deepEqual(await e('compiled().items.map(b=>b.palette)'),expected);
  assert.deepEqual(await e(`const c=q('.yx-canvas'),g=state.geo(),ctx=c.getContext('2d');
    return draft().boxes.reverse().map(b=>[.25,.75].map(f=>{
      const x=Math.round((g.ox+(b.x+f*b.w)*g.scale)*c.width/g.cw);
      const y=Math.round((g.oy+b.y*g.scale+2)*c.height/g.ch);
      return '#'+[...ctx.getImageData(x,y,1,1).data.slice(0,3)].map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
    }))`),expected);
  for (const [index,list] of [...expected].reverse().entries()) {
    await pal('row',index); assert.deepEqual(await e('swatches()'),list); await pal('cancel');
  }
  await pal('summary'); assert.deepEqual(await e('swatches()'),mixed.summary.palette); await pal('cancel');
  assert.ok(await e('p.applyLayoutText(state.compileLayoutText())'));
  assert.deepEqual(await e('compiled().items.map(b=>b.palette)'),expected);
  assert.deepEqual(await e('compiled().summary.palette'),mixed.summary.palette);

  // Backup restore must reject unrelated JSON and preserve the old tag store;
  // a failed write must also leave memory untouched, while a valid write applies.
  const backupCases = await e(`(async () => {
    await new Promise(r => setTimeout(r, 30));
    const ref = state.layoutProbe.tagOverRef();
    ref.loaded = true;
    ref.mine = [{t:'before',cn:''}]; ref.fav = []; ref.libs = [];
    ref.rename = {}; ref.removed = {}; ref.moved = {}; ref.added = {};
    const before = JSON.stringify(ref.mine);
    const invalid = await state.layoutProbe.bkApply({unrelated:true});
    const afterInvalid = JSON.stringify(ref.mine);
    const original = app.api.fetchApi;
    app.api.fetchApi = async (url, init) => {
      if (String(url).endsWith('/store/tags_custom')) throw Error('simulated tag write failure');
      return original(url, init);
    };
    const payload = {mine:[{t:'after',cn:''}],fav:[],libs:[],rename:{},removed:{},moved:{},added:{}};
    const failed = await state.layoutProbe.bkApply(payload);
    const afterFailedWrite = JSON.stringify(ref.mine);
    app.api.fetchApi = original;
    const applied = await state.layoutProbe.bkApply(payload);
    return {invalid, before, afterInvalid, failed, afterFailedWrite, applied, final:JSON.stringify(ref.mine)};
  })()`);
  assert.equal(backupCases.invalid, false);
  assert.equal(backupCases.before, backupCases.afterInvalid);
  assert.equal(backupCases.failed, false);
  assert.equal(backupCases.before, backupCases.afterFailedWrite);
  assert.equal(backupCases.applied, true);
  assert.equal(backupCases.final, JSON.stringify([{t:'after',cn:''}]));
  console.log('PASS: invalid and failed Tag backup restore preserve data; valid restore commits');
  console.log('PASS: JSON dialog + compiled layout round trip, summary, 3 distinct box palettes and actual strip pixels');

  assert.equal(await e(`p.applyLayoutText(JSON.stringify({summary:{palette:['#123']},items:[]}))`),true);
  assert.deepEqual(await e('draft().summaryPalette'),['#112233']);
  assert.equal(await layout(), '');
  assert.match(await e(`q('.yx-pal-hint').textContent`),/纯文本/);
  assert.equal(await e(`p.applyLayoutText(JSON.stringify({summary:{caption:'Solo',palette:fixture.summary.palette}}))`),true);
  assert.equal(await layout(),'Solo');
  assert.deepEqual(await e('draft().summaryPalette'), colors);
  assert.equal(await load(),true);
  const original = await layout();
  assert.deepEqual(JSON.parse(original).items[1].palette, colors);
  assert.deepEqual(JSON.parse(original).summary.palette, colors);
  assert.equal(JSON.parse(original).items[0].palette, undefined);
  assert.equal(await e(`state.parseLayoutText(state.compileLayoutText()).boxes[1].palette.length`),127);
  assert.equal((await first()).displayColor,'');
  await e(`input('.yx-row .yx-color','#13abdc')`);
  assert.equal((await first()).displayColor,'#13ABDC');
  assert.equal(await layout(),original);
  await pal('row');
  assert.deepEqual(await e('swatches()'),colors);
  await input('hex','#FEF');
  assert.equal(await e('swatches()[0]'),'#FFEEFF');
  assert.equal(await layout(),original);
  await key('Escape');
  assert.equal(await e(`!!q('.yx-pal-overlay')`),false);
  assert.deepEqual((await first()).palette,colors);
  console.log('PASS: empty drafts, unlimited palettes, display-only color, cancel');

  await pal('row');
  await input('paste','"palette": ["#CEBBAD", "#AE917F", "#313132"],');
  await pal('replace');
  assert.deepEqual(await e('swatches()'),['#CEBBAD','#AE917F','#313132']);
  await input('paste','#cad #xxf');
  await pal('append');
  assert.equal(await e(`!!q('.pal-status.error')`),true);
  assert.equal(await e('swatches().length'),3);
  await pal('next');
  await rightClick(...await pos('.yx-pal-swatch',0));
  assert.deepEqual(await e('swatches()'),['#CEBBAD','#313132']);
  await pal('add');
  await input('hex','#fBr');
  await apply();
  assert.equal(await e(`!!q('.yx-pal-hex[aria-invalid=true]')`),true);
  await input('hex','#FBC');
  await input('g','17');
  await pal('favorite');
  await input('name','Warm');
  await pal('save');
  await apply();
  const warm = ['#CEBBAD','#313132','#FF11CC'];
  assert.deepEqual((await first()).palette,warm);
  assert.equal((await first()).displayColor,'#13ABDC');
  assert.deepEqual(await e('compiled().summary.palette'),colors);
  await undo(); assert.deepEqual((await first()).palette,colors);
  await redo(); assert.deepEqual((await first()).palette,warm);
  await pal('summary');
  await pal('load');
  assert.deepEqual(await e('swatches()'),warm);
  await input('name','Poster'); await pal('rename');
  await apply();
  assert.deepEqual(await e('compiled().summary.palette'),warm);
  await pal('summary');
  assert.equal(await e(`q('.yx-pal-name').value`),'Poster');
  await pal('delete'); await pal('cancel');
  await pal('summary');
  assert.equal(await e(`q('.yx-pal-name').value`),'Poster');
  await pal('delete'); await pal('clear'); await apply();
  assert.equal(await e(`'palette' in compiled().summary`),false);
  await undo();
  console.log('PASS: paste, reorder, right-click delete, HEX/RGB, schemes, undo/redo');

  const point = (x, y) => e(`q('.yx-canvas').scrollIntoView({block:'center'}); const g=state.geo();
    return [g.rect.x+(g.ox+g.scale*${x})*g.k,g.rect.y+(g.oy+g.scale*${y})*g.k]`);
  const strip = await point(300,197);
  await click(...strip);
  assert.deepEqual(await e('swatches()'),warm);
  await key('Escape');
  await click(...await point(448,192)); // top handle
  assert.equal(await e(`!!q('.yx-pal-overlay')`),false);
  await drag(...strip,strip[0]+32,strip[1]+16);
  assert.equal(await e(`!!q('.yx-pal-overlay')`),false);
  // Dragging the selected top edge resizes vertically instead of moving the box.
  const resized = await first();
  assert.equal(resized.x,128);
  assert.ok(resized.y > 192 && resized.y + resized.h === 1280);
  await undo();
  await rightClick(...await point(1100,400));
  assert.match(await e(`q('.yx-menu-item').textContent`), /编辑调色板/);
  await tap('.yx-menu-item');
  assert.deepEqual(await e('swatches()'),[]);
  await pal('cancel');
  await tap('.yx-lock:has(+ .yx-pal-row)');
  assert.equal(await e(`q('.yx-pal-row').disabled`),true);
  await tap('.yx-lock:has(+ .yx-pal-row)');
  console.log('PASS: canvas hit testing, handles, drag, context menu and locks');

  const before = await layout();
  await e('state.openPromptEditor()');
  await pal('active'); await pal('clear'); await apply();
  assert.equal(await layout(),before);
  assert.equal(await e(`q('.yx-pal-row').textContent`),'＋');
  await tap('.yx-editor-btn',0);
  assert.match(await e(`q('.yx-pal-active').textContent`),/3 色/);
  await tap('.yx-editor-btn',1);
  assert.match(await e(`q('.yx-pal-active').textContent`),/＋/);
  await pal('overall'); await pal('clear'); await apply();
  await e('state.closePromptEditor(false)');
  assert.equal(await layout(),before);
  assert.match(await e(`q('.yx-pal-summary').textContent`),/3 色/);
  await e('state.openPromptEditor()');
  await tap('.yx-editor-check',1);
  assert.equal(await e('p.editorInfo().checked'),2);
  await pal('active');
  assert.equal(await e(`q('.yx-pal-batch').checked`),false);
  await pal('batch');
  await input('paste','#000 #123'); await pal('replace');
  await e(`state.closePromptEditor(true)`);
  assert.equal(await e('p.editorInfo().open && !!q(".yx-pal-overlay")'),true);
  await e(`q('.yx-editor-check',1).click()`); await apply();
  assert.match(await e(`q('.pal-status').textContent`),/勾选或锁定状态已改变/);
  await e(`q('.yx-editor-check',1).click()`); await apply();
  await pal('overall'); await pal('clear'); await apply();
  assert.equal(await layout(),before);
  await e(`state.closePromptEditor(true)`);
  assert.deepEqual(await e('compiled().items.map(b=>b.palette)'),[['#000000','#112233'],['#000000','#112233']]);
  assert.equal(await e(`'palette' in compiled().summary`),false);
  await undo(); assert.equal(await layout(),before);
  console.log('PASS: editor preview, local undo/redo, cancel, opt-in batch and one-step commit');

  await e(`const saved=draft();delete saved.boxes[0].displayColor;
    await state.applyPreset({data:{canvas:saved}})`);
  assert.equal((await first()).displayColor,warm[0]);
  assert.deepEqual((await first()).palette,warm);
  assert.deepEqual(await e('draft().summaryPalette'),warm);
  await e(`const image=color=>{ const c=document.createElement('canvas');c.width=256;c.height=128;
      const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,128,128);return c.toDataURL(); };
    await p.applyPngCandidate({json:JSON.stringify(fixture)},image('#0123AB'));
    await state.attachBackgroundByURL(0,image('#FF7701'));`);
  await pal('summary'); await pal('clear'); await pal('image-tab');
  assert.equal(await e(`q('.yx-pal-source').options.length`),2);
  for(const i of [0,1]) {
    await e(`const s=q('.yx-pal-source');s.selectedIndex=${i};s.dispatchEvent(new Event('change'));`);
    const [x,y,dx] = await e(`const c=q('.yx-pal-image'); c.scrollIntoView({block:'nearest'});const r=c.getBoundingClientRect();return [r.x+r.width/4,r.y+r.height/2,r.width/2]`);
    await click(x,y); await click(x+dx,y);
    assert.equal(await e('swatches().length'),i+1);
  }
  assert.deepEqual((await e('swatches()')).sort(),['#0123AB','#FF7701']);
  // The sampler is above the node canvas. Wheel events must not zoom the graph underneath.
  await pal('clear');
  const initialZoom = await e('state.zoom||1');
  const [ix,iy,iw,ih] = await rect('.yx-pal-image');
  const ax = Math.floor(ix + iw * .42), ay = Math.floor(iy + ih * .43);
  await click(ax,ay);
  const hit = await e(`q('.pal-sample-info').textContent`);
  assert.match(hit, /#[0-9A-F]{6}/);
  await wheel(ax,ay,-300);
  assert.ok(await e(`parseInt(q('.pal-ratio').textContent)>200`));
  assert.equal(await e(`q('.pal-sample-info').textContent`),hit);
  assert.equal(await e('state.zoom||1'),initialZoom);
  await drag(ax,ay,ax-iw*.36,ay);
  assert.equal(await e('swatches().length'),1,'Panning must not pick a color');
  await click(ax,ay);
  assert.match(await e(`q('.pal-sample-info').textContent`),/透明/);
  assert.equal(await e('swatches().length'),1);
  await pal('fit'); await settle();
  assert.equal(await e(`q('.pal-ratio').textContent`),'100%');
  await click(ax,ay); assert.equal(await e(`q('.pal-sample-info').textContent`),hit);
  await pal('large'); await settle();
  const [lx,ly,lw,lh] = await rect('.yx-pal-image');
  assert.ok(lw>iw && lh>ih);
  await wheel(lx+lw/2,ly+lh/2,-250);
  await pal('large'); await settle();
  assert.ok(await e(`parseInt(q('.pal-ratio').textContent)>100`));
  await e(`const s=q('.yx-pal-source');s.selectedIndex=0;s.dispatchEvent(new Event('change'))`);
  await settle();
  assert.equal(await e(`q('.pal-ratio').textContent`),'100%');
  await pal('remove'); await click(ax,ay);
  assert.deepEqual((await e('swatches()')).sort(),['#0123AB','#FF7701']);
  console.log('PASS: cursor-anchored wheel zoom, pan without picking, fit, enlarged view and image change');

  const [x0,y0,w0,h0] = await rect('.pal-box');
  await slide('.pal-grip',-120,-74);
  await slide('.pal-head',-180,-65);
  assert.deepEqual(await rect('.pal-box'),[x0-180,y0-65,w0-120,h0-74]);
  const button = await e(`const b=document.createElement('button'); b.id='outside'; b.textContent='Workflow';
    b.style.cssText='position:fixed;top:18px;right:32px;width:120px;height:45px';document.body.appendChild(b);
    window.outside=[];for(const type of ['click','keydown','wheel']) b.addEventListener(type,event=>{outside.push(type);event.preventDefault()});
    return position('#outside')`);
  await click(...button); await key('Escape'); await wheel(...button,120);
  assert.deepEqual(await e('outside'),['click','keydown','wheel']);
  assert.equal(await e(`!!q('.yx-pal-overlay')`),true);
  await e(`q('.yx-canvas').scrollIntoView({block:'center'})`); await settle();
  const [gx,gy,gw,gh] = await rect('.yx-canvas');
  await wheel(gx+gw-40,gy+gh/2,-120);
  assert.ok(await e('state.zoom')>initialZoom);
  const newZoom = await e('state.zoom');
  await wheel(...await pos('.yx-pal-image'),-120);
  assert.equal(await e('state.zoom'),newZoom);
  assert.equal(await e(`document.querySelectorAll('.yx-pal-overlay').length`),1);
  await e(`q('.yx-pal-row').click()`);
  assert.match(await e(`q('.pal-status').textContent`),/先确认或取消/);
  assert.deepEqual((await e('swatches()')).sort(),['#0123AB','#FF7701']);
  console.log('PASS: non-modal window drag/resize, outside click, Escape, wheel isolation, unsaved target protection');
  await pal('picker-tab');
  for (const [w,h] of [[1060,710],[780,530],[375,640]]) {
    await resize(w,h);
    assert.ok(await e(`const b=q('.pal-box').getBoundingClientRect(),f=q('.yx-pal-apply').getBoundingClientRect();
      return b.left>=0 && b.right<=innerWidth && f.bottom<=innerHeight && q('.pal-body').scrollWidth<=q('.pal-body').clientWidth+1`),`Dialog overflow at ${w}×${h}`);
  }
  await apply();
  assert.deepEqual((await e('compiled().summary.palette')).sort(),['#0123AB','#FF7701']);
  console.log('PASS: legacy preset, original and background pixels, transparency, responsive dialog');
}).catch(error=>{console.error(error);process.exitCode=1;});
