# `calculator-dom`

Desktop calculator using `ttunlov:app/window` and its isolated DOM API (`document.createElement`, `addEventListener`, `<style>`, Flexbox, CSS Grid) without ambient `window` or `document` globals.

## Run

```bash
target/stage2/ttunlov run examples/calculator-dom/main.ts
```

## Compile

```bash
target/stage2/ttunlov compile examples/calculator-dom/main.ts --output ./ttunlov.example.calculator-dom
./ttunlov.example.calculator-dom
```
