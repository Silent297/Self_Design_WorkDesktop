export function mountContextMenu() {
  const node=document.createElement('div');node.className='time-context-menu';node.setAttribute('role','menu');node.hidden=true;document.body.append(node);
  let source=null,run=null,pending=0;
  function close(restore=false) {
    pending++;
    if(node.hidden){source=null;run=null;return;}
    node.hidden=true;node.replaceChildren();run=null;
    const target=source;source=null;if(restore&&target?.isConnected)target.focus({preventScroll:true});
  }
  function open({label,items,x,y,target,onSelect}) {
    close();const token=pending;source=target;run=onSelect;
    // Show on the next frame: scroll events already queued by focus or scrollIntoView are dispatched
    // before this callback, so they cannot dismiss a menu that was not open yet.
    requestAnimationFrame(()=>{
      if(token!==pending)return;
      node.setAttribute('aria-label',label);
      for(const item of items){const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.dataset.menu=item.id;button.textContent=item.label;node.append(button);}
      node.hidden=false;node.style.left='0px';node.style.top='0px';
      const rect=node.getBoundingClientRect(),viewport=document.documentElement;
      node.style.left=`${Math.max(8,Math.min(x,viewport.clientWidth-rect.width-8))}px`;node.style.top=`${Math.max(8,Math.min(y,viewport.clientHeight-rect.height-8))}px`;
      node.querySelector('button')?.focus({preventScroll:true});
    });
  }
  const outside=event=>{if(!node.contains(event.target))close();};
  const key=event=>{
    if(node.hidden)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return;}
    if(event.key==='Tab'){close(true);return;}
    if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
    event.preventDefault();const buttons=[...node.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);
    buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
  };
  node.addEventListener('click',event=>{const button=event.target.closest('[data-menu]');if(!button)return;const action=run;close();action?.(button.dataset.menu);});
  const dismiss=event=>{if(event?.type==='scroll'&&node.contains(event.target))return;close();};
  document.addEventListener('pointerdown',outside,{capture:true});document.addEventListener('keydown',key,{capture:true});
  document.addEventListener('scroll',dismiss,{capture:true});window.addEventListener('resize',dismiss);window.addEventListener('blur',dismiss);
  return {open,close,dispose(){close();node.remove();document.removeEventListener('pointerdown',outside,{capture:true});document.removeEventListener('keydown',key,{capture:true});document.removeEventListener('scroll',dismiss,{capture:true});window.removeEventListener('resize',dismiss);window.removeEventListener('blur',dismiss);}};
}
