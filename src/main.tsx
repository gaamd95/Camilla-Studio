import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { LangRoot } from "./i18n/LangRoot.tsx";
import { PinGate } from "./components/PinGate.tsx";
import { startSession } from "./state/session.ts";
import { installGestureGuards, installTouchContextMenu } from "./lib/touchContext.ts";
import "./styles.css";
import "./tablet.css";
import "./console.css";

installTouchContextMenu();
installGestureGuards();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PinGate onReady={startSession}>
      <LangRoot>{() => <App />}</LangRoot>
    </PinGate>
  </StrictMode>,
);
