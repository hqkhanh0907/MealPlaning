(() => {
  const scenario = sessionStorage.getItem('dashboardScenario') || 'normal';
  const A = 'aaaaaaaaaaaaaaa',
    G = 'synthetic-dashboard-1';
  const user = { id: A, name: 'An QA', username: 'an_qa' };
  const totals = { calories: 200, protein: 17, carbs: 22, fat: 5, fiber: 1 };
  const profile = {
    id: 'c0b15b99-543e-4c30-8ae9-a903abdc0891',
    birth_date: '1993-04-06',
    gender: 'male',
    weight_kg: 65,
    height_cm: 170,
    goal: 'maintain',
    fitness_level: 'beginner',
    activity_factor: 1.2,
    bmr: 1500,
    tdee: 1800,
    target_calories: 1800,
    target_protein: 100,
    target_carbs: 200,
    target_fat: 60,
    calorie_target_mode: 'manual',
    protein_target_mode: 'manual',
    notif_morning: 0,
    notif_lunch: 0,
    notif_evening: 0,
    notif_weekly: 0,
    onboarding_completed: 1,
    theme: 'light',
  };
  const actor = { ownerId: A, generation: G, reason: '' };
  const dish = {
    id: 'pending-dish',
    dish_id: 'fixture-recipe',
    meal_slot_id: 'lunch',
    dish_name: 'Món đang chờ',
    sort_order: 0,
    servings: 1,
    is_completed: 0,
    completed_at: null,
    created_at: '2026-11-28',
    calories: null,
    protein: null,
    carbs: null,
    fat: null,
    fiber: null,
    effective_calories: 220,
    effective_protein: 12,
    effective_carbs: 25,
    effective_fat: 6,
    effective_fiber: 1,
  };
  const issued = {};
  if (scenario === 'pending-photo')
    for (const [id, state] of [
      ['saved-fixture', 'ready'],
      ['waiting-fixture', 'waiting'],
    ])
      issued[id] = {
        ownerId: A,
        date: '2026-11-23',
        mealType: 'dinner',
        captureId: id,
        state,
        requiresConfirmation: state === 'ready',
      };
  let saveAttempts = 0;
  let savedDish = null;
  const trace = (window.dashboardCalls = []);
  const names = {
    MealPlanAccount: ['capability', 'identity'],
    MealPlanSync: [
      'initializeDatabase',
      'status',
      'dashboardSummary',
      'calendarDays',
      'lifecycleContext',
      'syncNow',
      'session',
      'initializeWorkspace',
      'cleanupAiLogs',
    ],
    MealPlanGroq: ['status', 'generate'],
    MealPlanProfile: ['binding', 'apply'],
    MealPlanMeals: ['binding', 'apply'],
    MealPlanSeed: ['binding', 'apply'],
    MealPlanPhoto: ['capture', 'pending', 'read', 'discard', 'save'],
    MealPlanCatalog: ['binding', 'apply'],
    CapacitorSQLite: [
      'isDBOpen',
      'isTransactionActive',
      'query',
      'run',
      'execute',
      'executeSet',
      'open',
      'retrieveConnection',
      'createConnection',
      'getVersion',
      'checkConnectionsConsistency',
    ],
    LocalNotifications: ['checkPermissions', 'requestPermissions', 'cancel', 'schedule'],
    App: ['addListener', 'removeListener', 'exitApp'],
    Network: ['getStatus', 'addListener', 'removeListener'],
    StatusBar: ['setStyle', 'setBackgroundColor'],
    SplashScreen: ['hide'],
  };
  window.androidBridge = {};
  window.Capacitor = {
    PluginHeaders: Object.entries(names).map(([name, methods]) => ({
      name,
      methods: methods.map((name) => ({ name, rtype: 'promise' })),
    })),
    nativePromise: async (p, m, o = {}) => {
      trace.push({
        p,
        m,
        op: o.command?.op,
        cleanup: typeof o.statement === 'string' && o.statement.includes('DELETE FROM ai_chat_log'),
        ...(p === 'MealPlanPhoto'
          ? {
              capture: o.captureId,
              confirm: o.confirmSameOwner,
              meal: o.mealType,
              ...(m === 'save' ? { rows: o.portions?.map((r) => [r.item.name, r.grams]) } : {}),
            }
          : {}),
      });
      const date = o.date || new Date().toLocaleDateString('en-CA');
      if (p === 'MealPlanAccount')
        return m === 'capability'
          ? { supported: true }
          : sessionStorage.getItem('dashboardRevoked') === 'yes'
            ? { identity: null }
            : { identity: user, generation: G };
      if (p === 'MealPlanSync') {
        if (m === 'initializeDatabase') return { ownerId: A, database: o.database, version: 13 };
        if (m === 'dashboardSummary' && scenario === 'read-error')
          throw Object.assign(Error('local read failed'), { code: 'dashboard_read_failed' });
        if (m === 'dashboardSummary' && scenario === 'missing')
          throw Object.assign(Error('QA unavailable'), { code: 'UNIMPLEMENTED' });
        if (m === 'dashboardSummary')
          return {
            ownerId: A,
            date,
            profile,
            totals,
            loggedTotals: totals,
            pendingMeal:
              scenario === 'pending-meal'
                ? { date, mealType: 'lunch', plannedDishId: dish.id }
                : null,
            weight: { currentKg: 65, source: 'profile', date: null, deltaKg: null },
            streakDays: 2,
            workout: {
              currentWeekVolume: 150,
              previousWeekVolume: 65,
              workoutStreakWeeks: 3,
              weeklyAvgWeightKg: null,
              weightSource: null,
              volumeByMuscle: [],
              strength: [],
            },
            lastSession: null,
          };
        if (m === 'calendarDays')
          return {
            ownerId: A,
            start: o.start,
            end: o.end,
            days: [
              {
                id: 'fixture-day',
                date: o.start,
                target_calories: 1800,
                target_protein: 100,
                created_at: '2026-11-28T00:00:00Z',
                meal_slots:
                  scenario === 'pending-meal' || savedDish
                    ? [
                        {
                          id: 'lunch',
                          day_plan_id: 'fixture-day',
                          meal_type: 'lunch',
                          position: 1,
                          created_at: o.start,
                          planned_dishes: [savedDish ?? dish],
                        },
                      ]
                    : [],
              },
            ],
          };
        return {
          ownerId: A,
          generation: G,
          status: 'idle',
          remoteRevision: 0,
          reason: '',
          days: [],
          profile,
        };
      }
      if (p === 'MealPlanProfile') return m === 'binding' ? actor : { ...actor, value: profile };
      if (p === 'MealPlanMeals') {
        if (m === 'binding') return actor;
        if (m === 'apply' && o.command?.op === 'listRecentLogged') return { ...actor, value: [] };
        if (m === 'apply' && o.command?.op === 'getOrCreateDay')
          return {
            ...actor,
            value: {
              id: 'fixture-day',
              date: o.command.date,
              target_calories: 1800,
              target_protein: 100,
              created_at: '2026-11-28T00:00:00Z',
            },
          };
        throw Error('Unknown meal fixture operation: ' + (o.command?.op ?? m));
      }
      if (p === 'MealPlanSeed')
        return m === 'binding' ? actor : { ...actor, value: { ingredients: 0, dishes: 0 } };
      if (p === 'MealPlanGroq') {
        if (m === 'status') return { configured: true };
        if (scenario === 'held-insight')
          await new Promise((r) => {
            window.dashboardFinishInsight = r;
          });
        const hasImage = o.payload?.messages?.some(
          (x) => Array.isArray(x.content) && x.content.some((c) => c.type === 'image_url'),
        );
        return {
          status: 200,
          content: JSON.stringify(
            hasImage
              ? {
                  overall_confidence: 'high',
                  image_quality_warning: null,
                  items: [
                    {
                      name: 'Bún QA',
                      estimated_grams: 100,
                      calories: 150,
                      protein: 12,
                      carbs: 19,
                      fat: 3,
                      fiber: 2,
                      confidence: 'high',
                      warning: null,
                    },
                  ],
                }
              : {
                  tone: 'success',
                  title: 'Ghi nhận thử',
                  body: 'Đã ghi một bữa.',
                  action: 'Xem Lịch ăn',
                },
          ),
        };
      }
      if (p === 'MealPlanPhoto') {
        if (m === 'capture') {
          const id = 'f3346457-c131-4366-9a64-dc3be85c88ba';
          issued[id] = {
            ownerId: A,
            date: o.date,
            mealType: o.mealType,
            captureId: id,
            state: 'ready',
            requiresConfirmation: false,
          };
          return { captureId: id };
        }
        if (m === 'pending') return { ownerId: A, items: Object.values(issued) };
        if (m === 'read')
          return { ...issued[o.captureId], image: { data: 'YQ==', mimeType: 'image/png' } };
        if (m === 'save' && scenario === 'pending-photo' && saveAttempts++ === 0)
          throw Error('fixture write failed');
        if (m === 'save')
          savedDish = {
            ...dish,
            id: 'photo-receipt-dish',
            dish_name: o.portions[0].item.name,
            is_completed: 1,
            calories: 150,
            protein: 12,
            carbs: 19,
            fat: 3,
            fiber: 2,
            completed_at: '2026-11-28T12:00:00Z',
          };
        if (m === 'save' || m === 'discard') {
          delete issued[o.captureId];
          return {};
        }
      }
      if (p === 'CapacitorSQLite') {
        if (m === 'isDBOpen') return { result: true };
        if (m === 'isTransactionActive') return { result: false };
        if (m === 'query') return { values: [] };
        return { changes: { changes: 0 } };
      }
      if (p === 'Network')
        return {
          connected: scenario !== 'offline',
          connectionType: scenario === 'offline' ? 'none' : 'wifi',
        };
      if (p === 'LocalNotifications' && m === 'checkPermissions') return { display: 'denied' };
      if (p === 'MealPlanCatalog') return m === 'binding' ? actor : { ...actor, value: [] };
      return {};
    },
    nativeCallback: (p, m, o) => {
      trace.push({ p, m, op: o?.eventName });
      return 'qa-' + trace.length;
    },
  };
})();
