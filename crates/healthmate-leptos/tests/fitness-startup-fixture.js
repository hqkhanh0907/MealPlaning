(() => {
  if (sessionStorage.getItem('holdInitialManagementRead') === 'yes') {
    window.blockNextManagementList = true;
    sessionStorage.removeItem('holdInitialManagementRead');
  }
  const cap = window.Capacitor;
  const native = cap.nativePromise.bind(cap);
  const trace = (window.fitnessTestCalls = []);
  const owner = 'aaaaaaaaaaaaaaa',
    generation = 'synthetic-dashboard-1';
  const methods = ['binding', 'apply'].map((name) => ({ name, rtype: 'promise' }));
  cap.PluginHeaders.push({ name: 'MealPlanWorkout', methods });
  cap.PluginHeaders.find((h) => h.name === 'App').methods.find(
    (m) => m.name === 'addListener',
  ).rtype = 'callback';
  const register = cap.nativeCallback.bind(cap);
  cap.nativeCallback = (plugin, method, options, cb) => {
    if (plugin === 'App' && method === 'addListener' && options?.eventName === 'backButton')
      window.fitnessTestBack = () => {
        cb({ canGoBack: true });
        document.dispatchEvent(new Event('backbutton'));
      };
    return register(plugin, method, options, cb);
  };
  cap.nativePromise = async (p, m, o = {}, ...args) => {
    if (p !== 'MealPlanWorkout') return native(p, m, o, ...args);
    if (sessionStorage.getItem('dashboardRevoked') === 'yes')
      throw Object.assign(Error('Test session changed'), { code: 'workout_session_changed' });
    const binding = { ownerId: owner, generation, reason: '' };
    if (m === 'binding') return binding;
    const cmd = o.command;
    trace.push({ op: cmd.op, owner: o.ownerId, generation: o.generation });
    const id = '4ec81f01-c068-49fa-9ce7-4aeef4182fb0';
    let s = JSON.parse(sessionStorage.getItem('fitnessTestSession') ?? 'null'),
      value = null;
    if (cmd.op === 'fitnessHome') {
      if (window.fitnessTestHoldHome)
        await new Promise((resolve) => {
          window.fitnessTestFinishHome = resolve;
        });
      value = { plan: false, day: null, active: s, defaultPlace: null, last: [], exercises: [] };
    } else if (cmd.op === 'startFreeSession') {
      s = {
        id,
        origin: 'free',
        mode: 'free',
        status: 'active',
        training_day_name: 'Tập tự do',
        date: cmd.date,
        started_at: cmd.now,
        completed_at: null,
        place_id: null,
        total_volume: 0,
        duration_minutes: null,
        exercises: [],
      };
      sessionStorage.setItem('fitnessTestSession', JSON.stringify(s));
      value = id;
    } else if (cmd.op === 'getSession') value = s;
    else if (cmd.op === 'fitnessLastSets') value = [];
    return { ...binding, value };
  };
})();
