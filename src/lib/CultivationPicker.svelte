<script lang="ts">
 import Icon from '$lib/Icon.svelte';
 import { onMount } from 'svelte';
 export let cultivations:any[]=[];
 export let varieties:any[]=[];
 export let value='';
 export let id:string;
 export let includeArchived=false;
 export let allowedArchivedId='';
 export let filterMode=false;
 export let disabled=false;
 export let onSelect:(id:string)=>void;
 let dialog:HTMLDialogElement, opened=false, query='', pending='', closing=false, highlighted=false, notice='', reducedMotion=false;
 let selectionTimer:ReturnType<typeof setTimeout>|undefined, highlightTimer:ReturnType<typeof setTimeout>|undefined;
 let initialBottom=0;
 let pageLock:{scrollY:number,bodyPosition:string,bodyTop:string,bodyLeft:string,bodyRight:string,bodyWidth:string,bodyOverflow:string,htmlOverflow:string}|null=null;
 const varietyName=(c:any)=>varieties.find((v:any)=>v.id===c.variety_id)?.name || '未指定';
 const searchable=(c:any)=>[c.name,varietyName(c),c.start_date,c.memo].filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase();
 $: selected=cultivations.find((c:any)=>c.id===value);
 $: candidates=cultivations.filter((c:any)=>(includeArchived || !c.archived_at || c.id===allowedArchivedId) && searchable(c).includes(query.trim().normalize('NFKC').toLocaleLowerCase()));
 function lockPage(){
  const body=document.body,html=document.documentElement;
  pageLock={scrollY:window.scrollY,bodyPosition:body.style.position,bodyTop:body.style.top,bodyLeft:body.style.left,bodyRight:body.style.right,bodyWidth:body.style.width,bodyOverflow:body.style.overflow,htmlOverflow:html.style.overflow};
  html.style.overflow='hidden';body.style.overflow='hidden';body.style.position='fixed';body.style.top=`-${pageLock.scrollY}px`;body.style.left='0';body.style.right='0';body.style.width='100%';
 }
 function unlockPage(){
  if(!pageLock)return;
  const saved=pageLock,body=document.body;pageLock=null;
  body.style.position=saved.bodyPosition;body.style.top=saved.bodyTop;body.style.left=saved.bodyLeft;body.style.right=saved.bodyRight;body.style.width=saved.bodyWidth;body.style.overflow=saved.bodyOverflow;document.documentElement.style.overflow=saved.htmlOverflow;
  window.scrollTo(0,saved.scrollY);
 }
 function updateViewport(){const view=window.visualViewport;if(view && dialog?.open){const obscured=Math.max(0,initialBottom-(view.offsetTop+view.height));dialog.style.setProperty('--picker-keyboard-inset', `${obscured}px`);}}
 function open(){query='';const view=window.visualViewport,height=view?.height || window.innerHeight,top=view?.offsetTop || 0;initialBottom=top+height;dialog.style.setProperty('--picker-top',`${top+height*0.08}px`);dialog.style.setProperty('--picker-height',`${height*0.84}px`);dialog.style.setProperty('--picker-keyboard-inset','0px');dialog.showModal();opened=true;lockPage();}
 function close(){dialog.close();}
 function closed(){clearTimeout(selectionTimer);selectionTimer=undefined;pending='';closing=false;opened=false;query='';unlockPage();}
 function select(itemId:string){
  if(pending)return;
  if(!itemId){onSelect('');notice=filterMode?'絞り込みを解除しました。':'選択を解除しました。';return;}
  const finish=()=>{selectionTimer=undefined;onSelect(itemId);pending='';closing=false;if(dialog.open)close();notice=`${cultivations.find((c:any)=>c.id===itemId)?.name || '栽培単位'}を選択しました。`;highlighted=true;clearTimeout(highlightTimer);highlightTimer=setTimeout(()=>{highlighted=false;},950);};
  if(reducedMotion){finish();return;}
  pending=itemId;selectionTimer=setTimeout(()=>{closing=true;selectionTimer=setTimeout(finish,120);},160);
 }
 onMount(()=>{const motion=window.matchMedia('(prefers-reduced-motion: reduce)');reducedMotion=motion.matches;const changed=(event:MediaQueryListEvent)=>{reducedMotion=event.matches;};motion.addEventListener('change',changed);const view=window.visualViewport;view?.addEventListener('resize',updateViewport);view?.addEventListener('scroll',updateViewport);return()=>{motion.removeEventListener('change',changed);view?.removeEventListener('resize',updateViewport);view?.removeEventListener('scroll',updateViewport);clearTimeout(selectionTimer);clearTimeout(highlightTimer);unlockPage();};});
</script>
<div class:journal-filter={filterMode}>
 {#if filterMode}<p class="filter-title">栽培単位で絞り込む</p>{/if}
 {#if selected}<div class="cultivation-selected" class:selection-highlight={highlighted}><strong>{selected.name}</strong>{#if selected.archived_at}<span class="optional">栽培終了</span>{/if}<p>品種：{varietyName(selected)}</p><p>栽培開始：{selected.start_date || '不明'}</p>{#if selected.memo}<p>メモ：{selected.memo}</p>{/if}</div>{:else}<p class="fine cultivation-empty">{filterMode?'すべての栽培単位を表示しています。':'栽培単位を指定していません。'}</p>{/if}
 <span class="sr-only" aria-live="polite">{notice}</span>
 <div class="cultivation-actions"><button type="button" class="secondary" {disabled} aria-haspopup="dialog" aria-expanded={opened} aria-controls={id} on:click={open}><Icon name="search" /> {selected?'栽培単位を変更':filterMode?'栽培単位で絞り込む':'栽培単位を選ぶ'}</button>{#if selected}<button type="button" class="quiet" {disabled} on:click={()=>select('')}><Icon name="close" /> {filterMode?'絞り込みを解除':'選択を解除'}</button>{/if}</div>
 <dialog {id} bind:this={dialog} class="cultivation-dialog" class:picker-closing={closing} aria-labelledby={`${id}-title`} on:close={closed}>
  <div class="cultivation-dialog-heading"><h2 id={`${id}-title`}>栽培単位を選ぶ</h2><button type="button" class="quiet" on:click={close}><Icon name="close" /> 閉じる</button></div>
  <label>栽培単位を検索<input type="search" bind:value={query} on:input|stopPropagation on:change|stopPropagation on:keydown={(event)=>{if(event.key==='Enter')event.preventDefault();}} placeholder="栽培名・品種・メモなど" autocomplete="off" /></label>
  <p class="fine cultivation-count" aria-live="polite">{candidates.length}件</p>
  {#if candidates.length}<ul class="cultivation-options">{#each candidates as c}<li><button type="button" class="cultivation-option" aria-pressed={c.id===(pending || value)} on:click={()=>select(c.id)}><strong>{c.name}</strong>{#if c.archived_at}<span>栽培終了</span>{/if}<span>品種：{varietyName(c)}</span><span>栽培開始：{c.start_date || '不明'}</span>{#if c.memo}<span>メモ：{c.memo}</span>{/if}{#if c.id===pending}<span class="selection-confirmation">✓ 選択しました</span>{:else if c.id===value && !pending}<span>選択中</span>{/if}</button></li>{/each}</ul>{:else}<p class="fine">該当する栽培単位がありません。</p>{/if}
 </dialog>
</div>
