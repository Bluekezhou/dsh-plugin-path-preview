const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const create=vm.runInNewContext(fs.readFileSync(require.resolve('./viewer-client.js'),'utf8')+'\ncreatePathViewer',{AbortController});
function setup(api={},home){
  let mounted='sess',sub;const calls=[],opened=[],tabs=[],cleanup=[];
  const workspaceFiles=Object.fromEntries(['stat','list'].map(m=>[m,async(...args)=>{calls.push([m,...args.slice(0,2)]);return api[m](...args);} ]));
  const ctx={remote:{workspaceFiles,...home?{directoryPicker:{list:async(p)=>{assert.equal(p,undefined);return {ok:true,value:{home}};}}}:{}},
    sidebarRight:{mounted:{getSnapshot:()=>mounted,subscribe:f=>(sub=f,()=>{})},tabsIn:()=>tabs,openResource:(...args)=>opened.push(['file',...args]),openTab:(kind,options)=>{opened.push([kind,options]);if(!tabs.some(t=>t.kind===kind))tabs.push({kind,id:'tab'});}},locale:{register(){},bind(){return x=>x;}},
    sidebarRightTabs:{register(){}},slots:{inject(_,fn){fn();},register(){}},effect(fn){cleanup.push(fn());}};
  ctx.inject=([name],fn)=>{assert.equal(name,'remote.directoryPicker');if(home)fn(ctx);};
  return {viewer:create(ctx,{}),calls,opened,switch(id){mounted=id;sub();},dispose(){for(const cb of cleanup)cb?.();}};
}
const ok=value=>({ok:true,value});const err=code=>({ok:false,error:{code}});const dir=()=>err('workspace-file/not-regular-file');
test('native document viewer uses the Host-resolved address, line, and clicked session',async()=>{
 const f=setup({stat:()=>ok({absolutePath:'/work/a b#x?.md'})});assert.equal(await f.viewer.open({sessionId:'sess',path:'./note',line:4}),true);
 assert.deepEqual(f.calls,[['stat','sess','./note']]);assert.equal(f.opened[0][1],'dsh-resource://file/session/sess//work/a%20b%23x%3F.md');assert.equal(f.opened[0][2].params.line,4);
});
test('directory listing goes through the session and reuses its own directory tab, including root',async()=>{
 const f=setup({stat:dir,list:(_,p)=>ok({path:p==='.'?'':p,entries:[]})});for(const p of ['src','other','.'])await f.viewer.open({sessionId:'sess',path:p});
 assert.equal(f.opened[1][1].replaceTab,'tab');assert.equal(f.opened[2][0],'dsh-path-directory');assert.equal(f.calls.length,6);
});
test('~ uses only the authorized default home; outside directory does not fall back to global picker',async()=>{
 const f=setup({stat:dir,list:()=>err('workspace-file/outside-workspace')},'/home/test');assert.equal(await f.viewer.open({sessionId:'sess',path:'~/ai/pi-toolkit'}),false);
 assert.deepEqual(f.calls,[['list','sess','/home/test/ai/pi-toolkit']]);assert.equal(f.opened[0][0],'dsh-path-directory');
});
test('home-relative locale folder is listed directly without requiring a successful file stat',async()=>{
 const f=setup({list:()=>ok({path:'dsh-plugin-mobile-install/locale',entries:[{name:'zh.json',type:'file'},{name:'en.json',type:'file'}]})},'/home/test');
 assert.equal(await f.viewer.open({sessionId:'sess',path:'~/ai/dsh-plugins/dsh-plugin-mobile-install/locale'}),true);
 assert.deepEqual(f.calls,[['list','sess','/home/test/ai/dsh-plugins/dsh-plugin-mobile-install/locale']]);
});
test('no home capability, invalid URI and another session never query files',async()=>{
 const f=setup({});for(const [sessionId,path] of [['other','/tmp/x'],['sess','~/private'],['sess','javascript:run()']])assert.equal(await f.viewer.open({sessionId,path}),false);assert.equal(f.calls.length,0);
});
test('existing native file action retains its own navigation parameters; cancellation never replays it',async()=>{
 const f=setup({stat:()=>ok({absolutePath:'/foo'})});let count=0;
 assert.equal(await f.viewer.open({sessionId:'sess',path:'foo',onFile:()=>count++}),true);
 assert.equal(count,1);assert.equal(f.opened.length,0);
 const c=new AbortController();let resolve;const pending=setup({stat:()=>new Promise(r=>resolve=r)});
 const click=pending.viewer.open({sessionId:'sess',path:'foo',signal:c.signal,onFile:()=>count++});c.abort();resolve(ok({absolutePath:'/foo'}));assert.equal(await click,false);assert.equal(count,1);
});
test('permission refusal does not fall through to directory enumeration',async()=>{
 const f=setup({stat:()=>err('gateway/forbidden')});assert.equal(await f.viewer.open({sessionId:'sess',path:'/x'}),false);assert.equal(f.calls.length,1);
});
test('late response cannot navigate after tab/session switches or disposal',async()=>{
 let resolve;const f=setup({stat:()=>new Promise(r=>resolve=r)});const pending=f.viewer.open({sessionId:'sess',path:'foo'});f.switch('next');resolve(ok({absolutePath:'/foo'}));assert.equal(await pending,false);assert.equal(f.opened.length,0);f.dispose();assert.equal(await f.viewer.open({sessionId:'next',path:'/foo'}),false);
});
test('probes share one cache per session, limit concurrency and are cleared on session switch',async()=>{
 const waits=[];const f=setup({stat:(_,p)=>new Promise(r=>waits.push(()=>r(p==='/gone'?err('workspace-file/not-found'):ok({absolutePath:p}))))});
 const paths=['/a','/b','/c','/d','/e','/gone'];const all=paths.map(p=>f.viewer.probe('sess',p));
 assert.equal(f.viewer.probe('sess','/a'),all[0],'in-flight probe is shared');
 await Promise.resolve();assert.equal(f.calls.length,4,'at most four probes run at once');
 while(waits.length){waits.shift()();await new Promise(r=>setTimeout(r,0));}
 assert.deepEqual(await Promise.all(all),[true,true,true,true,true,false]);
 assert.equal(f.viewer.known('sess','/a'),true);assert.equal(f.viewer.known('sess','/gone'),false);assert.equal(f.calls.length,6);
 await f.viewer.probe('sess','/a');assert.equal(f.calls.length,6,'cached answer is reused');
 f.switch('next');assert.equal(f.viewer.known('sess','/a'),undefined);
});
test('a directory outside the workspace is not linkable even though stat reports a directory',async()=>{
 const f=setup({stat:dir,list:()=>err('workspace-file/outside-workspace')});assert.equal(await f.viewer.probe('sess','/srv/data'),false);
 const g=setup({stat:dir,list:()=>ok({path:'src',entries:[]})});assert.equal(await g.viewer.probe('sess','src'),true);
});
test('directory view draws through the native tree Factory and lists a level when it is expanded',async()=>{
 const calls=[],bodies={};let mounted='sess';
 const React={useSyncExternalStore:(_,get)=>get(),useMemo:f=>f(),createElement:(...a)=>a,Fragment:'f'};
 const ctx={remote:{workspaceFiles:{stat:async()=>err('workspace-file/not-regular-file'),list:async(s,p)=>{calls.push(p);return ok(p==='/w/pkg'?{path:'pkg',entries:[{name:'locale',type:'directory'},{name:'a.js',type:'file'},{name:'.git',type:'directory'}]}:{path:'pkg/locale',entries:[{name:'zh.json',type:'file'}]});}}},
  sidebarRight:{mounted:{getSnapshot:()=>mounted,subscribe:()=>()=>{}},tabsIn:()=>[],openResource:(...a)=>calls.push(['file',...a]),openTab(){}},locale:{register(){},bind(){return x=>x;}},
  sidebarRightTabs:{register(){},candidates:()=>[{}]},slots:{inject(_,fn){fn();},register(o,c){bodies[o.name]=c;}},effect(fn){fn();},inject(){}};
 const viewer=create(ctx,React);assert.equal(await viewer.open({sessionId:'sess',path:'/w/pkg'}),true);
 let input;const props={sessionId:'sess',t:x=>x,useSessions:f=>f({byId:{sess:{cwd:'/w'}}}),renderFactorySlot:(name,value)=>{assert.equal(name,'sidebar.files.tree');input=value;return 'tree';}};
 bodies['sidebar.right.pane.tab'](props);
 assert.deepEqual(JSON.parse(JSON.stringify(input.entries.map(e=>[e.path,e.meta.kind,e.meta.hidden]))),[['locale','directory',false],['a.js','file',false],['.git','directory',true]]);
 input.onToggle(input.entries[0],true);await new Promise(r=>setTimeout(r,0));
 bodies['sidebar.right.pane.tab'](props);assert.deepEqual([...input.expanded],['locale']);assert.ok(input.entries.some(e=>e.path==='locale/zh.json'));
 assert.deepEqual(calls.slice(-1),['/w/pkg/locale']);
 input.onOpen(input.entries.find(e=>e.path==='locale/zh.json'));assert.equal(calls.at(-1)[1],'dsh-resource://file/session/sess/pkg/locale/zh.json');
 assert.ok(bodies['sidebar.right.pane.tab.title'],'folder title registered');
});
