(() => {
  const cap = window.Capacitor;
  const native = cap.nativePromise.bind(cap);
  const app = cap.PluginHeaders.find((header) => header.name === 'App');
  app.methods.find((method) => method.name === 'addListener').rtype = 'callback';
  const register = cap.nativeCallback.bind(cap);
  cap.nativeCallback = (plugin, method, options, callback) => {
    if (plugin === 'App' && method === 'addListener' && options?.eventName === 'backButton') {
      window.dispatchManagementHardwareBack = () => callback({ canGoBack: true });
    }
    return register(plugin, method, options, callback);
  };
  const sync = cap.PluginHeaders.find((header) => header.name === 'MealPlanSync');
  sync.methods.push({ name: 'catalogRead', rtype: 'promise' });
  const base = {
    category: 'Đậu & Hạt',
    unit: 'g',
    calories: 150,
    protein: 8,
    carbs: 20,
    fat: 3,
    fiber: 4,
    source: 'manual',
    created_at: '2026-11-28T00:00:00Z',
    updated_at: null,
  };
  const ingredients = [
    { ...base, id: 'ingredient-mung', name: 'Đậu xanh đối chiếu' },
    { ...base, id: 'ingredient-rice', name: 'Gạo đối chiếu', category: 'Ngũ cốc' },
  ];
  const dishes = [
    {
      id: 'dish-mung',
      name: 'Canh đậu đối chiếu',
      type: 'ingredient_based',
      source: 'custom',
      servings: 2,
      is_favorite: 0,
      total_calories: 150,
      total_protein: 8,
      total_carbs: 20,
      total_fat: 3,
      total_fiber: 4,
      created_at: base.created_at,
      updated_at: null,
    },
  ];
  const calls = (window.managementTestCalls = []);
  cap.nativePromise = async (plugin, method, options = {}, ...rest) => {
    const command = options.command ?? {};
    if (
      plugin === 'MealPlanProfile' &&
      method === 'binding' &&
      sessionStorage.getItem('dashboardRevoked') === 'yes'
    ) {
      throw Object.assign(Error('Test session changed'), { code: 'profile_session_changed' });
    }
    if (plugin === 'MealPlanSync' && method === 'catalogRead') {
      calls.push({ plugin, op: command.op, query: command.query, id: command.id });
      if (command.op === 'list' && window.blockNextManagementList) {
        window.blockNextManagementList = false;
        await new Promise((resolve) => {
          window.finishManagementOpen = resolve;
        });
      }
      if (command.query === 'Chờ đổi phiên') {
        await new Promise((resolve) => {
          window.finishManagementRead = resolve;
        });
      }
      const value =
        command.op === 'getById'
          ? (ingredients.find((row) => row.id === command.id) ?? null)
          : command.op === 'countDishReferences'
            ? 0
            : ingredients.filter((row) =>
                row.name.toLowerCase().includes((command.query ?? '').toLowerCase()),
              );
      return { ownerId: options.ownerId, op: command.op, value: structuredClone(value) };
    }
    if (plugin === 'MealPlanCatalog' && method === 'apply') {
      calls.push({ plugin, op: command.op, query: command.query, id: command.id });
      const value =
        command.op === 'countPlannedDishReferences'
          ? 0
          : dishes.filter((row) =>
              row.name.toLowerCase().includes((command.query ?? '').toLowerCase()),
            );
      return { ownerId: options.ownerId, generation: options.generation, reason: '', value };
    }
    return native(plugin, method, options, ...rest);
  };
})();
