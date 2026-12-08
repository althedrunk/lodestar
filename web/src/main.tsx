import "@fontsource-variable/sora";
import "@fontsource-variable/geist";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { apply } from "./prefs.ts";

apply();

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
