import "@fontsource-variable/sora";
import "@fontsource-variable/geist";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { GuestPage } from "./pages/Guest.tsx";
import { apply } from "./prefs.ts";

apply();

// The page guests get from the code on the TV stands apart from the site: it needs no sign-in
// and has none of the rest around it.
const guest = location.pathname === "/guest";
createRoot(document.getElementById("root")!).render(<StrictMode>{guest ? <GuestPage /> : <App />}</StrictMode>);
