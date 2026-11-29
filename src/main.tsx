import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { PetOverlay } from "./pet/PetOverlay";
import { App } from "./panel/App";

const params = new URLSearchParams(window.location.search);
const isPetView = params.get("view") === "pet";

createRoot(document.getElementById("root")!).render(
  <StrictMode>{isPetView ? <PetOverlay /> : <App />}</StrictMode>
);
