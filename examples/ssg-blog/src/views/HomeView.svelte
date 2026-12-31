<script lang="ts">
  import { listPosts } from "../posts.ts";

  const posts = listPosts();

  const availableTags = (() => {
    const tagSet = new Set<string>();

    for (const post of posts) {
      for (const tag of post.tags) {
        tagSet.add(tag);
      }
    }

    return [...tagSet].toSorted();
  })();
</script>

<svelte:head>
  <script type="module" src="/static/filter.js"></script>
</svelte:head>

<section class="controls">
  <label class="search-field">
    <span>Search</span>
    <input type="search" placeholder="Filter posts..." data-blog-search />
  </label>

  <div class="tag-row">
    <button type="button" aria-pressed="true" data-blog-tag="">all</button>

    {#each availableTags as tag (tag)}
      <button type="button" aria-pressed="false" data-blog-tag={tag}>
        {tag}
      </button>
    {/each}
  </div>

  <p class="count" data-blog-count>{posts.length} of {posts.length} posts</p>
</section>

<p data-blog-empty hidden>No matching posts.</p>

<section class="feed">
  {#each posts as post, index (post.slug)}
    {#if index > 0}
      <hr />
    {/if}
    <article
      data-blog-post
      data-blog-tags={post.tags.join(",")}
      data-blog-text={`${post.title} ${post.summary} ${post.tags.join(" ")}`}
    >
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
  {/each}
</section>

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

  :global(article[hidden]) {
    display: none;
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
