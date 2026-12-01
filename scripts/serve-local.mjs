// Runs the whole game locally (page + online rooms) without the Netlify CLI.
// Rooms are kept in memory. Open http://localhost:8888 in two browser windows to test.
import { createApp } from "../netlify/server/app.mjs";

process.env.COUP_STORE ??= "memory";
const port = Number(process.env.PORT || 8888);
const { server } = await createApp({ staticDir: new URL("../dist/", import.meta.url).pathname });
server.listen(port, () => console.log(`Coup running at http://localhost:${port}`));
