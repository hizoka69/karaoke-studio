export function getApiBase() {
  if (typeof window === "undefined") return "http://localhost:8765";
  const { protocol, hostname } = window.location;
  if (protocol === "http:" || protocol === "https:") {
    return `${protocol}//${hostname}:8765`;
  }
  return "http://localhost:8765";
}

export const API = getApiBase();
