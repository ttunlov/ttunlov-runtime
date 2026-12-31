<script lang="ts">
  import { getRouteContext } from "ttunlov:webapp/svelte";

  import RPC from "../rpc.ts";

  const route = getRouteContext<"/posts/:slug">();

  const slug = $derived(route.parameters.slug);
  const post = $derived(await RPC.getPost(slug));
</script>

<article>
  <p>
    <a href="/">← All posts</a>
  </p>

  {#if post === undefined}
    <h1>Post not found</h1>
    <p>No post exists for slug "{slug}".</p>
  {:else}
    <h1>{post.title}</h1>

    <div class="meta-row">
      <time datetime={post.date}>{post.date}</time>
      <span>{post.readingMinutes} min read</span>
      <span>{post.tags.join(", ")}</span>
    </div>

    <hr />

    <div class="post-body">
      {@html post.html}
    </div>
  {/if}
</article>

<style>
  article {
    display: flex;
    flex-direction: column;

    gap: 0.75rem;
  }

  h1,
  p,
  hr {
    margin: 0;
  }

  .meta-row {
    display: flex;
    flex-wrap: wrap;

    gap: 0.75rem;
  }

  .post-body {
    display: flex;
    flex-direction: column;

    gap: 0.75rem;
  }

  .post-body :global(pre) {
    margin: 0;

    overflow-x: auto;
  }

  .post-body :global(blockquote) {
    margin: 0;
    padding-left: 1rem;
  }

  .post-body :global(p),
  .post-body :global(h2),
  .post-body :global(ul) {
    margin: 0;
  }
</style>
