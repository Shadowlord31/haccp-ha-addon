const path = require('node:path');
const { openDb } = require('./lib/db');
const { createSimulatedClient, createSupervisorClient } = require('./lib/ha');
const { createApp } = require('./app');
const pkg = require('./package.json');

const token = process.env.SUPERVISOR_TOKEN;
const devMode = process.env.DEV_MODE === '1' || !token;
const dataDir = process.env.DATA_DIR || path.join(__dirname, '.dev-data');
const port = Number(process.env.PORT || 8099);

const db = openDb(dataDir);
const ha = devMode ? createSimulatedClient() : createSupervisorClient({ token });
const app = createApp({ db, ha, version: pkg.version, devMode, dataDir });

app.locals.ctx.sensors.start();
app.locals.ctx.exports.start();
app.listen(port, () => {
  console.log(`HACCP ${pkg.version} läuft auf Port ${port} (${devMode ? 'Entwicklungsmodus, simulierte Sensoren' : 'Home Assistant'})`);
});
