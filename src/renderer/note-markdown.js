import MarkdownIt from 'markdown-it';
export function noteMarkdown(){
 const md=new MarkdownIt({html:false,linkify:false});
 md.inline.ruler.before('link','workdesk-wiki',(state,silent)=>{
  if(state.linkLevel>0)return false;
  const start=state.pos,image=state.src.startsWith('![[',start),prefix=image?3:2;
  if(!image&&!state.src.startsWith('[[',start))return false;
  const end=state.src.indexOf(']]',start+prefix);if(end<0||end-start>2048)return false;
  const inside=state.src.slice(start+prefix,end);if(inside.includes('\n')||inside.includes('[['))return false;
  const divider=inside.indexOf('|'),target=divider<0?inside:inside.slice(0,divider),label=divider<0?target:inside.slice(divider+1);
  if(!silent){const token=state.push('workdesk-wiki','',0);token.meta={target,label,image};}state.pos=end+2;return true;
 });
 const escape=value=>md.utils.escapeHtml(value||'');
 const attrs=(target,kind)=>`data-note-target="${escape(target)}" data-note-kind="${kind}"`;
 md.renderer.rules['workdesk-wiki']=(tokens,index)=>{const t=tokens[index].meta;return t.image?`<span class="note-resource" ${attrs(t.target,'wiki')}>图片：${escape(t.label)}（等待预览）</span>`:`<button type="button" class="note-link" ${attrs(t.target,'wiki')}>${escape(t.label)}</button>`;};
 md.renderer.rules.image=(tokens,index)=>{const token=tokens[index];return `<span class="note-resource" ${attrs(token.attrGet('src'),'markdown')}>图片：${escape(token.content)}（等待预览）</span>`;};
 md.renderer.rules.link_open=(tokens,index)=>`<span role="link" tabindex="0" class="note-link" ${attrs(tokens[index].attrGet('href'),'markdown')}>`;
 md.renderer.rules.link_close=()=>'</span>';
 return md;
}
