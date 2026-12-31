<script lang="ts">
  import type { Snippet } from "svelte";

  const { children }: { readonly children: Snippet } = $props();
</script>

<div class="shell">
  <header>
    <strong><a href="/">Blog</a></strong>

    <nav>
      <a href="/">Posts</a>
    </nav>
  </header>

  <hr />

  <main>
    {@render children()}
  </main>
</div>

<style>
  :global(html),
  :global(body) {
    margin: 0;
  }

  .shell {
    display: flex;
    flex-direction: column;

    gap: 1.5rem;
    margin: 0 auto;
    padding: 1.5rem;

    max-width: 42rem;

    box-sizing: border-box;
  }

  header {
    display: flex;
    flex-wrap: wrap;

    align-items: baseline;
    justify-content: space-between;

    gap: 0.75rem;
  }

  nav {
    display: flex;

    gap: 1rem;
  }

  main {
    display: flex;
    flex-direction: column;

    gap: 1.5rem;
  }

  hr {
    margin: 0;

    width: 100%;
  }
</style>
