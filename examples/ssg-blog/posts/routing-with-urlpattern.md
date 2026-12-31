Dynamic post pages declare a single pattern: `/posts/:slug`. The router matches incoming requests with Web `URLPattern` and exposes the match result via `getRouteContext()`.

```ts
const slug = getRouteContext<"/posts/:slug">().parameters.slug;
```

When exporting as a static site, `withSSG()` enumerates every known slug so each post is written to `posts/<slug>/index.html`.
