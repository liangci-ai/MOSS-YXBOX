// node tests/source_import.cjs — isolated ComfyUI links; real browser image decoding.
'use strict';
const assert = require('node:assert/strict');
const { run } = require('./browser.cjs');

run(async ({ evaluate: e }) => {
  const source = '按导入原图的原始尺寸', background = '按背景图1的原始尺寸';
  const scaled = '按缩放规则计算', custom = '自定义尺寸';
  const check = async (mode, aspect, width, height) => {
    assert.deepEqual(await e('snapshot()'), [mode, aspect, width, height, width, height]);
  };
  await e(`
    window.p = state.layoutProbe;
    window.choose = (name, value) => {
      const w = node.widgets.find(w => w.name === name);
      w.value = value; w.callback?.(value);
    };
    window.snapshot = () => {
      const data = JSON.parse(node.widgets.find(w => w.name === '画布数据').value);
      return [p.wMode.value, p.wAspect.value, p.canvasSize().width, p.canvasSize().height, data.width, data.height];
    };
    const available = new Map(), NativeImage = window.Image, nativeFetch = window.fetch;
    const fileOf = url => new URL(url, location.href).searchParams.get('filename');
    window.make = (name, width, height, layouts = []) => {
      const c = document.createElement('canvas'); c.width = width; c.height = height;
      const chunks = [new Uint8Array([137,80,78,71,13,10,26,10])];
      layouts.forEach((layout,i) => {
        const text = new TextEncoder().encode('layout'+i+'\\0'+JSON.stringify(layout));
        const chunk = new Uint8Array(12+text.length);
        new DataView(chunk.buffer).setUint32(0,text.length);
        chunk.set([116,69,88,116],4); chunk.set(text,8); chunks.push(chunk);
      });
      available.set(name, { src: c.toDataURL(), body: new Blob(chunks), stamp: width+'x'+height });
    };
    window.Image = function() {
      const img = new NativeImage();
      Object.defineProperty(img, 'src', {set(url){ img.setAttribute('src',available.get(fileOf(url))?.src || url); }});
      return img;
    };
    window.fetch = (url,opts) => {
      const file = available.get(fileOf(url));
      return file ? Promise.resolve(new Response(file.body,{headers:{'last-modified':file.stamp}})) : nativeFetch(url,opts);
    };
    const slot = p.inputSlot('导入原图'), upstream = {widgets:[{name:'image',value:''}]};
    const getNode = app.graph.getNodeById;
    app.graph.getNodeById = id => id === 2 ? upstream : getNode(id);
    app.graph.links[73] = {origin_id:2, origin_slot:0};
    window.link = on => { slot.link = on ? 73 : null; node.onConnectionsChange(1,node.inputs.indexOf(slot),on,null,slot); };
    window.until = async test => {
      const stop = performance.now()+3000;
      while (!test()) {
        if (performance.now()>stop) throw Error('Import timeout: '+test);
        await new Promise(r => requestAnimationFrame(r));
      }
    };
    window.swap = async (name, width, height, layouts=[]) => {
      make(name,width,height,layouts); upstream.widgets[0].value = name;
      await p.syncImageImport();
      await until(() => !state.imageImportBusy && (p.pngCandidates().length>1 || p.sourceBg()?.url?.includes(name)));
    };
    window.select = (mode, aspect) => {choose('画布尺寸来源',mode); choose('画布比例',aspect)};
    make('landscape.png', 640, 320);
    node.onExecuted({background_images:[[{filename:'landscape.png', type:'output', subfolder:''}]]});
    await until(() => p.bgList().some(bg=>bg.slot===0 && bg.image));
    select('按背景图1的原始尺寸','按背景图1');
    link(true); await swap('first.png',201,401);
  `);
  await check(source,'按原图',201,401);
  await e(`
    select('按背景图1的原始尺寸','按背景图1');
    window.a = {width:200,height:400,summary:{caption:'portrait'},items:[{label:'object',bbox:[50,100,150,300]}]};
    window.b = {summary:{caption:'centered'},bbox_format:'yxyx',bbox_coord_space:'abs_centralized',items:[{bbox:[-100,-50,100,50]}]};
    await swap('portrait.png',200,400,[a]);
    window.positionOf = obj => [obj.x,obj.y,obj.w,obj.h];
  `);
  await check(background,'按背景图1',640,320);
  assert.deepEqual(await e('positionOf(p.sourceBg())'),[240,0,160,320]);
  assert.deepEqual(await e('positionOf(p.boxList()[0])'),[280,80,80,160]);
  assert.equal(await e('p.proseText()'),'portrait');
  await e(`await swap('layouts.png',200,400,[a,b]);
    window.pick = async i => {
      state.root.querySelectorAll('.yx-menu-item')[i].click();
      await until(()=>p.proseText() === (i ? 'centered' : 'portrait'));
    };
    await pick(1);`);
  await check(background,'按背景图1',640,320);
  assert.deepEqual(await e('positionOf(p.boxList()[0])'),[280,80,80,160]);
  await e('p.switchBtn.click(); await pick(0)');
  await check(background,'按背景图1',640,320);
  for (const [fit, expected] of [['填充',[160,80,320,160]], ['裁切',[160,0,320,320]], ['留白',[280,80,80,160]]]) {
    await e(`choose('背景图填充方式', '${fit}'); await swap('fit-${fit.length}-${expected[1]}-${expected[0]}.png',200,400,[a])`);
    await check(background,'按背景图1',640,320);
    assert.deepEqual(await e('positionOf(p.boxList()[0])'),expected,fit);
  }
  await e(`choose('背景图填充方式','锁比例'); select('自定义尺寸','16:9'); choose('画布宽',800); choose('画布高',608); await swap('custom.png',240,480)`);
  await check(custom,'16:9',800,608);
  await e(`make('custom.png',320,480); state.imageStampAt=0; await p.syncImageImport(); await p.syncImageImport(); await until(()=>p.sourceBg()?.natW===320)`);
  await check(custom,'16:9',800,608);
  await e(`select('按缩放规则计算','按原图'); await swap('wide.png',400,200)`);
  await check(scaled,'按原图',1536,768);
  await e(`choose('画布比例','按背景图1'); await swap('tall.png',192,384)`);
  await check(scaled,'按背景图1',1536,768);
  await e(`choose('画布比例','1:1'); await swap('square.png',256,384)`);
  await check(scaled,'1:1',1536,1536);
  await e(`choose('画布尺寸来源','按导入原图的原始尺寸'); await swap('exact.png',197,251)`);
  await check(source,'1:1',197,251);
  await e(`select('按背景图1的原始尺寸','按背景图1'); await swap('before-save.png',288,512);
    node.onConfigure({widgets_values:node.widgets.map(w=>w.value),inputs:node.inputs});
    node.onConnectionsChange(1,0,true,null,p.inputSlot('导入原图'));
    await swap('restored.png',224,300)`);
  await check(background,'按背景图1',640,320);
  await e(`link(false); link(true); await swap('reconnected.png',231,373)`);
  await check(source,'按原图',231,373);
  await e(`select('按背景图1的原始尺寸','按背景图1');
    const c=document.createElement('canvas'); c.width=345; c.height=177;
    const blob=await new Promise(r=>c.toBlob(r)); const dt=new DataTransfer();
    dt.items.add(new File([blob],'manual.png',{type:'image/png'}));
    p.pngPicker.files=dt.files; p.pngPicker.dispatchEvent(new Event('change'));
    await until(()=>p.sourceBg()?.natW===345);`);
  await check(source,'按原图',345,177);
  console.log('PASS: first connection, B1, custom, same-name replacement, scaling, independent aspect, multi-layout, coordinates, workflow restore, reconnect, manual import');
}).catch(error=>{console.error(error);process.exitCode=1;});
