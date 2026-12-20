<script lang="ts">
 import EntryForm from '$lib/EntryForm.svelte';
 import { goto } from '$app/navigation';
 export let data:any;
</script>
<div class="page-heading"><div><h1>日誌を書く</h1><p class="muted">作業や使用した資材を記録できます。</p></div><a class="button secondary" href="/entries">日誌一覧を見る →</a></div>
<section class="card editor entry-editor"><div class="card-heading"><div><h2>作業を記録する</h2></div><span class="round-icon">＋</span></div><EntryForm {data} onSaved={(e)=>goto(e.url+'?saved=1')}/></section>
