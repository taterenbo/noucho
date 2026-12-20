<script lang="ts">
 import CultivationPicker from '$lib/CultivationPicker.svelte';
 import { api } from '$lib/client';
 import { goto } from '$app/navigation';
 export let data:any;
 let entries:any[]=data.entries,filter=data.filter,error='',busy=false,nextOffset:number|null=data.next_offset,materialNames:Record<string,string>=data.material_names,equipmentNames:Record<string,string>=data.equipment_names,loadedData=data;
 $: if(data !== loadedData){loadedData=data;entries=data.entries;filter=data.filter;nextOffset=data.next_offset;materialNames=data.material_names;equipmentNames=data.equipment_names;error='';}
 const materialSummary=(materials:any[])=>{const names=materials.slice(0,3).map(m=>materialNames[m.material_id] || '名前を取得できません');return names.join('、')+(materials.length>3 ? ` ほか${materials.length-3}点` : '');};
 async function chooseFilter(id:string){busy=true;error='';try{const query=new URLSearchParams();if(id)query.set('cultivation_id',id);await goto(`/entries${query.size ? '?'+query : ''}`,{keepFocus:true,noScroll:true});}catch(e){error=(e as Error).message;}finally{busy=false;}}
 const workLabel=(value:string)=>data.context.works.find((x:any)=>x.value===value)?.label || value;
 const weatherLabel=(value:string)=>data.context.weathers.find((x:any)=>x.value===value)?.label || value;
 const location=(id:string)=>data.locations.find((x:any)=>x.id===id)?.name || '指定なし';
 const cultivation=(id:string|null)=>data.cultivations.find((x:any)=>x.id===id);
 const variety=(id:string|null)=>data.varieties.find((x:any)=>x.id===id)?.name || '未指定';
 async function filterEntries(append=false){busy=true;error='';try{const params=new URLSearchParams();if(filter)params.set('cultivation_id',filter);if(append&&nextOffset!==null)params.set('offset',String(nextOffset));const query=params.toString();const result=await api(`entries${query?'?'+query:''}`);entries=append?[...entries,...result.items]:result.items;nextOffset=result.next_offset;materialNames={...materialNames,...result.material_names};equipmentNames={...equipmentNames,...result.equipment_names};}catch(e){error=(e as Error).message;}finally{busy=false;}}
</script>
<div class="page-heading"><div><h1>日誌一覧</h1><p class="muted">これまでの作業を新しい順に表示します。</p></div><a class="button secondary" href="/">日誌を書く →</a></div>
<section class="journal journal-list" aria-label="日誌一覧">
 <CultivationPicker id="journal-cultivation-picker" cultivations={data.cultivations} varieties={data.varieties} value={filter} includeArchived={true} filterMode={true} disabled={busy} onSelect={chooseFilter} />
 {#if error}<p class="error" role="alert">{error}</p>{/if}{#if busy}<p role="status">読み込んでいます…</p>{/if}
 {#if !busy && !error}
 {#each entries as entry}{@const target=cultivation(entry.cultivation_id)}<a class="entry-card" href={filter ? `${entry.url}?${new URLSearchParams({cultivation_id:filter})}` : entry.url}><div class="entry-top"><span class="work-tag">{workLabel(entry.work)}</span><span class="entry-date">作業日 <time datetime={entry.date}>{entry.date}</time></span></div><dl class="entry-fields">{#if !filter}<div><dt>栽培単位</dt><dd>{target?.name || '指定なし'}{target?.archived_at?'（栽培終了）':''}</dd></div>{#if target}<div><dt>品種</dt><dd>{variety(target.variety_id)}</dd></div><div><dt>栽培開始</dt><dd>{target.start_date || '不明'}</dd></div>{#if target.memo}<div><dt>栽培のメモ</dt><dd>{target.memo}</dd></div>{/if}{/if}{/if}{#if entry.weather?.length}<div><dt>天気</dt><dd>{entry.weather.map(weatherLabel).join('・')}</dd></div>{/if}{#if entry.start_time || entry.end_time}<div><dt>作業時刻</dt><dd>{entry.start_time || '不明'}〜{entry.end_time || '不明'}</dd></div>{/if}<div><dt>場所</dt><dd>{location(entry.location_id)}</dd></div>{#if entry.materials.length}<div><dt>資材</dt><dd>{materialSummary(entry.materials)}</dd></div>{/if}{#if entry.equipment?.length}<div><dt>道具・機械</dt><dd>{entry.equipment.map((id:string)=>equipmentNames[id] || '不明').join('、')}</dd></div>{/if}</dl>{#if entry.notes}<p class="entry-note">{entry.notes}</p>{/if}<span class="entry-arrow" aria-hidden="true">↗</span></a>{/each}
 {#if nextOffset !== null}<button type="button" class="secondary full" disabled={busy} on:click={()=>filterEntries(true)}>続きを表示</button>{/if}
 {#if !entries.length}<div class="empty-state"><span class="seed-icon" aria-hidden="true">❋</span><h3>{filter ? 'この栽培単位の日誌はありません' : '日誌はまだありません'}</h3><p>{filter ? '別の栽培単位を選ぶか、絞り込みを解除してください。' : '作業を記録すると、ここに表示されます。'}</p><a href={filter ? '/entries' : '/'}>{filter ? 'すべての日誌を見る' : '日誌を書く'} →</a></div>{/if}
 {/if}
</section>
