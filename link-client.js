// Plain factory-local functions; no imports or page-wide listeners. Candidates become links
// only after a session-scoped probe (through the viewer) says the path can be opened.
function pathPreviewCandidate(text, native = false) {
  if (typeof text !== 'string' || !text || text.length > 4096 || text !== text.trim() || /[\u0000-\u001f\u007f]/u.test(text)) return null;
  // Markup already decodes the native file button title. Never decode it twice.
  const foreign=path=>/^(?:[a-z][a-z\d+.\-]*:|\/\/|\\|#|\?|~(?!\/))/i.test(path) && !/^[a-z]:[\\/]/i.test(path);
  if (native) return foreign(text)?null:{path:text};  // May contain spaces, literal #, etc.
  const suffix=/(?:#L([1-9]\d*)(?:-L[1-9]\d*)?|:([1-9]\d*)(?::[1-9]\d*)?)$/u.exec(text);
  const path=suffix?text.slice(0,suffix.index):text;
  const line=suffix?Number(suffix[1]||suffix[2]):undefined;
  if (line!==undefined && !Number.isSafeInteger(line)) return null;
  if (!path || foreign(path) || /[?*#;|&<>`$"'{}()[\]=@]/u.test(path) || /\s/u.test(path) || /^(?:www\.|localhost(?:[:/]|$))/i.test(path)) return null;
  const bareFile=/^(?:[\p{L}\p{N}_.-]+\.(?:[cm]?[jt]sx?|html?|css|scss|json|jsonl|md|txt|sh|py|go|rs|java|kt|c|cpp|h|hpp|toml|ya?ml|ini|cfg|conf|csv|sql|svg|png|jpe?g|webp|gif|pdf|cer|crt|pem|xml|zip|xlsx?|docx?|pptx?)|\.[\w.-]+|Dockerfile|Makefile|LICENSE|README)$/iu;
  const drive=/^[a-z]:[\\/]/i.test(path);
  if (/:/.test(drive?path.slice(2):path) || (!drive && path.includes('\\')) || path.includes('//')) return null;
  if (!drive && !path.includes('/') && !bareFile.test(path)) return null;
  // Dotted host-like leading components without an explicit path prefix are ambiguous.
  if (/^(?!\.{1,2}\/)[\w-]+(?:\.[\w-]+)+\//.test(path)) return null;
  if (!drive && !/^(?:~\/|[./\p{L}\p{N}_-])/u.test(path)) return null;
  return line===undefined?{path}:{path,line};
}
function registerPathLinks(ctx, React, viewer) {
  const slot='conversation.composer.dock', panelSel='[data-conversation-content][data-conversation-session]';
  const rowSel='[data-chat-flow-kind="assistant-step"]', bodySel='[data-text-interaction-source]:not([data-markdown-variant])';
  // DSH 0.2.2-rc.5's MarkdownFileLink emits a button (not an anchor). Fail closed if its contract changes.
  const nativeSel='button._fileLink_13jw0_59._fileMention_13jw0_92[title]';
  const attr='data-dsh-path-preview-code';
  const blocked='pre,a,button,input,textarea,select,[contenteditable="true"],[role="button"],[role="link"]';
  function Seat({sessionId}) {
    const ref=React.useRef(null);
    React.useEffect(()=>{
      const panel=ref.current?.closest(panelSel);
      if(!sessionId || !panel || panel.getAttribute('data-conversation-session')!==sessionId)return;
      const tagged=new Map(), pending=new Map(), replaying=new WeakSet();let active,live=true;
      const current=()=>live && panel.isConnected && panel.getAttribute('data-conversation-session')===sessionId;
      const inside=el=>el.closest(panelSel)===panel && el.closest(rowSel) && el.closest(bodySel) && !el.closest('[data-chat-group-part="reasoning"],[data-turn-process-inline],pre');
      // Probe only spans the reader can see, after their text has settled for a moment.
      const settle=400;
      const io=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
        for(const e of entries){const job=pending.get(e.target);if(!job)continue;job.visible=e.isIntersecting;schedule(e.target,job);}
      }):null;
      function clear(el){if(!tagged.delete(el))return;el.removeAttribute(attr);el.removeAttribute('role');el.removeAttribute('tabindex');}
      function tag(el,path){if(!tagged.has(el)){el.setAttribute(attr,'');el.setAttribute('role','link');el.tabIndex=0;}tagged.set(el,path);}
      function unpend(el){const job=pending.get(el);if(!job)return;clearTimeout(job.timer);pending.delete(el);io?.unobserve(el);}
      function schedule(el,job){
        clearTimeout(job.timer);job.timer=undefined;
        if(!job.visible)return;
        job.timer=setTimeout(()=>{
          if(pending.get(el)!==job)return;
          pending.delete(el);io?.unobserve(el);
          viewer.probe(sessionId,job.path).then(ok=>{
            if(!current()||!panel.contains(el)||pending.has(el)||!eligible(el))return;
            const now=pathPreviewCandidate(el.textContent);
            if(!now||now.path!==job.path)return;
            if(ok)tag(el,job.path);else clear(el);
          });
        },settle);
      }
      function pend(el,path){
        const job=pending.get(el);
        if(job&&job.path===path)return;
        if(job){job.path=path;schedule(el,job);return;}  // Text changed (streaming): restart the settle timer.
        const next={path,visible:!io,timer:undefined};pending.set(el,next);
        if(io)io.observe(el);else schedule(el,next);
      }
      const eligible=el=>inside(el)&&!el.childElementCount&&!el.parentElement?.closest(blocked)&&(tagged.has(el)||(!el.hasAttribute('role')&&!el.hasAttribute('tabindex')));
      function update(el){
        const target=eligible(el)&&pathPreviewCandidate(el.textContent);
        if(!target){clear(el);unpend(el);return;}
        if(tagged.get(el)===target.path){unpend(el);return;}
        const known=viewer.known(sessionId,target.path);
        if(known===true){unpend(el);tag(el,target.path);return;}
        clear(el);
        if(known===false){unpend(el);return;}
        pend(el,target.path);
      }
      function added(el){
        if(!el?.matches)return;
        if(el.matches('code'))update(el);
        if(el.closest(rowSel)||el.matches(rowSel)||el.querySelector(rowSel))for(const code of el.querySelectorAll('code'))update(code);
      }
      // Initial pass only on settled reply code spans in this *one* conversation. No document scan.
      for(const code of panel.querySelectorAll(`${rowSel} ${bodySel} code`))update(code);
      const observer=new MutationObserver(records=>{
        let detached=false;
        for(const rec of records){
          if(rec.type==='childList'){if(rec.removedNodes.length)detached=true;for(const el of rec.addedNodes)added(el);}
          if(rec.type==='attributes')added(rec.target);
          const nearest=(rec.target.nodeType===1?rec.target:rec.target.parentElement)?.closest('code');if(nearest)update(nearest);
        }
        if(detached){for(const el of [...tagged.keys()])if(!panel.contains(el))clear(el);for(const el of [...pending.keys()])if(!panel.contains(el))unpend(el);}
      });
      observer.observe(panel,{childList:true,subtree:true,attributes:true,characterData:true,attributeFilter:['data-text-interaction-source']});
      function activate(ev){
        if(!current()||ev.defaultPrevented||ev.ctrlKey||ev.altKey||ev.shiftKey||ev.metaKey||ev.isComposing)return;
        if(ev.type==='keydown'?(ev.key!=='Enter'||ev.repeat):ev.button!==0)return;
        const el=ev.target?.closest?.(`code[${attr}],${nativeSel}`);if(!el||replaying.has(el)||!inside(el))return;
        const native=el.matches(nativeSel);if(native && ev.type==='keydown')return; // Browser generates the button click.
        if(!native && !tagged.has(el))return;
        if(window.getSelection()?.isCollapsed===false)return;
        const target=pathPreviewCandidate(native?el.title:el.textContent,native);if(!target)return;
        ev.preventDefault();ev.stopPropagation();active?.abort();active=new AbortController();const signal=active.signal;
        const onFile=native&&!target.path.startsWith('~/')?()=>{
          if(signal.aborted||!current()||!panel.contains(el)||el.title!==target.path)return;
          // Let the native callback handle #Lx (not present in title), context and any image behavior.
          replaying.add(el);try{el.click();}finally{replaying.delete(el);}
        }:undefined;
        void viewer.open({sessionId,...target,signal,onFile});
      }
      panel.addEventListener('click',activate,true);panel.addEventListener('keydown',activate,true);
      return ()=>{live=false;active?.abort();observer.disconnect();io?.disconnect();for(const el of [...pending.keys()])unpend(el);panel.removeEventListener('click',activate,true);panel.removeEventListener('keydown',activate,true);for(const el of [...tagged.keys()])clear(el);};
    },[sessionId]);
    return React.createElement('span',{ref,hidden:true},React.createElement('style',null,`code[${attr}]{cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:.18em}code[${attr}]:hover{text-decoration-style:solid}`));
  }
  ctx.slots.inject(slot,()=>ctx.slots.register({name:slot,id:'path-preview-reply-links'},Seat));
}
