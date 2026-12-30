// Static hosting (GitHub Pages) has no brain server behind it. In that
// build the visitor's hand puppet works alone, and `?local` connects to a
// brain server running on the visitor's own machine.
const isStaticDemo = import.meta.env.VITE_STATIC_DEMO === "1";
const useLocalServer = isStaticDemo && new URLSearchParams(location.search).has("local");

/** False when the page has no server to talk to, so the AI puppet is off. */
export const hasBrainServer = !isStaticDemo || useLocalServer;

export function brainUrl(brainSize: string): string {
  if (useLocalServer) return `ws://localhost:3001/ws?brain=${brainSize}`;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws?brain=${brainSize}`;
}
