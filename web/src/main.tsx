import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.tsx";
import { appPrefix } from "./api/prefix";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename={appPrefix() || undefined}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
