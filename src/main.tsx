import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary";

/**
 * Les e-mails Auth (invitation / reset MDP) redirigent souvent vers la Site URL (= `/`).
 * On bascule vers `/admin` en gardant le hash/query, AVANT que React charge,
 * pour que le formulaire « choisir un mot de passe » s’affiche.
 */
(() => {
  const { pathname, hash, search } = window.location;
  if (pathname !== "/" && pathname !== "") return;

  const fromHash = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const fromQuery = new URLSearchParams(search);
  const type = fromHash.get("type") ?? fromQuery.get("type");
  const hasAuthPayload =
    fromHash.has("access_token") ||
    fromHash.has("refresh_token") ||
    fromQuery.has("code") ||
    type === "invite" ||
    type === "recovery" ||
    type === "signup" ||
    type === "magiclink" ||
    type === "email";

  if (hasAuthPayload) {
    window.location.replace(`/admin${search}${hash}`);
  }
})();

/** En dev, le navigateur met souvent le favicon en cache : on force une URL unique. */
if (import.meta.env.DEV) {
  const bust = `?t=${Date.now()}`;
  document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((el) => {
    const href = el.getAttribute("href");
    if (href?.includes("favicon.ico") || href?.includes("logo.png")) {
      const base = href.split("?")[0];
      el.setAttribute("href", `${base}${bust}`);
    }
  });
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}
