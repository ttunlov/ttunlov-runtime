import { mount, unmount } from "svelte";

import { openWindow } from "ttunlov:app/window";

import App from "./App.svelte";

await using calculatorWindow = await openWindow({
  title: "Calculator",
  width: 280,
  height: 360,
});

const mountedApp = mount(App, {
  target: calculatorWindow.document.body,
});

await new Promise<void>((resolve) => {
  calculatorWindow.onClose(resolve);
});

await unmount(mountedApp);
