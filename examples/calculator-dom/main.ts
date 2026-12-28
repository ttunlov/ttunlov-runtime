import { openWindow } from "ttunlov:app/window";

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

const LAYOUT_STYLESHEET = `
html,
body {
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
`;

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

await using calculatorWindow = await openWindow({
  title: "Calculator",
  width: 280,
  height: 360,
});

const calculatorDocument = calculatorWindow.document;

const styleElement = calculatorDocument.createElement("style");
styleElement.textContent = LAYOUT_STYLESHEET;
calculatorDocument.head.append(styleElement);

const mainElement = calculatorDocument.createElement("main");
const displayElement = calculatorDocument.createElement("output");
const keypadElement = calculatorDocument.createElement("section");

let currentInput = "0";
let previousOperand: number | null = null;
let pendingOperator: BinaryOperator | null = null;
let shouldResetInput = false;

function renderDisplay(): void {
  displayElement.textContent = currentInput;
}

function handleInput(key: string): void {
  if (key === "C" || key === "Escape") {
    currentInput = "0";
    previousOperand = null;
    pendingOperator = null;
    shouldResetInput = false;
    renderDisplay();
    return;
  }

  if (isDigitKey(key)) {
    if (shouldResetInput || currentInput === "0" || currentInput === "Error") {
      currentInput = key;
      shouldResetInput = false;
    } else {
      currentInput += key;
    }
    renderDisplay();
    return;
  }

  if (isBinaryOperator(key)) {
    if (previousOperand !== null && pendingOperator !== null && !shouldResetInput) {
      currentInput = computeResult(previousOperand, Number(currentInput), pendingOperator);
    }
    previousOperand = Number(currentInput);
    pendingOperator = key;
    shouldResetInput = true;
    renderDisplay();
    return;
  }

  if ((key === "=" || key === "Enter") && previousOperand !== null && pendingOperator !== null) {
    currentInput = computeResult(previousOperand, Number(currentInput), pendingOperator);
    previousOperand = null;
    pendingOperator = null;
    shouldResetInput = true;
    renderDisplay();
  }
}

for (const key of KEYPAD_KEYS) {
  const buttonElement = calculatorDocument.createElement("button");
  buttonElement.setAttribute("type", "button");
  buttonElement.textContent = key;
  buttonElement.addEventListener("click", () => {
    handleInput(key);
  });
  keypadElement.append(buttonElement);
}

calculatorDocument.addEventListener("keydown", (event: Event) => {
  if ("key" in event && typeof event.key === "string") {
    handleInput(event.key);
  }
});

mainElement.append(displayElement);
mainElement.append(keypadElement);
calculatorDocument.body.append(mainElement);
renderDisplay();

await new Promise<void>((resolve) => {
  calculatorWindow.onClose(resolve);
});
