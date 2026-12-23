// Local dev launcher: the API/WS server uses port 8787 so Vite can keep port 3000.
// Production (Docker, hosts) starts server/index.ts directly and uses PORT || 3000.
process.env.PORT ||= '8787';
await import('./index.js');
