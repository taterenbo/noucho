<script lang="ts">
 import Icon from '#lib/Icon.svelte';
 import { onMount, tick } from 'svelte';
 import { slide } from 'svelte/transition';
 import CultivationPicker from './CultivationPicker.svelte';
 import { api, send } from './client';
 export let data:any;
 export let entry:any=null;
 export let onSaved:(entry:any)=>void;
 function uuid(){
   if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
   const bytes=crypto.getRandomValues(new Uint8Array(16));
   bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128;
   const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
   return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
 }
 const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date());
 let date=entry?.date || today(),work=entry?.work || 'watering',location_id=entry?.location_id || '',notes=entry?.notes || '';
 let cultivation_id:string=entry?.cultivation_id || '';
 let weather:string[]=entry?.weather || [];
 let startTime:string=entry?.start_time || '',endTime:string=entry?.end_time || '';
 let selectionNotice='';
 let pickerClosing=false, reducedMotion=false;
 let pendingMaterial='', materialHighlighted='';
 let selectionTimer:ReturnType<typeof setTimeout>|undefined, highlightTimer:ReturnType<typeof setTimeout>|undefined;
 let materialDialog:HTMLDialogElement;
 let activeDialog:HTMLDialogElement|null=null;
 let materialTarget:string|null=null, materialQuery='', materialCategory='', materialError='';
 let pickerMode:'materials'|'equipment'='materials';
 let equipmentIds:string[]=[...(entry?.equipment || [])],equipmentCache:any[]=[...(data.equipment || [])];
 const equipmentInfo=(id:string)=>equipmentCache.find((item:any)=>item.id===id);
 const categoryLabel=(value:string)=>data.context.material_categories.find((x:any)=>x.value===value)?.label || value;
 const kindLabel=(value:string)=>data.context.kinds.find((x:any)=>x.value===value)?.label || value;
 function cacheEquipment(items:any[]){const rows=new Map(equipmentCache.map((item:any)=>[item.id,item]));for(const item of items)rows.set(item.id,item);equipmentCache=[...rows.values()];}
 async function loadEquipmentIds(ids:string[]){const missing=[...new Set(ids.filter(id=>id && !equipmentInfo(id)))];if(!missing.length)return;try{cacheEquipment(await Promise.all(missing.map(id=>api(`equipment/${encodeURIComponent(id)}`))));}catch(e){error=(e as Error).message;}}
 let materialResults:any[]=[], materialCache:any[]=[...(data.materials || [])];
 let materialNext:number|null=null, materialLoading=false, materialSequence=0;
 let materialSearchTimer:ReturnType<typeof setTimeout>|undefined;
 const materialPickerId=`material-picker-${entry?.id || 'new'}`;
 const materialInfo=(id:string)=>materialCache.find((item:any)=>item.id===id);
 function cacheMaterials(items:any[]){const rows=new Map(materialCache.map((item:any)=>[item.id,item]));for(const item of items)rows.set(item.id,item);materialCache=[...rows.values()];}
 async function loadMaterialIds(ids:string[]){
  const missing=[...new Set(ids.filter(id=>id && !materialInfo(id)))];
  if(!missing.length)return;
  try{cacheMaterials(await Promise.all(missing.map(id=>api(`materials/${encodeURIComponent(id)}`))));}catch(e){error=(e as Error).message;}
 }
 async function searchMaterials(append=false){
  const seq=++materialSequence, offset=append ? materialNext : null;
  if(append && offset===null)return;
  materialLoading=true;materialError='';
  const params=new URLSearchParams();if(materialQuery.trim())params.set('q',materialQuery.trim());if(pickerMode==='materials' && materialCategory)params.set('category',materialCategory);if(offset!==null)params.set('offset',String(offset));
  try{const result=await api(`${pickerMode}/search?${params}`);if(seq!==materialSequence)return;materialResults=append?[...materialResults,...result.items]:result.items;materialNext=result.next_offset;if(pickerMode==='materials')cacheMaterials(result.items);else cacheEquipment(result.items);}
  catch(e){if(seq===materialSequence)materialError=(e as Error).message;}
  finally{if(seq===materialSequence)materialLoading=false;}
 }
 function scheduleMaterialSearch(){clearTimeout(materialSearchTimer);materialSequence++;materialLoading=true;materialError='';materialResults=[];materialNext=null;materialSearchTimer=setTimeout(()=>searchMaterials(),200);}
 function openMaterialPicker(rowId:string){pickerMode='materials';materialTarget=rowId;materialQuery='';materialCategory='';materialResults=[];materialNext=null;materialError='';showPicker(materialDialog);searchMaterials();}
 function openEquipmentPicker(){pickerMode='equipment';materialTarget=null;materialQuery='';materialCategory='';materialResults=[];materialNext=null;materialError='';showPicker(materialDialog);searchMaterials();}
 function chooseMaterial(item:any){
  if(pendingMaterial)return;
  if(pickerMode==='equipment'){const finish=()=>{selectionTimer=undefined;cacheEquipment([item]);if(!equipmentIds.includes(item.id))equipmentIds=[...equipmentIds,item.id];pendingMaterial='';pickerClosing=false;closePicker();selectionNotice=`${item.name}を選択しました。`;draft();};if(reducedMotion){finish();return;}pendingMaterial=item.id;selectionTimer=setTimeout(()=>{pickerClosing=true;selectionTimer=setTimeout(finish,120);},160);return;}
  const row=materials.find((m:any)=>m.id===materialTarget);if(!row)return;
  const finish=()=>{
   selectionTimer=undefined;
   if(row.material_id!==item.id){row.material_id=item.id;row.unit_id=data.units.some((u:any)=>u.id===item.default_unit_id && u.available_for_material) ? item.default_unit_id : '';row.basis=null;materials=[...materials];}
   cacheMaterials([item]);pendingMaterial='';pickerClosing=false;closePicker();
   selectionNotice=`${item.name}を選択しました。`;materialHighlighted=row.id;clearTimeout(highlightTimer);highlightTimer=setTimeout(()=>{materialHighlighted='';},950);draft();
  };
  if(reducedMotion){finish();return;}
  pendingMaterial=item.id;
  selectionTimer=setTimeout(()=>{pickerClosing=true;selectionTimer=setTimeout(finish,120);},160);
 }
 let pickerInitialBottom=0;
 let pageLock:{scrollY:number,bodyPosition:string,bodyTop:string,bodyLeft:string,bodyRight:string,bodyWidth:string,bodyOverflow:string,htmlOverflow:string}|null=null;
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
 function updatePickerViewport(){const view=window.visualViewport;if(view && activeDialog?.open){const obscured=Math.max(0,pickerInitialBottom-(view.offsetTop+view.height));activeDialog.style.setProperty('--picker-keyboard-inset', `${obscured}px`);}}
 function showPicker(dialog:HTMLDialogElement){const view=window.visualViewport;const height=view?.height || window.innerHeight;const top=view?.offsetTop || 0;pickerInitialBottom=top+height;dialog.style.setProperty('--picker-top', `${top+height*0.08}px`);dialog.style.setProperty('--picker-height', `${height*0.84}px`);dialog.style.setProperty('--picker-keyboard-inset', '0px');dialog.showModal();activeDialog=dialog;lockPage();}
 function closePicker(){activeDialog?.close();}
 function pickerClosed(){clearTimeout(selectionTimer);selectionTimer=undefined;pendingMaterial='';pickerClosing=false;materialTarget=null;materialSequence++;clearTimeout(materialSearchTimer);materialLoading=false;activeDialog=null;unlockPage();}
 let materials:any[]=(entry?.materials || []).map((m:any)=>({id:m.id,material_id:m.material_id,quantity:m.quantity ?? '',unit_id:m.unit_id ?? '',basis:m.basis}));
 let busy=false,error='',draftAvailable=false,draftMessage='',key='',attemptBody='';
 const draftKey=`noucho-draft:${data.context.user.id}:${entry?.id || 'new'}`;
 const body=()=>({date,work,weather,start_time:startTime || null,end_time:endTime || null,location_id:location_id||null,notes,cultivation_id:cultivation_id||null,equipment:equipmentIds,materials:materials.map(({id,material_id,quantity,unit_id,basis})=>({id,material_id,quantity:quantity || null,unit_id:quantity ? unit_id || null : null,basis:quantity ? basis||null : null}))});
 onMount(()=>{key=uuid();try{draftAvailable=!!localStorage.getItem(draftKey);}catch{draftMessage='この端末では下書き保存を使えません。';}const motion=window.matchMedia('(prefers-reduced-motion: reduce)');reducedMotion=motion.matches;const motionChanged=(event:MediaQueryListEvent)=>{reducedMotion=event.matches;};motion.addEventListener('change',motionChanged);const view=window.visualViewport;view?.addEventListener('resize',updatePickerViewport);view?.addEventListener('scroll',updatePickerViewport);return ()=>{motion.removeEventListener('change',motionChanged);view?.removeEventListener('resize',updatePickerViewport);view?.removeEventListener('scroll',updatePickerViewport);clearTimeout(selectionTimer);clearTimeout(highlightTimer);clearTimeout(materialSearchTimer);materialSequence++;unlockPage();};});
 async function draft(){if(draftAvailable)return;await tick();try{localStorage.setItem(draftKey,JSON.stringify({body:{...body(),materials:materials.map(({id,material_id,quantity,unit_id,basis})=>({id,material_id,quantity,unit_id,basis}))},version:entry?.version??null,requestKey:key,attemptBody}));draftMessage='この端末に下書きを保存しました';}catch{draftMessage='端末への下書き保存ができませんでした';}}
 function restore(){error="";try{const d=JSON.parse(localStorage.getItem(draftKey)||'null');if(!d || d.version!==(entry?.version??null)){error='保存後に日誌が更新されています。古い下書きは復元できません。';return;}({date,work,location_id,notes,materials}=d.body);work=data.context.works.find((x:any)=>x.value===work || x.label===work)?.value || work;weather=Array.isArray(d.body.weather)?d.body.weather.map((v:string)=>data.context.weathers.find((x:any)=>x.value===v || x.label===v)?.value || v):[];equipmentIds=Array.isArray(d.body.equipment)?d.body.equipment:[];loadEquipmentIds(equipmentIds);startTime=d.body.start_time || '';endTime=d.body.end_time || '';const oldTargets=d.body.cultivation_ids;cultivation_id=d.body.cultivation_id || (oldTargets?.length===1 ? oldTargets[0] : '');if(oldTargets?.length>1)error='以前の下書きには複数の栽培が含まれています。対象を１つ選び、必要に応じて別の日誌を作成してください。';materials=materials.map(({id,material_id,quantity,unit_id,basis}:any)=>({id,material_id,quantity:quantity ?? '',unit_id:unit_id ?? '',basis:basis||null}));location_id ||= '';loadMaterialIds(materials.map((m:any)=>m.material_id));key=d.requestKey || uuid();attemptBody=d.attemptBody || '';draftAvailable=false;draftMessage='下書きを復元しました';}catch{error='下書きを復元できませんでした。';}}
 function clearDraft(){try{localStorage.removeItem(draftKey);}catch{error="下書きを削除できませんでした。";return;}error="";draftAvailable=false;draftMessage='下書きを削除しました';}
 function addMaterial(){materials=[...materials,{id:uuid(),material_id:'',quantity:'',unit_id:'',basis:null}];draft();}
 function clearBasis(m:any){m.basis=null;materials=[...materials];}
 async function save(){
  if(busy || draftAvailable)return;
  error='';
  if(materials.some(m=>!m.material_id)){
   error='追加した資材を選択するか、資材行を削除してください。';
   return;
  }
  busy=true;
  try{
   const payload=body();
   const serialized=JSON.stringify(payload);
   if(serialized!==attemptBody){key=uuid();attemptBody=serialized;}
   await draft();
   const saved=await send(entry?'entries/'+entry.id:'entries',entry?'PATCH':'POST',
    entry?{...payload,expected_version:entry.version}:payload,
    entry?{}:{'Idempotency-Key':key});
   try{localStorage.removeItem(draftKey);}catch{}
   await onSaved(saved);
  }catch(e){error=(e as Error).message;}
  finally{busy=false;}
 }
</script>
 {#if draftAvailable}<div class="notice">この端末に入力途中の下書きがあります。<button type="button" class="quiet" on:click={restore}>復元する</button><button type="button" class="quiet" on:click={clearDraft}>削除</button></div>{/if}
{#if draftAvailable && error}<p class="error" role="alert">{error}</p>{/if}
<form inert={busy || draftAvailable} aria-busy={busy} on:submit|preventDefault={save} on:input={draft} on:change={draft}>
 <span class="sr-only" aria-live="polite">{selectionNotice}</span>
 <div class="form-pair work-pair"><label>作業日<input type="date" bind:value={date} required /></label><label>作業<select bind:value={work}>{#each data.context.works as w}<option value={w.value}>{w.label}</option>{/each}</select></label></div>
 <fieldset><legend>天気 <span class="optional">任意・複数選択可</span></legend><div class="choices">{#each data.context.weathers as item}<label class="choice"><input type="checkbox" bind:group={weather} value={item.value} />{item.label}</label>{/each}</div></fieldset>
 <div class="form-pair work-pair"><label>開始時刻 <span class="optional">任意</span><input type="time" bind:value={startTime} /></label><label>終了時刻 <span class="optional">任意</span><input type="time" bind:value={endTime} /></label></div>
 <label>作業した場所 <span class="optional">任意</span><select bind:value={location_id}><option value="">場所を指定しない</option>{#each data.locations.filter((l:any)=>!l.archived_at || l.id===entry?.location_id) as l}<option value={l.id}>{l.name} · {kindLabel(l.kind)}{l.archived_at?'（使用終了）':''}</option>{/each}</select></label>
 <fieldset class="cultivation-picker"><legend>栽培単位 <span class="optional">任意・１つ</span></legend>
  <CultivationPicker id={`cultivation-picker-${entry?.id || 'new'}`} cultivations={data.cultivations} varieties={data.varieties} value={cultivation_id} allowedArchivedId={entry?.cultivation_id || ''} onSelect={(id)=>{cultivation_id=id;draft();}} />
  {#if !data.cultivations.some((c:any)=>!c.archived_at)}<p class="fine">「登録情報」の「栽培単位」で対象を追加できます。育苗中でも登録できます。</p>{/if}
 </fieldset>
 <div class="section-label"><h3>使った資材</h3><button type="button" class="quiet" on:click={addMaterial}><Icon name="add" /> 資材を追加</button></div>
 {#each materials as m,i (m.id)}
 {@const item=materialCache.find((x:any)=>x.id===m.material_id)}
 <div class="material-row" transition:slide={{duration:reducedMotion ? 0 : 160}}><div class="material-choice"><span>資材</span>{#if item}<div class="cultivation-selected" class:selection-highlight={materialHighlighted===m.id}><strong>{item.name}</strong>{#if item.archived_at}<span class="optional">使用終了</span>{/if}{#if item.category}<p>種類：{categoryLabel(item.category)}</p>{/if}{#if item.manufacturer}<p>メーカー：{item.manufacturer}</p>{/if}</div>{:else}<p class="fine">{m.material_id?'資材情報を読み込めません。':'資材を選んでください。'}</p>{/if}<button type="button" class="secondary" on:click={()=>openMaterialPicker(m.id)}><Icon name="search" /> {m.material_id?'資材を変更':'資材を選ぶ'}</button></div>
 <div class="quantity-row"><label>使用量 <span class="optional">任意</span><input inputmode="decimal" bind:value={m.quantity} on:input={()=>clearBasis(m)} pattern="[0-9]+(\.[0-9]+)?" placeholder="例：2" /></label><label>単位<select bind:value={m.unit_id} on:change={()=>clearBasis(m)} required={!!m.quantity}><option value="">選択</option>{#each data.units.filter((u:any)=>u.available_for_material || u.id===m.unit_id) as u}<option value={u.id} disabled={!u.available_for_material}>{u.name}{u.available_for_material?'':'（過去の記録）'}</option>{/each}</select></label><button class="quiet danger" type="button" aria-label={`資材${i+1}を削除`} on:click={()=>{materials=materials.filter(x=>x.id!==m.id);draft();}}>削除</button></div>
 {#if !m.quantity}<p class="fine">使用量が分かれば入力してください。空欄でも保存できます。</p>{/if}
 {#if m.basis}<details><summary>入力の根拠</summary><p>{m.basis.kind==='estimated'?'推定':m.basis.kind==='calculated'?'計算':'申告'}：{m.basis.explanation || '以前の包装規格から算出した記録です。'}</p>{#if m.basis.source_url}<a href={m.basis.source_url} target="_blank" rel="noreferrer">出典を開く ↗</a>{/if}<button type="button" class="quiet" on:click={()=>{m.basis=null;materials=[...materials];draft();}}>根拠を消去</button></details>{/if}
 </div>{/each}
 <dialog id={materialPickerId} bind:this={materialDialog} class="cultivation-dialog" class:picker-closing={pickerClosing} aria-labelledby={`${materialPickerId}-title`} on:close={pickerClosed}>
  <div class="cultivation-dialog-heading"><h2 id={`${materialPickerId}-title`}>{pickerMode==='materials'?'資材を選ぶ':'道具・機械を選ぶ'}</h2><button type="button" class="quiet" on:click={closePicker}><Icon name="close" /> 閉じる</button></div>
  <label>{pickerMode==='materials'?'資材を検索':'道具・機械を検索'}<input type="search" maxlength="120" bind:value={materialQuery} on:input|stopPropagation={scheduleMaterialSearch} on:change|stopPropagation on:keydown={(event)=>{if(event.key==='Enter')event.preventDefault();}} placeholder="名前・メーカー" autocomplete="off" /></label>
  {#if pickerMode==='materials'}<label>種類<select bind:value={materialCategory} on:input|stopPropagation on:change|stopPropagation={scheduleMaterialSearch}><option value="">すべての種類</option>{#each data.context.material_categories as c}<option value={c.value}>{c.label}</option>{/each}</select></label>{/if}
  <p class="fine cultivation-count" aria-live="polite">{materialLoading?'検索中…':materialQuery || materialCategory?'検索結果':'最近使った順'}</p>
  {#if materialError}<p class="error" role="alert">{materialError} <button type="button" class="quiet" on:click={()=>searchMaterials()}>再試行</button></p>{/if}
  {#if materialResults.length}<div class="material-results"><ul class="cultivation-options">{#each materialResults as item}<li><button type="button" class="cultivation-option" aria-pressed={item.id===pendingMaterial || (pickerMode==='equipment' && equipmentIds.includes(item.id))} on:click={()=>chooseMaterial(item)}><strong>{item.name}</strong>{#if item.category}<span>種類：{categoryLabel(item.category)}</span>{/if}{#if item.manufacturer}<span>メーカー：{item.manufacturer}</span>{/if}{#if item.last_used_date}<span>前回使用：{item.last_used_date}</span>{/if}{#if item.id===pendingMaterial}<span class="selection-confirmation">✓ 選択しました</span>{:else if pickerMode==='equipment' && equipmentIds.includes(item.id)}<span>選択中</span>{/if}</button></li>{/each}</ul>{#if materialNext!==null}<button type="button" class="secondary full" disabled={materialLoading} on:click={()=>searchMaterials(true)}>続きを表示</button>{/if}</div>{:else if !materialLoading && !materialError}<p class="fine">該当する{pickerMode==='materials'?'資材':'道具・機械'}がありません。「登録情報」から追加できます。</p>{/if}
 </dialog>
 {#if !materials.length}<p class="fine empty-inline">使用した資材があるときだけ追加してください。</p>{/if}
 <div class="section-label"><h3>使った道具・機械</h3><button type="button" class="quiet" on:click={openEquipmentPicker}><Icon name="add" /> 道具・機械を追加</button></div>
 {#each equipmentIds as equipmentId (equipmentId)}{@const item=equipmentCache.find((x:any)=>x.id===equipmentId)}<div class="equipment-row"><div><strong>{item?.name || '道具・機械の情報を読み込めません'}</strong>{#if item?.archived_at}<span class="optional">使用終了</span>{/if}</div><button type="button" class="quiet danger" aria-label={`${item?.name || '道具・機械'}を削除`} on:click={()=>{equipmentIds=equipmentIds.filter(id=>id!==equipmentId);draft();}}>削除</button></div>{/each}
 {#if !equipmentIds.length}<p class="fine empty-inline">記録したい道具や機械があるときに追加してください。</p>{/if}
 <label>ひとことメモ <span class="optional">任意</span><textarea bind:value={notes} rows="3" maxlength="10000" placeholder="作物の様子や、次にやることなど。"></textarea></label>
 {#if error}<p class="error" role="alert">{error}</p>{/if}
 <div class="save-bar"><span class="fine" aria-live="polite">{draftMessage}</span><button class="primary" disabled={busy}><Icon name="save" /> {busy?'保存しています…':entry?'変更を保存する':'日誌を保存する'}</button></div>
 <p class="fine">候補がない場合は<a href="/settings" target="_blank" rel="noreferrer">登録情報</a>で追加してください。その後、この画面を再読み込みすると下書きを復元できます。</p>
</form>
