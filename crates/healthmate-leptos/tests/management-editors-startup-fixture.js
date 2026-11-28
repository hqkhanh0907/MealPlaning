(() => {
  const cap = window.Capacitor,
    native = cap.nativePromise.bind(cap);
  const sync = cap.PluginHeaders.find((p) => p.name === 'MealPlanSync');
  if (!sync.methods.some((m) => m.name === 'catalogRead'))
    sync.methods.push({ name: 'catalogRead', rtype: 'promise' });
  const bean = '2cebebed-665b-404a-8e12-3161a12b05e6',
    recipe = '31923817-2d8f-4d42-8698-4dc3a96c0be7';
  const initial = {
    ingredients: [
      {
        id: bean,
        name: 'Đậu xanh kiểm thử',
        category: 'Đậu & Hạt',
        calories: 100,
        protein: 8,
        carbs: 20,
        fat: 2,
        fiber: 3,
        source: 'manual',
        created_at: '2026-11-29',
        updated_at: null,
      },
    ],
    dishes: [
      {
        id: recipe,
        name: 'Canh đậu kiểm thử',
        type: 'ingredient_based',
        source: 'custom',
        description: null,
        servings: 2,
        meal_tag: null,
        image_url: null,
        is_favorite: 0,
        created_at: '2026-11-29',
        updated_at: null,
        ingredients: [
          {
            ingredient_id: bean,
            ingredient_name: 'Đậu xanh kiểm thử',
            gram_weight: 100,
            sort_order: 0,
          },
        ],
      },
    ],
    writes: [],
    ai: [],
  };
  const read = () =>
    JSON.parse(sessionStorage.getItem('managementEditorFixture') || JSON.stringify(initial));
  const persist = (state) =>
    sessionStorage.setItem('managementEditorFixture', JSON.stringify(state));
  const name = (s) =>
    String(s ?? '')
      .trim()
      .toLocaleLowerCase('vi');
  const summary = (dish, state) => {
    const nutrients = {};
    for (const macro of ['calories', 'protein', 'carbs', 'fat', 'fiber']) {
      nutrients['total_' + macro] =
        dish.ingredients.reduce(
          (n, i) =>
            n +
            ((state.ingredients.find((x) => x.id === i.ingredient_id)?.[macro] ?? 0) *
              i.gram_weight) /
              100,
          0,
        ) / dish.servings;
    }
    return { ...dish, ...nutrients };
  };
  window.readManagementEditorFixture = read;
  cap.nativePromise = async (p, m, o = {}, ...rest) => {
    const c = o.command ?? {},
      state = read();
    if (p === 'MealPlanSync' && m === 'catalogRead') {
      let value;
      if (c.op === 'getById') value = state.ingredients.find((row) => row.id === c.id) ?? null;
      else if (c.op === 'countDishReferences')
        value = state.dishes.filter((d) =>
          d.ingredients.some((i) => i.ingredient_id === c.id),
        ).length;
      else if (c.op === 'findRecentlyUsed') value = state.ingredients.slice(0, c.limit);
      else if (c.op === 'findByIds')
        value = c.ids.flatMap((id) => state.ingredients.filter((i) => i.id === id));
      else if (c.op === 'findByExactName')
        value = state.ingredients.find((i) => name(i.name) === name(c.name)) ?? null;
      else
        value = state.ingredients.filter((i) => !c.query || name(i.name).includes(name(c.query)));
      return { ownerId: o.ownerId, op: c.op, value };
    }
    if (p === 'MealPlanCatalog' && m === 'apply') {
      let value = null;
      switch (c.op) {
        case 'listDishes':
        case 'searchDishes':
          value = state.dishes
            .filter((d) => !c.query || name(d.name).includes(name(c.query)))
            .map((d) => summary(d, state));
          break;
        case 'getRecipe': {
          const d = state.dishes.find((x) => x.id === c.id);
          value = d ? summary(d, state) : null;
          break;
        }
        case 'findDishByName':
          value = state.dishes.find((d) => name(d.name) === name(c.name)) ?? null;
          break;
        case 'countPlannedDishReferences':
          value = 0;
          break;
        case 'dishesUsingIngredient':
          value = state.dishes
            .filter((d) => d.ingredients.some((i) => i.ingredient_id === c.id))
            .map((d) => summary(d, state));
          break;
        case 'insertIngredient': {
          if (state.ingredients.some((x) => x.id === c.id))
            throw Error('UNIQUE constraint failed: ingredient.id');
          value = { id: c.id, ...c.data, created_at: '2026-11-29', updated_at: null };
          state.ingredients.push(value);
          break;
        }
        case 'updateIngredient': {
          const i = state.ingredients.find((x) => x.id === c.id);
          if (!i) throw Error('Missing ingredient.');
          Object.assign(i, c.data, { source: 'manual' });
          break;
        }
        case 'deleteIngredient':
          state.ingredients = state.ingredients.filter((x) => x.id !== c.id);
          break;
        case 'insertRecipe':
        case 'updateRecipe': {
          const old = state.dishes.find((x) => x.id === c.id);
          if (old && c.op === 'insertRecipe') throw Error('Duplicate recipe.');
          const row = {
            ...old,
            ...c.data,
            id: c.id,
            source: 'custom',
            is_favorite: 0,
            ingredients: c.items.map((x, index) => ({
              ...x,
              sort_order: index,
              ingredient_name: state.ingredients.find((i) => i.id === x.ingredient_id)?.name,
            })),
          };
          state.dishes = state.dishes.filter((x) => x.id !== c.id);
          state.dishes.push(row);
          break;
        }
        case 'deleteRecipe':
          state.dishes = state.dishes.filter((x) => x.id !== c.id);
          break;
        case 'applyRecipeIngredients': {
          const createdIngredientIds = [],
            dishIngredients = [];
          for (const i of c.items) {
            let id = i.id;
            if (i.new) {
              const n = i.new;
              const existing = state.ingredients.find((row) => name(row.name) === name(n.name));
              id = existing?.id ?? i.newId;
              if (!existing) {
                state.ingredients.push({
                  id,
                  name: n.name,
                  category: n.category,
                  calories: n.caloriesPer100g,
                  protein: n.proteinPer100g,
                  carbs: n.carbsPer100g,
                  fat: n.fatPer100g,
                  fiber: n.fiberPer100g,
                  source: 'ai',
                  created_at: '2026-11-29',
                  updated_at: null,
                });
                createdIngredientIds.push(id);
              }
            }
            dishIngredients.push({
              ingredient_id: id,
              gram_weight: i.grams,
              sort_order: dishIngredients.length,
            });
          }
          value = { createdIngredientIds, dishIngredients };
          break;
        }
        default:
          return native(p, m, o, ...rest);
      }
      if (/^(insert|update|delete|applyRecipeIngredients)/.test(c.op)) {
        if (c.op === 'applyRecipeIngredients') {
          state.applyRequests = (state.applyRequests ?? 0) + 1;
          (state.applyIds ??= []).push(c.items.map((item) => item.newId ?? item.id));
        }
        if (c.op !== 'applyRecipeIngredients' || value.createdIngredientIds.length)
          state.writes.push({ op: c.op, id: c.id });
        persist(state);
        if (window.dropManagementEditorAck === c.op) {
          window.dropManagementEditorAck = null;
          throw Error('Mất phản hồi sau khi ghi');
        }
      }
      return { ownerId: o.ownerId, generation: o.generation, reason: o.reason ?? '', value };
    }
    if (p === 'MealPlanGroq' && m === 'generate') {
      const kind = o.payload?.response_format?.json_schema?.name;
      if (kind === 'dish_autofill' || kind === 'ingredient_lookup') {
        state.ai.push(kind);
        persist(state);
        const response =
          kind === 'ingredient_lookup'
            ? {
                name: 'Đậu xanh kiểm thử',
                category: 'Đậu & Hạt',
                calories: 97,
                protein: 8,
                carbs: 19,
                fat: 2,
                fiber: 3,
                confidence: 'high',
              }
            : {
                ingredients: [
                  {
                    name: 'Cà chua kiểm thử',
                    category: 'Rau củ',
                    gram_weight: 80,
                    calories_per_100g: 25,
                    protein_per_100g: 1,
                    carbs_per_100g: 5,
                    fat_per_100g: 0,
                    fiber_per_100g: 2,
                    confidence: 'high',
                  },
                ],
              };
        return { status: 200, content: JSON.stringify(response) };
      }
    }
    return native(p, m, o, ...rest);
  };
})();
