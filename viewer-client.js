// Bundle inside the Client factory. No Host filesystem, shell, native OS open or mutations.
function createPathViewer(ctx, React) {
  const h = React.createElement;
  const ns = 'dshPathViewer', kind = 'dsh-path-directory', id = 'dsh-plugin-path-preview/directory';
  const side = ctx.sidebarRight, files = ctx.remote.workspaceFiles;
  let homePicker;
  ctx.inject(['remote.directoryPicker'],scope=>{homePicker=scope.remote.directoryPicker;scope.effect(()=>()=>{homePicker=undefined;});});
  const text = {
    zh: {title:'路径预览',root:'工作区文件',up:'上一级',idle:'点击会话中的路径以查看。',empty:'空目录',cut:'仅显示服务器返回的前一部分条目。',missing:'路径不存在或不再可用。',bad:'路径格式不受支持。',home:'当前连接不支持解析 ~，请使用绝对路径。',outside:'目录不在此会话的工作区内。请在以该目录或其上级目录为工作区的会话中打开。',denied:'当前会话没有读取权限，或文件服务不可用。',other:'不支持预览这种文件类型。',directory:'目录',file:'文件',retry:'重试'},
    en: {title:'Path preview',root:'Workspace files',up:'Parent directory',idle:'Select a path in the conversation.',empty:'Empty directory',cut:'The server returned a truncated listing.',missing:'The path does not exist or is no longer available.',bad:'Unsupported path.',home:'This connection cannot resolve ~. Use an absolute path.',outside:'This directory is outside the session workspace. Open it in a session rooted here or in a parent directory.',denied:'Access denied or file service unavailable in this session.',other:'This file type cannot be previewed.',directory:'Directory',file:'File',retry:'Retry'}
  };
  const t = ctx.locale.bind(ns);
  ctx.effect(()=>ctx.locale.register(ns,text));
  let state=null, controller=null, disposed=false;
  const listeners=new Set();
  const subscribe=fn=>{listeners.add(fn);return ()=>listeners.delete(fn);};
  const publish=next=>{state=next; for(const fn of listeners)fn();};
  const reset=()=>{controller?.abort();controller=null;publish(null);};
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
  async function open(request){
    const {sessionId,path:raw,line,signal,onFile}=request;
    if(disposed || signal?.aborted || !sessionId || side.mounted.getSnapshot()!==sessionId)return false;
    controller?.abort(); const run=controller=new AbortController();
    const abort=()=>run.abort(); signal?.addEventListener('abort',abort,{once:true});
    const current=()=>!disposed && !run.signal.aborted && controller===run && side.mounted.getSnapshot()===sessionId;
    let stage='path';
    const error=(key,code)=>{const detail=typeof code==='string' && /^[\w./-]{1,80}$/.test(code)?`: ${code}`:'';if(current())reveal({sessionId,path:raw,error:key,diagnostic:stage+detail});return false;};
    try{
      if(typeof raw!=='string' || !raw || /[\u0000-\u001f\u007f]/.test(raw)|| (/^[a-z][a-z0-9+.-]*:/i.test(raw)&&!/^\w:[\\/]/.test(raw)))return error('bad');
      let path=raw;
      if(path.startsWith('~')){
        if(!/^~(?:\/|$)/.test(path))return error('bad');
        stage='directoryPicker.list';
        const picker=homePicker;
        if(!picker?.list)return error('home');
        let result;try{result=await picker.list(undefined,run.signal);}catch{return error('home');}
        if(!current())return false;
        const home=result?.ok && result.value?.home;
        if(typeof home!=='string'||!/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(home))return error('home');
        path=path==='~'?home:home.replace(/[\\/]$/,'')+'/'+path.slice(2);
      }
      // Directory-shaped paths can be listed without treating a file-stat error as type information.
      const tryDirectory=raw.endsWith('/') || (raw.startsWith('~/') && !path.split('/').pop().includes('.'));
      if(tryDirectory){
        stage='workspaceFiles.list';const first=await files.list(sessionId,path,run.signal);
        if(!current())return false;
        if(first.ok){reveal({sessionId,path,listing:first.value});return true;}
        if(codeOf(first)!=='workspace-file/not-directory')return error(errKey(codeOf(first)),codeOf(first));
      }
      stage='workspaceFiles.stat';const meta=await files.stat(sessionId,path,run.signal);
      if(!current())return false;
      if(meta.ok){
        if(typeof onFile==='function' && !raw.startsWith('~')){onFile();return true;}
        side.openResource(fileAddress(sessionId,meta.value.absolutePath),{destination:'sidebar',...(Number.isSafeInteger(line)&&line>0?{params:{line}}:{})});return true;
      }
      if(codeOf(meta)!=='workspace-file/not-regular-file')return error(errKey(codeOf(meta)),codeOf(meta));
      stage='workspaceFiles.list';const listing=await files.list(sessionId,path,run.signal);
      if(!current())return false;
      if(!listing.ok)return error(errKey(codeOf(listing)),codeOf(listing));
      reveal({sessionId,path,listing:listing.value});return true;
    }catch(e){return error(stage==='directoryPicker.list'?'home':'denied',e?.code||e?.name);}
    finally{signal?.removeEventListener('abort',abort);if(controller===run)controller=null;}
  }
  function Body({sessionId,t}){
    const snap=React.useSyncExternalStore(subscribe,()=>state);
    if(!snap||snap.sessionId!==sessionId)return h('p',null,t('idle'));
    const {path,error,listing}=snap;
    const button=(label,go,disabled=false)=>h('button',{type:'button',onClick:go,disabled},label);
    const browse=p=>open({sessionId,path:p});
    const css='.dsh-path-view{box-sizing:border-box;height:100%;overflow:auto;padding:12px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}.dsh-path-view button{background:transparent;border:0;border-radius:4px;color:inherit;font:inherit;text-align:start;padding:6px;cursor:pointer}.dsh-path-view button:hover{background:var(--dsw-alias-interactive-bg-hover)}.dsh-path-view ul{list-style:none;padding:0}.dsh-path-view li button{width:100%}.dsh-path-view small{color:var(--dsw-alias-label-secondary);margin-inline-start:.7em}';
    return h('section',{className:'dsh-path-view','aria-label':t('title')},h('style',null,css),h('strong',null,path),
      error?h('div',null,h('p',{role:'status'},t(error),' · ',h('code',null,snap.diagnostic)),button(t('retry'),()=>browse(path))):h('div',null,
        h('nav',null,button(t('root'),()=>browse('.'),!listing.path),button('↑ '+t('up'),()=>browse(listing.path.split('/').slice(0,-1).join('/')||'.'),!listing.path)),
        !listing.entries.length?h('p',null,t('empty')):h('ul',null,listing.entries.map(e=>{
          const dir=e.type==='directory',valid=e.type!=='other' && !/[/\\\u0000]/.test(e.name) && e.name!=='.' && e.name!=='..';
          return h('li',{key:e.name},h('button',{type:'button',disabled:!valid,onClick:()=>browse(listing.path?listing.path+'/'+e.name:'./'+e.name)},dir?'▸ ':'',e.name,h('small',null,t(dir?'directory':e.type==='file'?'file':'other'))));
        })),listing.truncated?h('p',null,t('cut')):null));
  }
  ctx.effect(()=>ctx.sidebarRightTabs.register({id,kind,title:()=>t('title')}));
  const slot='sidebar.right.pane.tab';
  ctx.effect(()=>ctx.slots.inject(slot,()=>ctx.slots.register({name:slot,key:id,locale:ns},Body)));
  return {open};
}
