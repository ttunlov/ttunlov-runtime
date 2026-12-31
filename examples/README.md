# ttunlov Examples

Runnable examples for the `ttunlov` CLI.

## Examples

| Example                                              | Focus                                              |
| :--------------------------------------------------- | :------------------------------------------------- |
| [`app-calculator-dom/`](./app-calculator-dom/)       | `ttunlov:app/window` calculator using the DOM API.            |
| [`app-calculator-svelte/`](./app-calculator-svelte/) | `ttunlov:app/window` calculator with Svelte 5.                |
| [`hybrid-mpa-blog/`](./hybrid-mpa-blog/)             | `createMPAWebApp()` hydrated blog with Markdown and filtering. |
| [`spa-calculator-svelte/`](./spa-calculator-svelte/) | `createSPAWebApp()` SPA calculator with Svelte 5.             |
| [`ssg-blog/`](./ssg-blog/)                           | `exportSSGWebApp()` static blog with sidecar JS filtering.     |

## Usage

Build the self-hosted CLI:

```bash
just build-cli
```

Run an example:

```bash
ttunlov run examples/app-calculator-svelte/mod.ts
```

Compile a standalone binary:

```bash
ttunlov compile examples/app-calculator-svelte/mod.ts --output ./app-calculator-svelte
./app-calculator-svelte
```
