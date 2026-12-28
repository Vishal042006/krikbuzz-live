'use strict';
const { createApp } = require('./src/app');
const port = Number(process.env.PORT || 3000);
const ctx = createApp();
const { server, startSimulator, startLiveData } = ctx;
// v23: on redeploy/restart (SIGTERM) flush pending store writes and close
// sockets cleanly instead of dropping the last balls/users on the floor.
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  try { ctx.stop(); } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
});
server.listen(port, () => {
  console.log(`Krikbuzz Live on http://localhost:${port}`);
  if (process.env.SIMULATOR !== 'off') startSimulator();
  startLiveData(); // no-op without CRICKET_API_KEY
});
