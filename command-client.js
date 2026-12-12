// DSH rc.5 exposes an entire tool.call.toolview, not an inline terminal-text slot.
// Leave that registration alone. Only enhance the primitive's plain CommandText leaves.
function commandLineSegments(texts) {
  const command = texts.join('\n'), ranges = commandPathRanges(command);
  let offset = 0, i = 0;
  return texts.map(text => {
    const start = offset, from = i;
    offset += text.length + 1;
    while (i < ranges.length && ranges[i].start < offset) i++;
    const spans = ranges.slice(from,i).filter(r => r.end <= start + text.length);
    return {command,text,start,spans};
  });
}
function registerCommandLinks(ctx, React, viewer) {
  const slot = 'conversation.composer.dock';
  const panelSel = '[data-conversation-content][data-conversation-session]';
  const terminalSel = '[data-sample="bash"][data-variant="bash"][aria-expanded="true"] + * [data-terminal]';
  const lineSel = 'span[data-command-text]';
  const mark = 'data-dsh-command-path';
  const interactive = 'a,button,input,select,textarea,[role="link"],[role="button"],[contenteditable]:not([contenteditable="false"])';
  function Seat({sessionId}) {
    const ref = React.useRef(null);
    React.useEffect(() => {
      const panel = ref.current?.closest(panelSel);
      if (!sessionId || panel?.getAttribute('data-conversation-session') !== sessionId) return;
      const linesOwned = new Map(), targets = new WeakMap();
      let active, live = true;
      // Seat-local answers, so links do not flicker once the shared cache entry expires.
      const seen = new Map(), waiting = new Map(), ready = new Set();
      let frame = null;
      function flush() {
        frame = null;
        for (const term of ready) update(term);
        ready.clear();
      }
      function check(path,term) {
        const subscribers = waiting.get(path);
        if (subscribers) { subscribers.add(term); return; }
        waiting.set(path,new Set([term]));
        viewer.probe(sessionId,path).then(ok => {
          if (!live) return;
          const terms = waiting.get(path);
          waiting.delete(path);
          if (ok === undefined) return;
          seen.set(path,ok);
          if (!ok) return; // Plain text needs no redraw.
          for (const t of terms) ready.add(t);
          if (frame === null) frame = requestAnimationFrame(flush);
        });
      }
      const known = path => seen.has(path) ? seen.get(path) : viewer.known(sessionId,path);
      const current = () => live && panel.isConnected && panel.getAttribute('data-conversation-session') === sessionId;
      const eligible = term => current() && term.matches(terminalSel) && term.closest(panelSel) === panel;
      // Unwrap only our own children. Never flatten native links or discard React updates.
      function release(line) {
        for (const el of linesOwned.get(line)?.links || []) {
          targets.delete(el);
          if (el.parentNode === line) el.replaceWith(...el.childNodes);
        }
        linesOwned.delete(line);
      }
      function update(term) {
        if (!eligible(term)) return;
        const lines = Array.from(term.querySelectorAll(lineSel));
        const segments = commandLineSegments(lines.map(line => line.textContent));
        for (const [index,line] of lines.entries()) {
          const {command,text,start,spans:all} = segments[index];
          // Only paths a probe has confirmed get a link; the rest wait for their answer.
          const spans = all.filter(r => known(r.path) === true);
          for (const r of all) if (known(r.path) === undefined) check(r.path,term);
          const key = spans.map(r => r.start + ':' + r.path).join('\n');
          const old = linesOwned.get(line);
          if (old && old.command === command && old.start === start && old.key === key && !line.closest(interactive) &&
              line.children.length === old.links.length && old.links.every(el => el.parentNode === line && el.textContent === targets.get(el)?.path)) continue;
          if (old) release(line);
          if (!spans.length || line.childElementCount || line.closest(interactive)) continue;
          const doc = line.ownerDocument, frag = doc.createDocumentFragment(), links = [];
          let at = 0;
          for (const r of spans) {
            frag.append(text.slice(at,r.start-start));
            const el = doc.createElement('span');
            el.setAttribute(mark,''); el.setAttribute('role','link'); el.tabIndex = 0;
            el.textContent = text.slice(r.start-start,r.end-start);
            targets.set(el,{path:r.path,term,line}); links.push(el); frag.append(el); at = r.end-start;
          }
          frag.append(text.slice(at)); line.replaceChildren(frag);
          linesOwned.set(line,{links,command,start,key});
        }
      }
      for (const term of panel.querySelectorAll(terminalSel)) update(term);
      const observer = new MutationObserver(records => {
        const dirty = new Set(); let removed = false;
        for (const rec of records) {
          const target = rec.target.nodeType === 1 ? rec.target : rec.target.parentElement;
          const line = target?.closest(lineSel);
          if (line) dirty.add(line.closest('[data-terminal]'));
          if (rec.type !== 'childList') continue;
          removed ||= rec.removedNodes.length > 0;
          for (const el of rec.addedNodes) {
            if (el.nodeType !== 1) continue;
            if (el.matches('[data-terminal]')) dirty.add(el);
            for (const term of el.querySelectorAll('[data-terminal]')) dirty.add(term);
            if (el.matches(lineSel) || el.querySelector(lineSel)) dirty.add(el.closest('[data-terminal]'));
          }
          if (rec.removedNodes.length && target?.closest('[data-terminal]') && Array.from(rec.removedNodes).some(el => el.nodeType === 1 && (el.matches(lineSel) || el.querySelector(lineSel)))) dirty.add(target.closest('[data-terminal]'));
        }
        if (removed) for (const line of linesOwned.keys()) if (!panel.contains(line)) release(line);
        for (const term of dirty) if (term) update(term);
      });
      observer.observe(panel,{childList:true,subtree:true,characterData:true});
      function activate(ev) {
        if (ev.defaultPrevented || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.metaKey || ev.isComposing) return;
        if (ev.type === 'keydown' ? ev.key !== 'Enter' || ev.repeat : ev.button !== 0) return;
        const el = ev.target?.closest?.(`[${mark}]`), rec = targets.get(el);
        if (!rec || !eligible(rec.term) || !rec.term.contains(el) || el.parentElement !== rec.line || rec.line.closest(interactive)) return;
        if (el.textContent !== rec.path || panel.ownerDocument.getSelection()?.isCollapsed === false) return;
        ev.preventDefault(); ev.stopPropagation(); active?.abort(); active = new AbortController();
        void viewer.open({sessionId,path:rec.path,signal:active.signal});
      }
      panel.addEventListener('click',activate); panel.addEventListener('keydown',activate);
      return () => {
        live = false; observer.disconnect(); active?.abort(); panel.removeEventListener('click',activate); panel.removeEventListener('keydown',activate);
        if (frame !== null) cancelAnimationFrame(frame);
        ready.clear(); waiting.clear();
        for (const line of linesOwned.keys()) release(line);
      };
    },[sessionId]);
    return React.createElement('span',{hidden:true,ref},React.createElement('style',null,`[${mark}]{cursor:pointer;text-decoration:underline dotted;text-underline-offset:.18em}[${mark}]:hover,[${mark}]:focus-visible{text-decoration-style:solid}`));
  }
  ctx.slots.inject(slot,() => ctx.slots.register({name:slot,id:'path-preview-command-links'},Seat));
}
