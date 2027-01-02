// node tests/layout_io.cjs — disposable Chrome profile, no live workflow or model.
'use strict';
const assert = require('node:assert/strict');
const {run} = require('./browser.cjs');

run(async ({evaluate:e, click}) => {
  await e(`
    window.p = state.layoutProbe;
    window.opts = n => Array.from(n.__yxbox.root.querySelectorAll('.yx-layout-options button'));
    window.flags = (n=node) => opts(n).map(b=>b.getAttribute('aria-pressed')==='true');
    window.saved = () => JSON.parse(node.widgets.find(w=>w.name==='画布数据').value);
    window.snapshot = () => [p.canvasSize().width,p.canvasSize().height,p.wMode.value,p.wAspect.value];
    window.rect = () => {const b=p.boxList()[0]; return [b.x,b.y,b.w,b.h]};
    window.frames = () => new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    window.manual = input => {
      state.openImport(); const dialog=document.querySelector('.yx-modal');
      dialog.querySelector('textarea').value=typeof input==='string'?input:JSON.stringify(input);
      dialog.querySelector('.yx-actions .yx-on').click();
      if(dialog.isConnected)throw Error(dialog.querySelector('.yx-status').textContent);
    };
    window.cup={summary:{caption:'Cup',palette:['#112233']},items:[
      {label:'object',caption:'Ivory',bbox:[-288,-592,352,32]}],bbox_coord_space:'abs_centralized',bbox_format:'yxyx'};
    window.sized={width:1536,height:1024,...cup};
    window.source={width:768,height:512,summary:{caption:'Scene'},items:[
      {label:'text',text:'标题',caption:'Title',bbox:[32,40,160,120]}]};
    window.raw={id:2,type:'PrimitiveStringMultiline',widgets:[{name:'value',value:''}]};
    window.slot=p.inputSlot('布局提示词输入');
    const oldGet=app.graph.getNodeById;
    app.graph.getNodeById=id=>id===2?raw:oldGet.call(app.graph,id);
    app.graph.links[21]={id:21,origin_id:2,origin_slot:0};
    window.wire=async on=>{slot.link=on?21:null;node.onConnectionsChange(1,node.inputs.indexOf(slot),on,app.graph.links[21],slot);await frames()};
    window.sendLayout=v=>{raw.widgets[0].value=JSON.stringify(v);state.syncLayoutSocket()};
    node.setSize([920,1800]);await frames();
  `);
  const toggle = async i => {
    await click(...await e(`const b=opts(node)[${i}];b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]`));
  };
  assert.deepEqual(await e('return flags()'),[false,false]);
  assert.ok(await e('return p.topBar.offsetHeight<=32 && p.topBar.clientWidth>=p.topBar.scrollWidth'));
  assert.deepEqual(await e('manual(sized);return [snapshot(),rect()]'),[[1536,1024,'自定义尺寸','自定义'],[176,224,624,640]]);
  for(const bad of [{},{width:120},{height:240},{width:0,height:640},{width:960,height:-3},
    {width:901.5,height:345},{width:[300],height:200},{width:512,canvas:{height:256}}]) {
    assert.deepEqual(await e(`manual({...cup,...${JSON.stringify(bad)}});return [snapshot().slice(0,2),rect()]`),[[1536,1024],[176,224,624,640]]);
  }
  assert.deepEqual(await e(`const {width,height,...plain}=source;manual(plain);return [snapshot().slice(0,2),rect()]`),[[1536,1024],[32,40,128,80]]);
  const standard = await e('return state.compileLayoutText()');
  await toggle(0);
  const exported=await e(`state.openExport();const out=document.querySelector('.yx-modal textarea').value;state.closeModal();return JSON.parse(out)`);
  assert.deepEqual(exported,{width:1536,height:1024,...JSON.parse(standard)});
  await toggle(1);
  assert.deepEqual(await e('manual(source);return [flags(),rect(),saved().keepLayoutSize]'),[[true,true],[64,80,256,160],true]);
  assert.deepEqual(await e('manual("plain caption");return [state.compileLayoutText(),snapshot().slice(0,2)]'),['plain caption',[1536,1024]]);
  console.log('PASS: two switches, actual export dialog, size validation, source-less coordinates, plain caption');

  await e('raw.widgets[0].value=JSON.stringify(source);await wire(true);');
  assert.deepEqual(await e('return rect()'),[64,80,256,160]);
  assert.deepEqual(await e(`sendLayout({...source,summary:{caption:''}});
    return [p.proseText(),JSON.parse(state.compileLayoutText()).summary.caption,p.boxList().length]`),['','',1]);
  await e('sendLayout(source)');
  const original=await e(`p.boxList()[0].x=99;state.commit();return [saved().layoutInputStamp,state.undoBtn.textContent]`);
  await toggle(1);
  assert.deepEqual(await e(`state.syncLayoutSocket();return [rect(),saved().layoutInputStamp,state.undoBtn.textContent]`),[[99,80,256,160],...original]);
  assert.deepEqual(await e(`await wire(false);await wire(true);return [snapshot().slice(0,2),rect()]`),[[768,512],[32,40,128,80]]);
  assert.deepEqual(await e(`sendLayout(sized);return [snapshot().slice(0,2),rect()]`),[[1536,1024],[176,224,624,640]]);
  await e(`p.wMode.value='按缩放规则计算';p.wAspect.value='3:2';p.wMode.callback(p.wMode.value);state.commit();`);
  await toggle(1);
  assert.deepEqual(await e(`sendLayout(source);return [snapshot(),rect()]`),[[1536,1024,'按缩放规则计算','3:2'],[64,80,256,160]]);
  await toggle(1);
  assert.deepEqual(await e(`manual(source);state.undo();return [snapshot(),flags()]`),[[1536,1024,'按缩放规则计算','3:2'],[true,false]]);
  assert.deepEqual(await e(`state.redo();return [snapshot(),flags()]`),[[768,512,'自定义尺寸','3:2'],[true,false]]);
  console.log('PASS: live text, reconnect, do not re-import on toggle, keep aspect/source, undo and redo');

  const restore=await e(`
    const other=new LiteGraph.LGraphNode();other.id=3;other.onNodeCreated();
    const os=other.__yxbox,op=os.layoutProbe;const input=op.inputSlot('布局提示词输入');
    const load=(d,connected)=>{input.link=connected?21:null;other.onConfigure({inputs:other.inputs,
      widgets_values:node.widgets.map(w=>w.name==='画布数据'?JSON.stringify(d):w.value)});os.syncLayoutSocket();return flags(other)};
    try {
      const d=saved();d.boxes[0].desc='preserved';const explicit=load(d,true);
      const kept=op.boxList()[0].desc;delete d.keepLayoutSize;delete d.exportLayoutSize;delete d.layoutInputStamp;
      const legacy=load(d,true);const legacyKept=op.boxList()[0].desc;
      const disconnected=load(d,false);return [explicit,kept,legacy,legacyKept,disconnected,flags()];
    }finally{other.onRemoved();os.root.remove()}
  `);
  assert.deepEqual(restore,[[true,false],'preserved',[false,true],'preserved',[false,false],[true,false]]);
  await e(`await wire(false);`);
  const chained=await e(`
    const other=new LiteGraph.LGraphNode();other.id=4;other.onNodeCreated();const os=other.__yxbox,op=os.layoutProbe;
    try{
      const input=op.inputSlot('布局提示词输入');input.link=44;app.graph.links[44]={origin_id:1,origin_slot:0};
      opts(node)[0].click();os.syncLayoutSocket();const a=op.canvasSize();
      opts(node)[0].click();os.syncLayoutSocket();const b=op.canvasSize();
      op.applyCanvasSize(1536,1536,false);opts(node)[0].click();app.graph.links[44].origin_slot=6;os.syncLayoutSocket();
      return [a,b,op.canvasSize(),op.boxList()[0].text];
    }finally{other.onRemoved();os.root.remove();delete app.graph.links[44]}
  `);
  assert.deepEqual(chained,[{width:1536,height:1536},{width:768,height:512},{width:768,height:512},'标题']);
  console.log('PASS: legacy migration, explicit false survives reload, per-node isolation, chained prompt vs draft');
  await e(`node.onConfigure({inputs:node.inputs,widgets_values:node.widgets.map(w=>w.value)});await frames();
    await new Promise(r=>setTimeout(r,480));node.setSize([980,4200]);await new Promise(r=>setTimeout(r,650))`);
  assert.ok(await e('return Math.abs(node.size[1]-state.neededNodeHeight())<10'));
  console.log('PASS: oversized host height after workflow restore is corrected');
}).catch(error=>{console.error(error);process.exitCode=1});
