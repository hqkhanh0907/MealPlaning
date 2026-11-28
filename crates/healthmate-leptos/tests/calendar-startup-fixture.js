(() => {
  const cap = window.Capacitor,
    old = cap.nativePromise;
  const app = cap.PluginHeaders.find((header) => header.name === 'App');
  app.methods.find((method) => method.name === 'addListener').rtype = 'callback';
  const register = cap.nativeCallback;
  cap.nativeCallback = (plugin, method, options, callback) => {
    if (plugin === 'App' && method === 'addListener' && options?.eventName === 'backButton') {
      window.dispatchCalendarHardwareBack = () => callback({ canGoBack: true });
    }
    return register(plugin, method, options, callback);
  };
  const A = 'aaaaaaaaaaaaaaa',
    bound = { ownerId: A, generation: 'synthetic-dashboard-1', reason: '' };
  const now = new Date();
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  const nutrients = { calories: 200, protein: 15, carbs: 22, fat: 4, fiber: 2 };
  const foods = [
    {
      id: 'recipe',
      name: 'Phở thử',
      servings: 1,
      type: 'ingredient_based',
      source: 'custom',
      is_favorite: 1,
      image_url: null,
      meal_tag: 'lunch',
      description: null,
      created_at: today,
      updated_at: null,
      total_calories: 200,
      total_protein: 15,
      total_carbs: 22,
      total_fat: 4,
      total_fiber: 2,
    },
  ];
  const days = {},
    calls = (window.calendarPortCalls = []);
  window.calendarTestDays = days;
  let seq = 0;
  function makeDay(date) {
    return (days[date] ||= {
      id: 'day-' + date,
      date,
      target_calories: 1800,
      target_protein: 100,
      created_at: today,
      updated_at: null,
      meal_slots: ['breakfast', 'lunch', 'dinner', 'snack'].map((meal, i) => ({
        id: date + '-' + meal,
        day_plan_id: 'day-' + date,
        meal_type: meal,
        position: i,
        created_at: today,
        planned_dishes: [],
      })),
    });
  }
  function add(slot, id = 'p' + ++seq, servings = 1) {
    const r = {
      id,
      meal_slot_id: slot.id,
      dish_id: 'recipe',
      dish_name: 'Phở thử',
      servings,
      sort_order: slot.planned_dishes.length,
      is_completed: 0,
      completed_at: null,
      created_at: today,
      calories: null,
      protein: null,
      carbs: null,
      fat: null,
      fiber: null,
      effective_calories: 200 * servings,
      effective_protein: 15 * servings,
      effective_carbs: 22 * servings,
      effective_fat: 4 * servings,
      effective_fiber: 2 * servings,
    };
    slot.planned_dishes.push(r);
    return r;
  }
  function find(id) {
    for (const day of Object.values(days))
      for (const slot of day.meal_slots) {
        const index = slot.planned_dishes.findIndex((r) => r.id === id);
        if (index >= 0) return { day, slot, index, row: slot.planned_dishes[index] };
      }
    return null;
  }
  add(makeDay(today).meal_slots[1], 'first', 1);
  cap.nativePromise = async (p, m, o = {}, ...rest) => {
    if (p === 'MealPlanPhoto' && m === 'capture') {
      const result = await old(p, m, o, ...rest);
      window.calendarPhotoDate = o.date;
      return result;
    }
    if (p === 'MealPlanPhoto' && m === 'save') {
      const result = await old(p, m, o, ...rest);
      const day = makeDay(window.calendarPhotoDate || today);
      const row = add(
        day.meal_slots.find((slot) => slot.meal_type === o.mealType),
        o.captureId,
        1,
      );
      row.dish_name = o.portions[0].item.name;
      row.is_completed = 1;
      row.completed_at = today;
      for (const [key, n] of Object.entries(nutrients)) row[key] = n;
      return result;
    }
    if (p === 'MealPlanSync' && m === 'calendarDays') {
      calls.push({ op: 'read', start: o.start, end: o.end });
      return {
        ownerId: A,
        start: o.start,
        end: o.end,
        days: structuredClone(
          Object.values(days).filter((d) => d.date >= o.start && d.date <= o.end),
        ),
      };
    }
    if (p === 'MealPlanSync' && m === 'dashboardSummary') {
      const original = await old(p, m, o, ...rest),
        rows = (days[o.date]?.meal_slots || []).flatMap((s) => s.planned_dishes);
      original.totals = Object.fromEntries(
        Object.entries(nutrients).map(([n, v]) => [
          n,
          rows.reduce((x, r) => x + r.servings * v, 0),
        ]),
      );
      const pending = rows.find((x) => !x.is_completed);
      original.pendingMeal = pending
        ? { plannedDishId: pending.id, date: o.date, mealType: find(pending.id).slot.meal_type }
        : null;
      return original;
    }
    if (p === 'MealPlanCatalog' && m === 'apply' && o.command?.op === 'listDishes') {
      calls.push({ op: 'listDishes' });
      return { ...bound, value: structuredClone(foods) };
    }
    if (p === 'MealPlanMeals' && m === 'apply') {
      const c = o.command;
      calls.push({ ...c });
      const done = (value) => ({ ...bound, value });
      if (c.op === 'getOrCreateDay') return done(makeDay(c.date));
      if (c.op === 'listRecentLogged') return done(foods);
      if (c.op === 'addToDayMeal') {
        const day = Object.values(days).find((d) => d.id === c.dayId);
        return done(
          add(
            day.meal_slots.find((s) => s.meal_type === c.mealType),
            undefined,
            c.servings,
          ),
        );
      }
      if (c.op === 'copyPreviousWeek') return done({ copiedCount: 0, daysAffected: 0 });
      if (c.op === 'copyDayIntoEmpty') return done(0);
      if (c.op === 'replaceDatePlan') {
        const day = makeDay(c.date);
        for (const s of day.meal_slots)
          s.planned_dishes = s.planned_dishes.filter((p) => p.is_completed);
        for (const row of c.items)
          add(
            day.meal_slots.find((s) => s.meal_type === row.mealType),
            undefined,
            row.servings,
          );
        return done(c.items.length);
      }

      if (c.op === 'restorePlannedDish') {
        const slot = Object.values(days)
          .flatMap((d) => d.meal_slots)
          .find((s) => s.id === c.snapshot.meal_slot_id);
        return done(add(slot, c.snapshot.id, c.snapshot.servings));
      }
      const x = find(c.id);
      if (!x) return done(null);
      const r = x.row;
      if (c.op === 'getCopySource') return done({ ...r });
      if (c.op === 'deletePlannedDish') {
        x.slot.planned_dishes.splice(x.index, 1);
        return done({ ...r });
      }
      if (c.op === 'editServings') {
        r.servings = c.servings;
        for (const [k, v] of Object.entries(nutrients)) r['effective_' + k] = v * c.servings;
        return done(null);
      }
      if (c.op === 'markCompleted' || c.op === 'unmarkCompleted') {
        r.is_completed = Number(c.op === 'markCompleted');
        r.completed_at = r.is_completed ? today : null;
        for (const [k, v] of Object.entries(nutrients))
          r[k] = r.is_completed ? v * r.servings : null;
        return done(null);
      }
      if (c.op === 'movePlannedDish') {
        const target = Object.values(days)
          .flatMap((d) => d.meal_slots)
          .find((s) => s.id === c.slotId);
        x.slot.planned_dishes.splice(x.index, 1);
        r.meal_slot_id = target.id;
        target.planned_dishes.push(r);
        return done(null);
      }
    }
    if (p === 'MealPlanGroq' && m === 'generate') {
      const payload = JSON.stringify(o.payload);
      if (payload.includes('image_url') || payload.includes('daily_insight'))
        return old(p, m, o, ...rest);
      if (payload.includes('meal_plan_day') || payload.includes('Lập phần lịch ăn')) {
        calls.push({ op: 'dayAI' });
        return {
          status: 200,
          content: JSON.stringify({
            items: [{ dish_id: 'recipe', meal_type: 'dinner', servings: 1, reason: 'Thử nghiệm' }],
          }),
        };
      }
      calls.push({ op: 'menuAI' });
      return {
        status: 200,
        content: JSON.stringify({
          suggestions: [{ dish_id: 'recipe', servings: 1, reason: 'Thử nghiệm' }],
        }),
      };
    }
    return old(p, m, o, ...rest);
  };
})();
