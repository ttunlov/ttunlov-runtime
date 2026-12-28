# ttunlov Examples

Runnable examples for the `ttunlov` CLI.

## Examples

| Example                                      | Focus                                              |
| :------------------------------------------- | :------------------------------------------------- |
| [`calculator-dom/`](./calculator-dom/)       | `ttunlov:app/window` calculator using the DOM API. |
| [`calculator-svelte/`](./calculator-svelte/) | `ttunlov:app/window` calculator with Svelte 5.     |

## Usage

Build the self-hosted CLI:

```bash
just build-cli
```

Run an example:

```bash
target/stage2/ttunlov run examples/calculator-svelte/main.ts
```

Compile a standalone binary:

```bash
target/stage2/ttunlov compile examples/calculator-svelte/main.ts --output ./calculator-svelte
./calculator-svelte
```
