import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/figtree/400.css";
import "@fontsource/figtree/600.css";
import "@fontsource/figtree/700.css";
import "./index.css";
import { getBridge } from "@/lib/bridge";
import { setBridge } from "@/lib/whiteboard/api";
import { App } from "./App";

void getBridge().then(b => {
  setBridge(b);
  ReactDOM.createRoot(document.getElementById("root")!).render(<App />);
});
