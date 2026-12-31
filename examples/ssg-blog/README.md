# `ssg-blog`

Static site generated blog powered by Svelte 5 SSR (`serveSSGWebApp()`, `exportSSGWebApp()`), `ttunlov:richtext/markdown`, and an embedded sidecar vanilla JS script (`static/filter.js`) for tag filtering and search with zero client-side hydration.

## Run

```bash
cd examples/ssg-blog
ttunlov run server.ts
```

## Export

```bash
cd examples/ssg-blog
ttunlov run export.ts
```

## Compile

```bash
cd examples/ssg-blog
ttunlov compile server.ts --output ./ttunlov.example.ssg-blog
./ttunlov.example.ssg-blog
```
