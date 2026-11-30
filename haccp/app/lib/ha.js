const SIM_SENSORS = [
  { entity_id: 'sensor.sim_kuehlhaus', name: 'Simulation Kühlhaus', unit: '°C', base: 3.5 },
  { entity_id: 'sensor.sim_tiefkuehler', name: 'Simulation Tiefkühler', unit: '°C', base: -19 },
  { entity_id: 'sensor.sim_spuelmaschine', name: 'Simulation Spülmaschine', unit: '°C', base: 62 },
  { entity_id: 'sensor.sim_ausfall', name: 'Simulation Sensor ausgefallen', unit: '°C', base: null },
];

function createSimulatedClient({ now = () => Date.now() } = {}) {
  const valueOf = (s) => {
    if (s.base === null) return 'unavailable';
    const wobble = Math.sin(now() / 600000) * 0.8;
    return (s.base + wobble).toFixed(1);
  };
  const toState = (s) => ({
    entity_id: s.entity_id,
    state: valueOf(s),
    attributes: { friendly_name: s.name, unit_of_measurement: s.unit },
    last_updated: new Date(now()).toISOString(),
  });
  return {
    mode: 'simulation',
    async ping() { return { ok: true, message: 'Simulation' }; },
    async listSensors() { return SIM_SENSORS.map(toState); },
    async getState(entityId) {
      const s = SIM_SENSORS.find((x) => x.entity_id === entityId);
      return s ? toState(s) : null;
    },
    async fireEvent() { return { ok: true, simulated: true }; },
  };
}

function createSupervisorClient({ token, baseUrl = 'http://supervisor/core/api', fetchImpl = fetch }) {
  const call = async (path, options = {}) => {
    const res = await fetchImpl(`${baseUrl}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HA-API ${path}: HTTP ${res.status}`);
    return res.json();
  };
  return {
    mode: 'supervisor',
    async ping() {
      try {
        const r = await call('/config');
        return { ok: true, message: `Home Assistant ${r.version}` };
      } catch (e) {
        return { ok: false, message: e.message };
      }
    },
    async listSensors() {
      const all = await call('/states');
      return all.filter((s) => s.entity_id.startsWith('sensor.'));
    },
    getState: (entityId) => call(`/states/${encodeURIComponent(entityId)}`),
    fireEvent: (type, data) => call(`/events/${encodeURIComponent(type)}`, { method: 'POST', body: JSON.stringify(data || {}) }),
  };
}

module.exports = { createSimulatedClient, createSupervisorClient, SIM_SENSORS };
