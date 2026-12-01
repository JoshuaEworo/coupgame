// Netlify Server entry point. Netlify runs this file and routes /api/* here
// (see [server] in netlify.toml). It listens on PORT so WebSockets work.
import { createApp } from "./app.mjs";

const { server, shutdown } = await createApp();
server.listen(process.env.PORT || 8787);

let closing = false;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await shutdown().catch(() => {});
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
