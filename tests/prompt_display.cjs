// node tests/prompt_display.cjs — isolated browser; no ComfyUI server or user data.
'use strict';
const assert = require('node:assert/strict');
const {run} = require('./browser.cjs');

run(async ({evaluate:e, click, wheel, key}) => {
  await e(`
    window.p = state.layoutProbe;
    window.frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.btn = mode => state.root.querySelector('.yx-box-prompts [data-mode='+mode+']');
    window.center = t => {const r=t.getBoundingClientRect();return [r.x+r.width/2, r.y+r.height/2]};
    window.dataWidget = node.widgets.find(w=>w.name==='画布数据');
    window.modeOf = s => [...s.root.querySelectorAll('.yx-box-prompts [aria-pressed=true]')].map(b=>b.dataset.mode);
    window.canvas = state.root.querySelector('.yx-canvas');
    window.observe = () => {
      const ctx=canvas.getContext('2d'), original=ctx.fillText;
      const texts=[], tags=[];
      ctx.fillText=function(value,...args){
        if(this.font.includes('system-ui'))texts.push(value);
        if(this.font.startsWith('600 ') && this.font.includes('monospace'))tags.push(value);
        return original.call(this,value,...args);
      };
      try { state.paintSync(); } finally { ctx.fillText=original; }
      const {boxPromptMode='full',...data}=JSON.parse(dataWidget.value);
      return {texts,tags,mode:boxPromptMode,active:modeOf(state),data,output:state.compileLayoutText(),
        key:state.undoBtn.textContent,matching:state.serialize()===dataWidget.value};
    };
    window.scene = {width:1024,height:640,summary:{canvas:'single',caption:'The scene.',palette:['#AABBCC']},items:[
      {label:'object',caption:'Blue cup near a window. '.repeat(8),bbox:[32,32,460,320]},
      {label:'text',text:'春天\\n到了',caption:'Red letters',bbox:[512,32,980,320],palette:['#FF0088']},
      {label:'character',caption:'A woman',bbox:[32,340,450,595]},
      {label:'object',caption:'Tiny',bbox:[512,340,528,356]},
    ]};
    state.openImport();document.querySelector('.yx-modal textarea').value=JSON.stringify(scene);
    document.querySelector('.yx-modal .yx-actions .yx-on').click();await frames();
  `);
  const before=await e('observe()');
  assert.equal(before.mode,'full');assert.deepEqual(before.active,['full']);
  assert.ok(before.texts.includes('Red letters') && before.texts.includes('春天'));
  assert.deepEqual(before.tags,['01','02','03','04']);
  assert.equal(await e('p.proseArea.value'),'The scene.');
  const switchMode = async mode => {
    await click(...await e(`center(btn('${mode}'))`));
    const record=await e('await frames(); return observe()');
    assert.equal(record.mode,mode);assert.deepEqual(record.active,[mode]);
    assert.ok(record.matching);assert.deepEqual(record.tags,before.tags);
    assert.equal(record.output,before.output);assert.deepEqual(record.data,before.data);
    assert.equal(record.key,before.key);
    return record;
  };
  const brief=await switchMode('brief');
  assert.equal(brief.texts.length,3);
  assert.ok(brief.texts[0].startsWith('Blue') && brief.texts[0].endsWith('…'));
  assert.deepEqual(brief.texts.slice(1),['春天 到了','A woman']);
  await wheel(...await e('center(canvas)'),-260);
  assert.ok(await e('state.zoom > 1'));
  assert.ok((await e('observe()')).texts.every(t=>!t.includes('\n')));
  const hidden=await switchMode('hidden');
  assert.deepEqual(hidden.texts,[]);
  await e(`state.root.querySelector('.yx-zoombadge').click();await frames()`);
  assert.equal(await e('state.zoom'),1);
  const restored = await e(`
    const n=new LiteGraph.LGraphNode();n.id=22;n.onNodeCreated();
    const test = value => {
      n.onConfigure({widgets_values:node.widgets.map(w=>w===dataWidget?value:w.value)});
      return modeOf(n.__yxbox);
    };
    try {
      const d=JSON.parse(dataWidget.value);
      const saved=test(dataWidget.value);delete d.boxPromptMode;
      const old=test(JSON.stringify(d));d.boxPromptMode='broken';
      const invalid=test(JSON.stringify(d));d.boxPromptMode='brief';
      return [saved,old,invalid,test(JSON.stringify(d)),modeOf(state)];
    }finally{n.onRemoved();n.__yxbox.root.remove()}
  `);
  assert.deepEqual(restored,[['hidden'],['full'],['full'],['brief'],['hidden']]);
  assert.deepEqual((await switchMode('full')).texts,before.texts);
  await switchMode('hidden');
  const original=await e(`const g=state.geo(),r=canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent('dblclick',{clientX:r.left+g.ox+200*g.scale,clientY:r.top+g.oy+180*g.scale,bubbles:true}));
    return state.editing?.ta.value`);
  assert.equal(original,'Blue cup near a window. '.repeat(8));
  await e(`const area=state.editing.ta;area.value='New title';area.dispatchEvent(new Event('input'))`);
  await key('Escape');
  assert.deepEqual((await e('observe()')).texts,[]);
  assert.equal(await e('JSON.parse(state.compileLayoutText()).items[0].caption'),'New title');
  await e(`btn('brief').click();state.commit();state.undo()`);
  const undone=await e('observe()');
  assert.equal(undone.output,before.output);assert.equal(undone.mode,'brief');
  await e(`btn('hidden').click();state.commit();state.redo()`);
  const redone=await e('observe()');
  assert.equal(JSON.parse(redone.output).items[0].caption,'New title');assert.equal(redone.mode,'hidden');
  for(const width of [1100,980,920]) {
    const ok=await e(`node.setSize([${width},node.size[1]]);await frames();
      return p.headBar.offsetHeight<=32 && p.toolsRow.offsetHeight<=36 && ['full','brief','hidden'].every(m=>btn(m).clientWidth>=btn(m).scrollWidth)`);
    assert.ok(ok, 'Clipped or wrapped at '+width);
  }
  console.log('PASS: 3 display modes, original text, tags, serialization, zoom, workflow restore, isolation, editing, undo/redo, narrow toolbars');
}).catch(error=>{console.error(error);process.exitCode=1});
