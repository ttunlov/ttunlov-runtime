import { renderToHTML } from "ttunlov:richtext/markdown";

import helloMarkdown from "../../posts/hello-ttunlov.md" with { type: "text" };
import renderingMarkdown from "../../posts/rendering-markdown.md" with { type: "text" };
import routingMarkdown from "../../posts/routing-with-urlpattern.md" with { type: "text" };

const POSTS = [
  {
    date: "2026-12-20",
    html: renderToHTML(helloMarkdown),
    readingMinutes: 2,
    slug: "hello-ttunlov",
    summary:
      "A short overview of compiling TypeScript and Svelte 5 ahead of time with Static Hermes.",
    tags: ["intro", "runtime"],
    title: "Hello, ttunlov",
  },
  {
    date: "2026-12-24",
    html: renderToHTML(routingMarkdown),
    readingMinutes: 3,
    slug: "routing-with-urlpattern",
    summary: "How route parameters flow from defineView('/posts/:slug') into getRouteContext().",
    tags: ["routing", "webapp"],
    title: "Routing with URLPattern",
  },
  {
    date: "2026-12-29",
    html: renderToHTML(renderingMarkdown),
    readingMinutes: 4,
    slug: "rendering-markdown",
    summary: "Using ttunlov:richtext/markdown inside Svelte 5 SSR and static site generation.",
    tags: ["markdown", "stdlib"],
    title: "Rendering Markdown without external deps",
  },
] satisfies readonly BlogPost[];

export interface BlogPost {
  readonly date: string;

  readonly html: string;

  readonly readingMinutes: number;

  readonly slug: string;

  readonly summary: string;

  readonly tags: readonly string[];

  readonly title: string;
}

export function getPost(slug: string): BlogPost | undefined {
  return POSTS.find((candidate) => candidate.slug === slug);
}

export function listPosts(): readonly BlogPost[] {
  return POSTS;
}
