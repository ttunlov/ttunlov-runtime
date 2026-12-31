<script lang="ts">
  const KEYPAD_KEYS = [
    "7",
    "8",
    "9",
    "/",
    "4",
    "5",
    "6",
    "*",
    "1",
    "2",
    "3",
    "-",
    "C",
    "0",
    "=",
    "+",
  ] as const;

  type BinaryOperator = "+" | "-" | "*" | "/";

  function isDigitKey(key: string): boolean {
    return key.length === 1 && key >= "0" && key <= "9";
  }

  function isBinaryOperator(key: string): key is BinaryOperator {
    return key === "+" || key === "-" || key === "*" || key === "/";
  }

  function computeResult(left: number, right: number, operator: BinaryOperator): string {
    switch (operator) {
      case "+":
        return String(left + right);
      case "-":
        return String(left - right);
      case "*":
        return String(left * right);
      case "/":
        return right === 0 ? "Error" : String(left / right);
    }
  }

  let currentInput = $state("0");
  let previousOperand: number | null = null;
  let pendingOperator: BinaryOperator | null = null;
  let shouldResetInput = false;

  function handleInput(key: string): void {
    if (key === "C" || key === "Escape") {
      currentInput = "0";
      previousOperand = null;
      pendingOperator = null;
      shouldResetInput = false;
      return;
    }

    if (isDigitKey(key)) {
      if (shouldResetInput || currentInput === "0" || currentInput === "Error") {
        currentInput = key;
        shouldResetInput = false;
      } else {
        currentInput += key;
      }
      return;
    }

    if (isBinaryOperator(key)) {
      if (previousOperand !== null && pendingOperator !== null && !shouldResetInput) {
        currentInput = computeResult(previousOperand, Number(currentInput), pendingOperator);
      }
      previousOperand = Number(currentInput);
      pendingOperator = key;
      shouldResetInput = true;
      return;
    }

    if ((key === "=" || key === "Enter") && previousOperand !== null && pendingOperator !== null) {
      currentInput = computeResult(previousOperand, Number(currentInput), pendingOperator);
      previousOperand = null;
      pendingOperator = null;
      shouldResetInput = true;
    }
  }

  function handleKeydown(event: Event): void {
    if ("key" in event && typeof event.key === "string") {
      handleInput(event.key);
    }
  }
</script>

<svelte:document onkeydown={handleKeydown} />

<main>
  <output>{currentInput}</output>
  <section>
    {#each KEYPAD_KEYS as key (key)}
      <button type="button" onclick={() => handleInput(key)}>{key}</button>
    {/each}
  </section>
</main>

<style>
  :global(html),
  :global(body) {
    margin: 0;
    height: 100%;
  }

  main {
    display: flex;
    flex-direction: column;
    gap: 8px;
    height: 100%;
    padding: 12px;
    box-sizing: border-box;
  }

  output {
    display: block;
    text-align: right;
  }

  section {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
    flex: 1;
  }
</style>
