import MarkdownIt from 'markdown-it';
import { wikiLinkAt } from './note-wiki.js';
export function noteMarkdown(){
 const md=new MarkdownIt({html:false,linkify:false});
 md.inline.ruler.before('link','workdesk-wiki',(state,silent)=>{
  if(state.linkLevel>0)return false;
  const link=wikiLinkAt(state.src,state.pos);if(!link)return false;
  if(!silent){const token=state.push('workdesk-wiki','',0);token.meta=link;}state.pos=link.end;return true;
 });
 const escape=value=>md.utils.escapeHtml(value||'');
 const attrs=(target,kind)=>`data-note-target="${escape(target)}" data-note-kind="${kind}"`;
 md.renderer.rules['workdesk-wiki']=(tokens,index)=>{const t=tokens[index].meta;return t.image?`<span class="note-resource" ${attrs(t.target,'wiki')}>图片：${escape(t.label)}（等待预览）</span>`:`<button type="button" class="note-link" ${attrs(t.target,'wiki')}>${escape(t.label)}</button>`;};
 md.renderer.rules.image=(tokens,index)=>{const token=tokens[index];return `<span class="note-resource" ${attrs(token.attrGet('src'),'markdown')}>图片：${escape(token.content)}（等待预览）</span>`;};
 md.renderer.rules.link_open=(tokens,index)=>`<span role="link" tabindex="0" class="note-link" ${attrs(tokens[index].attrGet('href'),'markdown')}>`;
 md.renderer.rules.link_close=()=>'</span>';
 return md;
}
