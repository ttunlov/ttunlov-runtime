Posts live as plain `.md` files alongside the app. The pure-TypeScript parser in `ttunlov:richtext/markdown` converts them to HTML during server rendering or SSG export.

Because parsing runs on the server (or at build time in SSG mode), the browser receives pre-rendered HTML without bundling the Markdown parser.
