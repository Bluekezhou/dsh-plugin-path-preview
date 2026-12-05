// Bundle inside the Client factory. No Host filesystem, shell, native OS open or mutations.
function createPathViewer(ctx, React) {
  const h = React.createElement;
  const ns = 'dshPathViewer', kind = 'dsh-path-directory', id = 'dsh-plugin-path-preview/directory';
  const side = ctx.sidebarRight, files = ctx.remote.workspaceFiles;
  let homePicker;
  ctx.inject(['remote.directoryPicker'],scope=>{homePicker=scope.remote.directoryPicker;scope.effect(()=>()=>{homePicker=undefined;});});
  const text = {
    zh: {title:'路径预览',root:'在「文件」中打开工作区',up:'上一级',idle:'点击会话中的路径以查看。',empty:'空目录',cut:'仅显示服务器返回的前一部分条目。',missing:'路径不存在或不再可用。',bad:'路径格式不受支持。',home:'当前连接不支持解析 ~，请使用绝对路径。',outside:'目录不在此会话的工作区内。请在以该目录或其上级目录为工作区的会话中打开。',denied:'当前会话没有读取权限，或文件服务不可用。',other:'不支持预览这种文件类型。',directory:'目录',file:'文件',retry:'重试',reload:'重新读取',noTree:'文件插件未启用，无法显示目录树。'},
    en: {title:'Path preview',root:'Open the workspace in Files',up:'Parent directory',idle:'Select a path in the conversation.',empty:'Empty directory',cut:'The server returned a truncated listing.',missing:'The path does not exist or is no longer available.',bad:'Unsupported path.',home:'This connection cannot resolve ~. Use an absolute path.',outside:'This directory is outside the session workspace. Open it in a session rooted here or in a parent directory.',denied:'Access denied or file service unavailable in this session.',other:'This file type cannot be previewed.',directory:'Directory',file:'File',retry:'Retry',reload:'Reload',noTree:'The Files plugin is not enabled, so the tree cannot be drawn.'}
  };
  const t = ctx.locale.bind(ns);
  ctx.effect(()=>ctx.locale.register(ns,text));
  let state=null, controller=null, disposed=false;
  const listeners=new Set();
  const subscribe=fn=>{listeners.add(fn);return ()=>listeners.delete(fn);};
  const publish=next=>{state=next; for(const fn of listeners)fn();};
  const reset=()=>{controller?.abort();controller=null;probes.clear();publish(null);};
  ctx.effect(()=>{const off=side.mounted.subscribe(reset);return ()=>{disposed=true;off();reset();listeners.clear();};});
  const fileAddress=(sessionId,path)=>{
    const esc=s=>encodeURIComponent(s).replace(/%3A/gi,':');
    return 'dsh-resource://file/session/'+esc(sessionId)+'/'+path.replace(/\\/g,'/').replace(/^(?:\.\/)+/,'').split('/').map(esc).join('/');
  };
  function reveal(next){
    publish(next); const tab=side.tabsIn(next.sessionId).find(x=>x.kind===kind);
    side.openTab(kind,tab?{replaceTab:tab.id}:undefined);
  }
  const codeOf=r=>r?.error?.code;
  const errKey=code=>code==='workspace-file/outside-workspace'?'outside':code==='workspace-file/not-found'?'missing':code==='workspace-file/not-directory'?'other':'denied';
  // Shared by clicks and link probes. Returns null when `live()` turns false mid-way.
  async function resolve(sessionId,raw,signal,live){
    let stage='path';
    const fail=(error,code)=>({error,code,stage});
    try{
      if(typeof raw!=='string' || !raw || /[\u0000-\u001f\u007f]/.test(raw)|| (/^[a-z][a-z0-9+.-]*:/i.test(raw)&&!/^\w:[\\/]/.test(raw)))return fail('bad');
      let path=raw;
      if(path.startsWith('~')){
        if(!/^~(?:\/|$)/.test(path))return fail('bad');
        stage='directoryPicker.list';
        const picker=homePicker;
        if(!picker?.list)return fail('home');
        let result;try{result=await picker.list(undefined,signal);}catch{return fail('home');}
        if(!live())return null;
        const home=result?.ok && result.value?.home;
        if(typeof home!=='string'||!/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(home))return fail('home');
        path=path==='~'?home:home.replace(/[\\/]$/,'')+'/'+path.slice(2);
      }
      // Directory-shaped paths can be listed without treating a file-stat error as type information.
      const tryDirectory=raw.endsWith('/') || (raw.startsWith('~/') && !path.split('/').pop().includes('.'));
      if(tryDirectory){
        stage='workspaceFiles.list';const first=await files.list(sessionId,path,signal);
        if(!live())return null;
        if(first.ok)return {kind:'directory',path,listing:first.value};
        if(codeOf(first)!=='workspace-file/not-directory')return fail(errKey(codeOf(first)),codeOf(first));
      }
      stage='workspaceFiles.stat';const meta=await files.stat(sessionId,path,signal);
      if(!live())return null;
      if(meta.ok)return {kind:'file',path,meta:meta.value};
      if(codeOf(meta)!=='workspace-file/not-regular-file')return fail(errKey(codeOf(meta)),codeOf(meta));
      stage='workspaceFiles.list';const listing=await files.list(sessionId,path,signal);
      if(!live())return null;
      if(!listing.ok)return fail(errKey(codeOf(listing)),codeOf(listing));
      return {kind:'directory',path,listing:listing.value};
    }catch(e){return fail(stage==='directoryPicker.list'?'home':'denied',e?.code||e?.name);}
  }
  async function open(request){
    const {sessionId,path:raw,line,signal,onFile}=request;
    if(disposed || signal?.aborted || !sessionId || side.mounted.getSnapshot()!==sessionId)return false;
    controller?.abort(); const run=controller=new AbortController();
    const abort=()=>run.abort(); signal?.addEventListener('abort',abort,{once:true});
    const current=()=>!disposed && !run.signal.aborted && controller===run && side.mounted.getSnapshot()===sessionId;
    try{
      const found=await resolve(sessionId,raw,run.signal,current);
      if(!found||!current())return false;
      probes.remember(sessionId,raw,!found.error);
      if(found.error){
        const detail=typeof found.code==='string' && /^[\w./-]{1,80}$/.test(found.code)?`: ${found.code}`:'';
        reveal({sessionId,path:raw,error:found.error,diagnostic:found.stage+detail});return false;
      }
      if(found.kind==='directory'){reveal({sessionId,path:found.path,listing:found.listing,levels:{'':{entries:found.listing.entries,truncated:!!found.listing.truncated}},expanded:[]});return true;}
      if(typeof onFile==='function' && !raw.startsWith('~')){onFile();return true;}
      side.openResource(fileAddress(sessionId,found.meta.absolutePath),{destination:'sidebar',...(Number.isSafeInteger(line)&&line>0?{params:{line}}:{})});return true;
    }finally{signal?.removeEventListener('abort',abort);if(controller===run)controller=null;}
  }
  // Link probes: decide whether a path deserves a link before drawing one.
  // Bounded concurrency, per-session cache with a TTL, cleared with the mounted session.
  const probes=(()=>{
    const ttl=60000,limit=4,cache=new Map(),queue=[];let running=0,gen=new AbortController();
    const key=(s,p)=>s+'\u0000'+p;
    const pump=()=>{
      while(running<limit && queue.length){
        const job=queue.shift();running++;
        const signal=gen.signal;
        resolve(job.sessionId,job.path,signal,()=>!disposed&&!signal.aborted)
          .then(found=>signal.aborted||!found?undefined:!found.error,()=>signal.aborted?undefined:false)
          .then(ok=>{
            running--;
            const entry=cache.get(job.key);
            if(ok===undefined){if(entry?.job===job)cache.delete(job.key);job.done(undefined);}
            else{if(entry?.job===job)cache.set(job.key,{ok,at:Date.now()});job.done(ok);}
            pump();
          });
      }
    };
    return {
      check(sessionId,path){
        if(disposed||!sessionId||typeof path!=='string'||!path)return Promise.resolve(false);
        const k=key(sessionId,path),hit=cache.get(k);
        if(hit?.job)return hit.job.promise;
        if(hit && Date.now()-hit.at<ttl)return Promise.resolve(hit.ok);
        let done;const promise=new Promise(r=>done=r);
        const job={key:k,sessionId,path,promise,done};
        cache.set(k,{job});queue.push(job);pump();return promise;
      },
      peek(sessionId,path){const hit=cache.get(key(sessionId,path));return hit&&!hit.job&&Date.now()-hit.at<ttl?hit.ok:undefined;},
      remember(sessionId,path,ok){if(typeof path==='string'&&!cache.get(key(sessionId,path))?.job)cache.set(key(sessionId,path),{ok,at:Date.now()});},
      clear(){gen.abort();gen=new AbortController();for(const job of queue)job.done(undefined);queue.length=0;cache.clear();}
    };
  })();
  // Native look: DSH's own primitives and the Files page's tree Factory. Every piece falls back when absent.
  let ui={};try{ui=require('@deepseek-ai/dsh-client-ui-primitives')||{};}catch{ui={};}
  const icon=(name,props)=>typeof ui[name]==='function'||typeof ui[name]==='object'?h(ui[name],props):null;
  const tip=(label,child)=>ui.Tooltip?h(ui.Tooltip,{label,side:'bottom',delayMs:500},child):child;
  const isAbs=p=>/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(p);
  const trim=p=>p.length>1&&!/^[A-Za-z]:[\\/]$/.test(p)?p.replace(/[\\/]+$/,''):p;
  const join=(a,b)=>!b?a:(a==='/'?'/'+b:a.replace(/[\\/]+$/,'')+'/'+b);
  // A listing level per directory below the shown root, keyed relative to it ('' is the root).
  const same=(a,b)=>a&&b&&!a.error&&!b.error&&a.sessionId===b.sessionId&&a.path===b.path;
  function setLevel(owner,key,level){if(same(state,owner))publish({...state,levels:{...state.levels,[key]:level}});}
  async function listLevel(key){
    const owner=state;if(!owner||owner.error)return;
    const prev=owner.levels[key];
    if(!prev?.entries)setLevel(owner,key,{loading:true});
    let r;try{r=await files.list(owner.sessionId,join(owner.path,key));}catch(e){r={ok:false,error:{code:e?.code||e?.name}};}
    setLevel(owner,key,r?.ok?{entries:r.value.entries,truncated:!!r.value.truncated}:{entries:prev?.entries,failure:errKey(codeOf(r))});
  }
  function toggle(key,expand){
    const snap=state;if(!snap||snap.error)return;
    const expanded=expand?[...snap.expanded.filter(k=>k!==key),key]:snap.expanded.filter(k=>k!==key);
    publish({...snap,expanded});
    if(expand)void listLevel(key);
  }
  function refresh(){const snap=state;if(!snap||snap.error)return;for(const key of ['',...snap.expanded])void listLevel(key);}
  const sheet='.dsh-pv-page{display:flex;flex:1 1 auto;flex-direction:column;min-width:0;height:100%;min-height:0;color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:1.5}'+
    '.dsh-pv-header{display:flex;flex:0 0 auto;gap:4px;align-items:center;box-sizing:border-box;height:38px;padding:0 6px 0 16px;border-bottom:.5px solid var(--dsw-alias-border-l3)}'+
    '.dsh-pv-path{flex:1 1 auto;min-width:0;margin-right:12px}.dsh-pv-plain{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;direction:rtl;text-align:left}'+
    '.dsh-pv-tool{display:inline-flex;flex:none;align-items:center;justify-content:center;width:28px;height:28px;padding:6px;color:var(--dsw-alias-label-secondary);line-height:1;background:transparent;border:none;border-radius:var(--dsw-radius-sm);cursor:pointer}'+
    '.dsh-pv-tool svg{width:15px;height:15px}.dsh-pv-tool:disabled{opacity:.4;cursor:default}'+
    '@media (hover:hover){.dsh-pv-tool:not(:disabled):hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}}'+
    '.dsh-pv-body{flex:1 1 auto;min-height:0;margin-right:2px;padding:8px 0 8px 8px;overflow:auto;scrollbar-gutter:stable}'+
    '.dsh-pv-status{display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:12px 10px}'+
    '.dsh-pv-line{margin:0;color:var(--dsw-alias-label-secondary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:1.6;overflow-wrap:anywhere}'+
    '.dsh-pv-note{margin:0;padding:3px 10px;color:var(--dsw-alias-label-tertiary);font-size:12px}'+
    '.dsh-pv-retry{padding:2px 8px;color:var(--dsw-alias-label-primary);font:inherit;background:transparent;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);cursor:pointer}';
  const TREE_OPTIONS={fallback:null};
  function Body(props){
    const {sessionId,t:tr,renderFactorySlot,useSessions,useContextMenu}=props;
    const snap=React.useSyncExternalStore(subscribe,()=>state);
    const cwd=typeof useSessions==='function'?useSessions(x=>x?.byId?.[sessionId]?.cwd):undefined;
    const menu=typeof useContextMenu==='function'?useContextMenu():undefined;
    const mine=snap&&snap.sessionId===sessionId?snap:null;
    // Absolute root for display, the context menu and file addresses; relative inputs resolve against the workspace.
    const abs=!mine?undefined:trim(isAbs(mine.path)?mine.path:cwd===undefined?mine.path:join(cwd,mine.listing?.path??mine.path.replace(/^\.\/?/,'')));
    const view=React.useMemo(()=>{
      if(!mine||mine.error)return undefined;
      const entries=[],directories={};
      for(const [key,level] of Object.entries(mine.levels)){
        if(key!==''&&!mine.expanded.includes(key))continue;
        for(const e of level.entries||[]){
          if(!e||typeof e.name!=='string'||!e.name||/[/\\\u0000]/.test(e.name)||e.name==='.'||e.name==='..')continue;
          entries.push({path:key?key+'/'+e.name:e.name,name:e.name,meta:{kind:e.type==='directory'?'directory':e.type==='file'?'file':'other',hidden:e.name.startsWith('.')}});
        }
        if(level.loading)directories[key]={loading:true};
        else if(level.failure)directories[key]={failure:tr(level.failure)};
        else if(level.truncated)directories[key]={truncated:true};
      }
      const full=key=>join(abs,key);
      const address=key=>{
        const p=full(key).replace(/\\/g,'/'),root=cwd?.replace(/\\/g,'/').replace(/\/+$/,'');
        return fileAddress(sessionId,root&&p.startsWith(root+'/')?p.slice(root.length+1):p);
      };
      return {root:'',entries,expanded:mine.expanded,directories,
        onToggle:(entry,expand)=>toggle(entry.path,expand),
        onOpen:entry=>side.openResource(address(entry.path),{destination:'sidebar'}),
        canOpen:typeof ctx.sidebarRightTabs.candidates==='function'?entry=>ctx.sidebarRightTabs.candidates(address(entry.path)).length>0:undefined,
        rowTriggerProps:menu?.getTriggerProps?(entry,kind)=>menu.getTriggerProps({kind,value:{sessionId,path:full(entry.path)}}):undefined};
    },[mine,abs,cwd,sessionId,menu]);
    if(!mine)return h('div',{className:'dsh-pv-page'},h('style',null,sheet),h('div',{className:'dsh-pv-status'},h('p',{className:'dsh-pv-line'},tr('idle'))));
    const browse=p=>open({sessionId,path:p});
    const parent=abs&&isAbs(abs)&&abs!=='/'&&!/^[A-Za-z]:[\\/]?$/.test(abs)?(abs.replace(/[\\/][^\\/]*$/,'')||'/'):undefined;
    const tool=(label,go,glyph,fallback,disabled=false)=>tip(label,h('button',{type:'button',className:'dsh-pv-tool','aria-label':label,disabled,onClick:go},glyph||fallback));
    const shown=abs||mine.path;
    const pathLabel=ui.PathLabel?h(ui.PathLabel,{path:shown,className:'dsh-pv-path',...(menu?.getTriggerProps&&!mine.error?menu.getTriggerProps({kind:'directory',value:{sessionId,path:shown}}):{})}):h('span',{className:'dsh-pv-path dsh-pv-plain',title:shown},shown);
    const header=h('div',{className:'dsh-pv-header'},pathLabel,
      tool(tr('up'),()=>parent&&browse(parent),icon('IconChevronUpOutlineRegular'),'↑',!parent),
      tool(tr('reload'),()=>mine.error?browse(mine.path):refresh(),icon('IconRefreshOutlineRegular'),'⟳'),
      tool(tr('root'),()=>side.openTab('files'),icon('IconFolderOpenOutlineRegular'),'▤'));
    let content;
    if(mine.error)content=h('div',{className:'dsh-pv-status'},h('p',{className:'dsh-pv-line',role:'status'},tr(mine.error)),h('p',{className:'dsh-pv-note'},h('code',null,mine.diagnostic)),h('button',{type:'button',className:'dsh-pv-retry',onClick:()=>browse(mine.path)},tr('retry')));
    else content=typeof renderFactorySlot==='function'?renderFactorySlot('sidebar.files.tree',view,TREE_OPTIONS):null;
    if(!mine.error&&!content)content=h('div',{className:'dsh-pv-status'},h('p',{className:'dsh-pv-line'},tr('noTree')));
    return h('div',{className:'dsh-pv-page','aria-label':tr('title')},h('style',null,sheet),header,h('div',{className:'dsh-pv-body'},content));
  }
  function Title({useTabInfo}){
    const info=typeof useTabInfo==='function'?useTabInfo():undefined;
    return h(React.Fragment,null,icon('FileTypeIcon',{kind:'folder',size:16,style:{flex:'none'}}),info?.tab?.title??t('title'));
  }
  ctx.effect(()=>ctx.slots.inject('sidebar.right.pane.tab.title',()=>ctx.slots.register({name:'sidebar.right.pane.tab.title',key:id},Title)));
  ctx.effect(()=>ctx.sidebarRightTabs.register({id,kind,title:()=>t('title')}));
  const slot='sidebar.right.pane.tab';
  ctx.effect(()=>ctx.slots.inject(slot,()=>ctx.slots.register({name:slot,key:id,locale:ns},Body)));
  return {open,probe:(sessionId,path)=>probes.check(sessionId,path),known:(sessionId,path)=>probes.peek(sessionId,path)};
}
