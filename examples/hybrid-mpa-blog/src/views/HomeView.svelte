<script lang="ts">
  import type { BlogPost } from "../rpc/posts.ts";

  import RPC from "../rpc.ts";

  let posts = $state<readonly BlogPost[]>(await RPC.listPosts());
  let query = $state("");
  let selectedTag = $state<string | null>(null);

  const availableTags = $derived.by(() => {
    const tagSet = new Set<string>();

    for (const post of posts) {
      for (const tag of post.tags) {
        tagSet.add(tag);
      }
    }

    return [...tagSet].toSorted();
  });

  const filteredPosts = $derived.by(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return posts.filter((post) => {
      const matchesTag =
        selectedTag === null || post.tags.includes(selectedTag);

      if (!matchesTag) {
        return false;
      }

      if (normalizedQuery.length === 0) {
        return true;
      }

      return (
        post.title.toLowerCase().includes(normalizedQuery) ||
        post.summary.toLowerCase().includes(normalizedQuery) ||
        post.tags.some((tag) => tag.toLowerCase().includes(normalizedQuery))
      );
    });
  });
</script>

<section class="controls">
  <label class="search-field">
    <span>Search</span>
    <input type="search" placeholder="Filter posts..." bind:value={query} />
  </label>

  <div class="tag-row">
    <button
      type="button"
      aria-pressed={selectedTag === null}
      onclick={() => {
        selectedTag = null;
      }}
    >
      all
    </button>

    {#each availableTags as tag (tag)}
      <button
        type="button"
        aria-pressed={selectedTag === tag}
        onclick={() => {
          selectedTag = selectedTag === tag ? null : tag;
        }}
      >
        {tag}
      </button>
    {/each}
  </div>

  <p class="count">{filteredPosts.length} of {posts.length} posts</p>
</section>

{#if filteredPosts.length === 0}
  <p>No matching posts.</p>
{:else}
  <section class="feed">
    {#each filteredPosts as post, index (post.slug)}
      <article>
        <h2>
          <a href={`/posts/${post.slug}`}>{post.title}</a>
        </h2>

        <div class="meta-row">
          <time datetime={post.date}>{post.date}</time>
          <span>{post.readingMinutes} min read</span>
          <span>{post.tags.join(", ")}</span>
        </div>

        <p>{post.summary}</p>
      </article>
      {#if index < filteredPosts.length - 1}
        <hr />
      {/if}
    {/each}
  </section>
{/if}

<style>
  .controls {
    display: flex;
    flex-direction: column;

    gap: 0.75rem;
  }

  .search-field {
    display: flex;

    flex-wrap: wrap;
    align-items: center;

    gap: 0.5rem;
  }

  .search-field input {
    flex: 1;

    min-width: 12rem;
  }

  .tag-row {
    display: flex;
    flex-wrap: wrap;

    gap: 0.5rem;
  }

  .count {
    margin: 0;
  }

  .feed {
    display: flex;
    flex-direction: column;

    gap: 1.5rem;
  }

  article {
    display: flex;
    flex-direction: column;

    gap: 0.5rem;
  }

  h2,
  p,
  hr {
    margin: 0;
  }

  .meta-row {
    display: flex;
    flex-wrap: wrap;

    gap: 0.75rem;
  }
</style>
