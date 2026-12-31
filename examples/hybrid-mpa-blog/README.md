# `hybrid-mpa-blog`

Hybrid multi-page blog powered by Svelte 5 SSR, client-side hydration (`serveMPAWebApp()`, `exportMPAWebApp()`, `hydrateApp()`), `ttunlov:richtext/markdown`, and reactive tag filtering/search.

## Run

```bash
cd examples/hybrid-mpa-blog
ttunlov run server.ts
```

## Export

```bash
cd examples/hybrid-mpa-blog
ttunlov run export.ts
```

## Compile

```bash
cd examples/hybrid-mpa-blog
ttunlov compile server.ts --output ./ttunlov.example.hybrid-mpa-blog
./ttunlov.example.hybrid-mpa-blog
```
