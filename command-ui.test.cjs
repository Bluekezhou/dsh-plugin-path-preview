const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = ['command-paths.js','command-client.js'].map(name => fs.readFileSync(path.join(__dirname,name),'utf8')).join('\n');
const segments = vm.runInNewContext(source + '\ncommandLineSegments');
const display = lines => Array.from(segments(lines),({text,start,spans}) => Array.from(spans,r => text.slice(r.start-start,r.end-start)));
test('multi-line shell context is preserved across TerminalBlock prompt leaves', () => {
  assert.deepEqual(display(['cat /tmp/visible <<EOF','/tmp/not-a-command','EOF']),[['/tmp/visible'],[],[]]);
  assert.deepEqual(display([`echo 'one`,'/tmp/not-a-command',`two'; cat /tmp/ok`]),[[],[],['/tmp/ok']]);
});
test('line offsets remain UTF-16 and preserve literal quoted path displays', () => {
  assert.deepEqual(display(['echo 🚀','','cat "/tmp/日报 1.log" >/tmp/output']),[[],[],['/tmp/日报 1.log','/tmp/output']]);
});
test('command paths are wrapped only after the probe confirms them',async()=>{
 // Minimal element model: childNodes holds strings and fake spans.
 const text=n=>typeof n==='string'?n:n.childNodes.map(text).join('');
 const doc={createDocumentFragment:()=>({frag:true,childNodes:[],append(...x){this.childNodes.push(...x);}}),
  createElement:()=>{const el={childNodes:[],attrs:{},setAttribute(k,v){this.attrs[k]=v;},get textContent(){return text(this);},set textContent(v){this.childNodes=[v];},closest:()=>null,replaceWith(...x){const i=this.parentNode.childNodes.indexOf(this);this.parentNode.childNodes.splice(i,1,...x);this.parentNode=null;}};return el;}};
 const line={ownerDocument:doc,childNodes:['cat /tmp/ok /tmp/gone'],get textContent(){return text(this);},get children(){return this.childNodes.filter(n=>typeof n!=='string');},get childElementCount(){return this.children.length;},closest:()=>null,
  replaceChildren(frag){this.childNodes=frag.childNodes;for(const n of this.childNodes)if(typeof n!=='string')n.parentNode=this;}};
 const other=Object.create(null,Object.getOwnPropertyDescriptors(line));other.childNodes=['cat /tmp/ok /tmp/more'];
 let panel,reads=0;const terminal=l=>({matches:()=>true,closest:()=>panel,querySelectorAll:()=>{reads++;return [l];}});
 const terms=[terminal(line),terminal(other)],frames=[];
 panel={isConnected:true,getAttribute:()=> 's',querySelectorAll:()=>terms,addEventListener(){},removeEventListener(){},contains:()=>true};
 const register=vm.runInNewContext(source+'\nregisterCommandLinks',{requestAnimationFrame:f=>frames.push(f),MutationObserver:class{observe(){}disconnect(){}}});
 let mount,cleanup;const asked=[];
 register({slots:{inject:(_,cb)=>cb(),register:(_,c)=>mount=c}},{useRef:()=>({current:{closest:()=>panel}}),useEffect:f=>{cleanup=f();},createElement:()=>null},
  {open(){},known:()=>undefined,probe:(_,p)=>{asked.push(p);return Promise.resolve(p!=='/tmp/gone');}});
 mount({sessionId:'s'});assert.deepEqual(asked,['/tmp/ok','/tmp/gone','/tmp/more']);assert.equal(line.childElementCount,0,'nothing linked before answers');
 await Promise.resolve();
 assert.equal(frames.length,1);assert.equal(reads,2);frames.shift()();
 assert.equal(reads,4,'each card refreshed just once');
 assert.deepEqual(other.children.map(n=>n.textContent),['/tmp/ok','/tmp/more']);
 assert.deepEqual(line.children.map(n=>n.textContent),['/tmp/ok']);assert.equal(line.textContent,'cat /tmp/ok /tmp/gone');
 cleanup();assert.equal(line.childElementCount,0);assert.equal(line.textContent,'cat /tmp/ok /tmp/gone');
});
