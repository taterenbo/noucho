<script lang="ts">
 export let name:'search'|'add'|'save'|'close';
</script>
<svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
 {#if name==='search'}<circle cx="11" cy="11" r="7"/><path d="m16 16 4 4"/>
 {:else if name==='add'}<path d="M12 5v14M5 12h14"/>
 {:else if name==='close'}<path d="M6 6l12 12M18 6 6 18"/>
 {:else}<path d="M5 3h12l3 3v14H4V3Z"/><path d="M8 3v6h8V3M8 20v-7h8v7"/>{/if}
</svg>
