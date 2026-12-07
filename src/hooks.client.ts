import type { HandleClientError } from "@sveltejs/kit";
import { applyStartupProfilePreference } from "$lib/services/storage";

export const handleError: HandleClientError = ({ error, status, message }) => {
  console.error(`SvelteKit error (${status}):`, error, message);
  // The error page renders the localized generic body; don't leak an English
  // sentence from the hook.
  return { message: "" };
};

export function init() {
  applyStartupProfilePreference();

  window.addEventListener("error", (e) => {
    console.error("Uncaught error:", e.error ?? e.message);
  });

  window.addEventListener("unhandledrejection", (e) => {
    console.error("Unhandled promise rejection:", e.reason);
  });
}
