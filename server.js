'use strict';
const { createApp } = require('./src/app');
const port = Number(process.env.PORT || 3000);
const { server, startSimulator } = createApp();
server.listen(port, () => {
  console.log(`Krikbuzz Live on http://localhost:${port}`);
  if (process.env.SIMULATOR !== 'off') startSimulator();
});
