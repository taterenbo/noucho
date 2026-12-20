<script lang="ts">
  import '../app.css';
  import { page } from '$app/state';
  import { api } from '#lib/client.ts';
  let { children } = $props();
  let logoutError=$state('');
  async function logout(){try{await api('logout',{method:'POST'});for(const k of Object.keys(localStorage))if(k.startsWith('noucho-draft:'))localStorage.removeItem(k);window.location.assign('/login');}catch(e){logoutError=(e as Error).message;}}
</script>
<svelte:head><title>農帖 | 農業日誌</title><meta name="description" content="作業や使用した資材を記録する農業日誌です。"/></svelte:head>
{#if page.url.pathname !== '/login' && page.url.pathname !== '/register'}
  <header class="topbar"><a href="/" class="brand"><span class="mark">農</span>農帖<span class="brand-sub">NOUCHO</span></a><nav aria-label="メインメニュー"><a class:active={page.url.pathname==='/'} href="/">日誌を書く</a><a class:active={page.url.pathname.startsWith('/entries')} href="/entries">日誌一覧</a><a class:active={page.url.pathname==='/settings'} href="/settings">登録情報</a><button class="quiet" onclick={logout}>ログアウト</button></nav></header>
  {#if logoutError}<p class="error" role="alert">{logoutError}</p>{/if}
{/if}
<main>{@render children()}</main>
<footer>農帖 <small>プロトタイプ</small></footer>
