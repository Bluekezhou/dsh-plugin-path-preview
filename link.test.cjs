const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'link-client.js'),'utf8');
const parse=vm.runInNewContext(src+'\npathPreviewCandidate');
const normal=v=>JSON.parse(JSON.stringify(v));
test('inline candidates are whole local paths, preserving home, spelling and first line',()=>{
 for(const [v,p,n] of [['/src/x','/src/x'],['src/ui/','src/ui/'],['./foo','./foo'],['../目录/文件.md','../目录/文件.md'],['.env','.env'],['README.md:34:8','README.md',34],['~/ai/work/file.ts#L2-L5','~/ai/work/file.ts',2],['C:\\src\\a.js:5','C:\\src\\a.js',5]])assert.deepEqual(normal(parse(v)),n?{path:p,line:n}:{path:p},v);
});
test('ordinary code, URL schemes, protocol-relative links, commands and prose stay inert',()=>{
 for(const v of ['token','let x=1','x/y()','ls ./docs','npm run x','https://example.org/dir/','ftp://host/file','//foo/dir','mailto:me@example.net','www.example.com/a','example.com/assets','localhost:7892/x','javascript:alert(1)','data:text/plain,hello','file:///tmp/a','a/b|cat','~/$(id)','~alice/test','a/b\nc','/a#anchor','dir/*','--opt=foo/path'])assert.equal(parse(v),null,v);
});
test('native title is already decoded: no double-decoding or removal of literal line suffixes',()=>{
 for(const v of ['docs/a b.md','/docs/a%20b','/docs/file#name','/docs/a:24','file with spaces'])assert.deepEqual(normal(parse(v,true)),{path:v});
 for(const v of ['https://host/dir','//host/dir','\u0000x'])assert.equal(parse(v,true),null);
});
test('listeners use slot-owned session, link only probed-accessible code and clean up; native replay is once',async()=>{
 const attr='data-dsh-path-preview-code',handlers={},opens=[],probes=[];let allowed='./src/file.ts';let mount,cleanup,observer,selection=true;
 const panel={isConnected:true,getAttribute:()=> 'session-A',querySelectorAll:()=>[code],contains:e=>e===code||e===native,addEventListener:(n,f)=>handlers[n]=f,removeEventListener:(n,f)=>{if(handlers[n]===f)delete handlers[n];}};
 const tag=new Set();
 function choose(el,s){if(s.startsWith('[data-conversation-content]'))return panel;if(s==='[data-chat-flow-kind="assistant-step"]'||s.startsWith('[data-text-interaction-source]'))return {};if(s.startsWith('code['))return el;return null;}
 const code={textContent:'./src/file.ts:4',childElementCount:0,parentElement:{closest:()=>null},closest(s){return choose(this,s);},matches:()=>false,hasAttribute:k=>tag.has(k),setAttribute:k=>tag.add(k),removeAttribute:k=>tag.delete(k)};
 let clicks=0;const native={title:'src/file.ts',matches:s=>s==='button.G5Nw3G_fileLink.G5Nw3G_fileMention[title]',closest(s){return choose(this,s);},click(){++clicks;fire(this);}};
 class Observer{constructor(cb){observer=this;this.cb=cb;}observe(el){assert.equal(el,panel);}disconnect(){this.done=true;}}
 const register=vm.runInNewContext(src+'\nregisterPathLinks',{MutationObserver:Observer,AbortController,setTimeout:(f)=>setTimeout(f,0),clearTimeout,window:{getSelection:()=>({isCollapsed:selection})}});
 const React={useRef:()=>({current:{closest:()=>panel}}),useEffect:f=>{cleanup=f();},createElement:()=>null};
 register({slots:{inject:(s,cb)=>cb(),register:(o,c)=>{assert.equal(o.name,'conversation.composer.dock');mount=c;}}},React,{open:p=>{opens.push(p);p.onFile?.();},known:()=>undefined,probe:(s,p)=>{probes.push([s,p]);return Promise.resolve(p===allowed);}});
 mount({sessionId:'session-A'});assert.deepEqual(opens,[]);assert.ok(!tag.has(attr),'not linked before probe');
 await new Promise(r=>setTimeout(r,5));assert.deepEqual(probes,[['session-A','./src/file.ts']]);assert.ok(tag.has(attr));
 function fire(el,props={}){let stopped=false;handlers[props.type||'click']({type:'click',button:0,target:el,preventDefault(){},stopPropagation(){stopped=true;},...props});return stopped;}
 assert.ok(fire(code));assert.equal(opens[0].sessionId,'session-A');assert.equal(opens[0].line,4);assert.ok(fire(code,{type:'keydown',key:'Enter'}));assert.equal(fire(code,{metaKey:true}),false);selection=false;assert.equal(fire(code),false);selection=true;
 assert.ok(fire(native));assert.equal(clicks,1);assert.equal(opens.length,3);assert.equal(opens[2].path,'src/file.ts');assert.ok(opens[0].signal.aborted);
 cleanup();assert.equal(observer.done,true);assert.ok(opens[2].signal.aborted);assert.ok(!tag.has(attr));assert.deepEqual(handlers,{});
});
test('a path the session cannot open never becomes a link',async()=>{
 const handlers={},tag=new Set();let cleanup,mount;
 const panel={isConnected:true,getAttribute:()=> 's',querySelectorAll:()=>[code],contains:()=>true,addEventListener:(n,f)=>handlers[n]=f,removeEventListener(){}};
 function choose(el,s){if(s.startsWith('[data-conversation-content]'))return panel;if(s==='[data-chat-flow-kind="assistant-step"]'||s.startsWith('[data-text-interaction-source]'))return {};return null;}
 const code={textContent:'/etc/missing.conf',childElementCount:0,parentElement:{closest:()=>null},closest(s){return choose(this,s);},matches:()=>false,hasAttribute:k=>tag.has(k),setAttribute:k=>tag.add(k),removeAttribute:k=>tag.delete(k)};
 class Observer{observe(){}disconnect(){}}
 const register=vm.runInNewContext(src+'\nregisterPathLinks',{MutationObserver:Observer,AbortController,setTimeout:(f)=>setTimeout(f,0),clearTimeout,window:{getSelection:()=>({isCollapsed:true})}});
 const React={useRef:()=>({current:{closest:()=>panel}}),useEffect:f=>{cleanup=f();},createElement:()=>null};
 let asked=0;register({slots:{inject:(s,cb)=>cb(),register:(o,c)=>{mount=c;}}},React,{open(){},known:()=>undefined,probe:()=>{asked++;return Promise.resolve(false);}});
 mount({sessionId:'s'});await new Promise(r=>setTimeout(r,5));assert.equal(asked,1);assert.equal(tag.size,0);
 let stopped=false;handlers.click({type:'click',button:0,target:{closest:()=>null},preventDefault(){},stopPropagation(){stopped=true;}});assert.equal(stopped,false);cleanup();
});
