// node tests/ui_review.cjs — use the in-memory store and a disposable browser profile.
'use strict';
const assert = require('node:assert/strict');
const {run} = require('./browser.cjs');

run(async ({evaluate:e, resize}) => {
  await resize(1000,670);
  await e(`
    window.p=state.layoutProbe;
    window.one=selector=>document.querySelector(selector);
    window.all=selector=>Array.from(document.querySelectorAll(selector));
    window.frames=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    window.until=async check=>{
      const end=performance.now()+3500;
      while(!check()){if(performance.now()>end)throw Error('timeout: '+check);await frames()}
    };
    window.inside=n=>{const r=n.getBoundingClientRect();return r.width>0 && r.height>0 &&
      r.top>=0 && r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight};
    node.setSize([920,1700]);
    p.applyLayoutText(JSON.stringify({width:1536,height:1536,items:[
      {label:'object',caption:'Boat',bbox:[20,30,510,600]},
      {label:'character',caption:'Traveller',bbox:[710,70,980,1400]}
    ]}));
    state.perfSpan.textContent='long diagnostic '.repeat(35);
    await frames();
  `);
  assert.ok(await e(`p.boxScroll.scrollWidth===p.boxScroll.clientWidth &&
    all('.yx-sb-group').every(n=>n.clientWidth>=n.scrollWidth) && p.headBar.offsetHeight<=32`));
  assert.deepEqual(await e(`
    const modes=['按缩放规则计算','自定义尺寸'];
    return modes.map(mode=>{p.wMode.value=mode;p.wMode.callback(mode);return one('.yx-info').textContent});
  `),['画布 1536×1536 · 缩放规则','画布 1536×1536 · 自定义']);
  await e(`
    one('.yx-check').closest('.yx-item')?.querySelector('.yx-check')?.click();
    one('.yx-canvas').scrollIntoView({block:'center'});await frames();
    const r=one('.yx-canvas').getBoundingClientRect();
    one('.yx-canvas').dispatchEvent(new MouseEvent('contextmenu',{clientX:r.right-20,clientY:r.bottom-25,bubbles:true}));
  `);
  assert.ok(await e(`inside(one('.yx-menu'))`));
  await e(`
    p.closeMenu();p.openEditor();
    window.lib=p.tagLibRef();window.store=p.tagOverRef();
    await until(()=>store.loaded && lib.groups && !lib.tagsLoading && p.tagPreviewInfo().loaded);
    window.tab=n=>all('.yx-tag-tab')[n].click();
    window.selectMode=()=>one('.yx-editor-sync input').click();
    window.card=n=>all('.yx-tag-card')[n].click();
    window.removeSelected=()=>all('.yx-editor-foot button')[3].click();
    window.names=()=>store.libs[0].tags.map(t=>t.t);
    window.search=async q=>{const input=one('.yx-tag-search');input.value=q;
      input.dispatchEvent(new Event('input'));await until(()=>lib.q===q)};
    store.libs=[{id:'demo',name:'Test',levels:1,cats:[],tags:[{p:[],t:'A'},{p:[],t:'B'}]}];
    lib.groups=[{n:'People',s:[{n:'Travel',t:[['walk','行走']]}]}];
    lib.catSel=new Set(['People']);lib.subSel=new Set(['People\\u0001Travel']);
    store.added['tags|sub|People|Travel']=[{t:'coast',cn:'海岸'}];
    p.renderTagLib();await frames();
  `);
  assert.ok(await e(`inside(one('.yx-editor-btn-ok')) && one('.yx-tag-card').getBoundingClientRect().bottom <= one('.yx-tag-scroll').getBoundingClientRect().bottom`));
  await e('p.closeEditor(false)');await resize(1366,820);await e('p.openEditor();await frames()');
  assert.ok(await e(`inside(one('.yx-editor')) && inside(one('.yx-editor-btn-ok'))`));
  await resize(1000,670);
  assert.ok(await e(`inside(one('.yx-editor')) && inside(one('.yx-editor-btn-ok'))`));
  console.log('PASS: narrow node, equal-size source changes, menu bounds, editor centering and first card');

  assert.deepEqual(await e(`await search('海岸');return p.tagRowKeys()`),['tags|tag|People|Travel|coast']);
  assert.deepEqual(await e(`await search('absent');return p.tagRowKeys()`),[]);
  await e(`await search('');tab(3);selectMode();card(0);removeSelected()`);
  assert.ok(await e(`one('.yx-editor-foot .yx-tag-act-warn')!==null`));
  // A was armed, but B is selected now. The next press must only arm B.
  assert.deepEqual(await e(`card(0);card(1);removeSelected();return names()`),['A','B']);
  assert.deepEqual(await e(`removeSelected();return names()`),['A']);
  assert.deepEqual(await e(`p.editorUndo();return names()`),['A','B']);
  assert.deepEqual(await e(`card(0);removeSelected();tab(2);return [p.tagSelCount(),all('.yx-editor-foot button')[3].disabled,names()]`),[0,true,['A','B']]);
  await e(`
    selectMode();one('.yx-tag-lv3head button').click();
    one('.yx-tagact-box input').value='new_fav';all('.yx-tagact-foot button').at(-1).click();
  `);
  assert.deepEqual(await e(`return [store.fav.map(f=>f.t),Object.keys(store.added)]`),[['new_fav'],['tags|sub|People|Travel']]);
  assert.deepEqual(await e(`
    store.fav.push({key:'tags|tag|People|Travel|walk',t:'walk',cn:'行走'});
    selectMode();card(1);removeSelected();removeSelected();tab(0);
    return [store.fav.map(f=>f.t),p.tagRowKeys().includes('tags|tag|People|Travel|walk')];
  `),[['new_fav'],true]);
  await e('p.closeEditor(false)');
  console.log('PASS: added-tag filtering, selection-bound delete, undo, cross-library isolation and favorites');
}).catch(err=>{console.error(err);process.exitCode=1});
