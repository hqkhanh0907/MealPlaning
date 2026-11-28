(() => {
  const cap = window.Capacitor;
  const original = cap.nativePromise.bind(cap);
  const ownerId = 'aaaaaaaaaaaaaaa';
  const generation = 'synthetic-dashboard-1';
  const other = '254ea5d2-78a2-4bb1-8d5f-823c2906c690';
  const current = '84f62e7d-430c-48c0-88a4-63ab4560679c';
  const sessions = [
    {
      id: current,
      label: 'Máy đang dùng',
      current: true,
      createdAt: '2026-11-28T00:00:00Z',
      expiresAt: '2026-12-28T00:00:00Z',
    },
    {
      id: other,
      label: 'Máy tính bảng thử',
      current: false,
      createdAt: '2026-11-27T00:00:00Z',
      expiresAt: '2026-12-27T00:00:00Z',
    },
  ];
  const calls = (window.settingsDeviceCalls = []);
  let configured = false;
  for (const [plugin, methods] of Object.entries({
    MealPlanSync: ['listDeviceSessions', 'revokeDeviceSession'],
    MealPlanGroq: ['configure', 'clear'],
  })) {
    const header = cap.PluginHeaders.find((entry) => entry.name === plugin);
    for (const name of methods) {
      if (!header.methods.some((method) => method.name === name))
        header.methods.push({ name, rtype: 'promise' });
    }
  }
  cap.nativePromise = async (plugin, method, options = {}) => {
    if (
      plugin === 'MealPlanGroq' &&
      method === 'status' &&
      !document.querySelector('[data-rust-startup=settings]')
    ) {
      return original(plugin, method, options);
    }
    if (
      (plugin === 'MealPlanGroq' && ['configure', 'clear', 'status'].includes(method)) ||
      (plugin === 'MealPlanSync' && ['listDeviceSessions', 'revokeDeviceSession'].includes(method))
    ) {
      const bound = options.ownerId === ownerId && options.generation === generation;
      calls.push({ plugin, method, bound });
      if (!bound) throw Error('Settings used a different native login');
      if (method === 'listDeviceSessions') return { devices: sessions };
      if (method === 'revokeDeviceSession') {
        if (options.id !== other) throw Error('Wrong device selected');
        sessions.splice(
          sessions.findIndex((row) => row.id === other),
          1,
        );
        return {};
      }
      if (method !== 'status') configured = method === 'configure';
      return { configured };
    }
    return original(plugin, method, options);
  };
})();
