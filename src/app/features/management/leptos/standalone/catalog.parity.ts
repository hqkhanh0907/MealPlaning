import { loadLeptosModule } from '../../../../core/leptos-module';
import { INGREDIENT_CATEGORIES } from '../../../../core/models/management.constants';

interface Session {
  enter(): Promise<void>;
  action(kind: string, value: string): Promise<void>;
  snapshot(): string;
  back(): boolean;
  detach(): void;
  free(): void;
}
async function fixture(
  block?: (op: string, args: Record<string, unknown>) => Promise<void>,
): Promise<{
  session: Session;
  calls: { op: string; args: Record<string, unknown> }[];
  tab: () => string;
  ui: () => Record<string, unknown>;
  limit: (n: number) => number;
  expire: () => boolean;
}> {
  const wasm = await loadLeptosModule();
  if (!('openStandaloneManagement' in wasm) || typeof wasm.openStandaloneManagement !== 'function')
    throw Error('Missing Rust Management catalogue');
  const calls: { op: string; args: Record<string, unknown> }[] = [];
  let current = true,
    refs = 0,
    rendered: Record<string, unknown> = {};
  const ingredient = { id: 'i', name: 'Đậu', category: 'Đậu & Hạt', source: 'manual' };
  const dish = {
    id: 'd',
    name: 'Cơm đậu',
    type: 'ingredient_based',
    source: 'custom',
    servings: 2,
    total_calories: 50,
    total_protein: 4,
    total_carbs: 6.5,
    total_fat: 1,
  };
  const bridge = async (op: string, json: string): Promise<unknown> => {
    const args = JSON.parse(json);
    calls.push({ op, args });
    if (op === 'current') return current;
    if (op === 'render') {
      rendered = args;
      return;
    }
    if (block && (op === 'list' || op === 'count' || op === 'remove')) await block(op, args);
    if (op === 'list') return args.tab === 'ingredients' ? [ingredient] : [dish];
    if (op === 'count') return refs;
    if (op === 'navigate') return true;
    return null;
  };
  const session = wasm.openStandaloneManagement(
    JSON.stringify(['Tất cả', ...INGREDIENT_CATEGORIES]),
    bridge,
  ) as Session;
  return {
    session,
    calls,
    tab: () => JSON.parse(session.snapshot()).catalog.tab,
    ui: () => rendered,
    limit: (n: number) => (refs = n),
    expire: () => (current = false),
  };
}
describe('Management standalone catalogue', () => {
  it('preserves separate queries, editor routes, blocked references and committed deletion', async () => {
    const f = await fixture(),
      s = f.session;
    try {
      await s.enter();
      expect(f.tab()).toBe('ingredients');
      await s.action('searchIngredients', '  Đậu  ');
      expect(f.calls.filter((c) => c.op === 'list').at(-1)?.args['query']).toBe('Đậu');
      await s.action('filter', 'Đậu & Hạt');
      await s.action('ingredientOptions', 'i');
      f.limit(2);
      await s.action('askDelete', '');
      await s.action('confirmDelete', '');
      expect(f.tab()).toBe('dishes');
      expect(f.calls.some((c) => c.op === 'remove')).toBeFalse();
      await s.action('create', '');
      await s.action('aiDish', '');
      expect(f.calls.filter((c) => c.op === 'navigate').at(-1)?.args['url']).toBe(
        '/tabs/management/dish/new?mode=ai',
      );
      await s.action('editDish', 'd');
      expect(f.calls.filter((c) => c.op === 'navigate').at(-1)?.args['url']).toBe(
        '/tabs/management/dish/edit/d',
      );
      await s.action('tab', 'ingredients');
      expect(JSON.parse(s.snapshot()).catalog.query).toBe('  Đậu  ');
      await s.action('editIngredient', 'i');
      expect(f.calls.filter((c) => c.op === 'navigate').at(-1)?.args['url']).toBe(
        '/tabs/management/ingredient/edit/i',
      );
      f.limit(0);
      await s.action('ingredientOptions', 'i');
      await s.action('askDelete', '');
      await s.action('confirmDelete', '');
      expect(f.calls.filter((c) => c.op === 'remove').map((c) => c.args['id'])).toEqual(['i']);
      expect(f.calls.filter((c) => c.op === 'changed').length).toBe(1);
    } finally {
      s.free();
    }
  });
  it('keeps all three catalogue overlays open on Android Back before and after returning from an editor', async () => {
    const f = await fixture(),
      s = f.session;
    const state = (): { catalog: { menu: boolean }; overlay: { kind: string } | null } =>
      JSON.parse(s.snapshot());
    try {
      await s.enter();
      await s.action('tab', 'dishes');
      for (const phase of ['beforeEditor', 'afterEditor']) {
        if (phase === 'afterEditor') {
          await s.action('editDish', 'd');
          s.detach();
          await s.enter();
        }
        await s.action('create', '');
        expect(s.back()).toBeTrue();
        expect(state().catalog.menu)
          .withContext(phase + ' create menu')
          .toBeTrue();
        await s.action('closeCreate', '');
        expect(state().catalog.menu).toBeFalse();
        await s.action('dishOptions', 'd');
        expect(s.back()).toBeTrue();
        expect(state().overlay?.kind)
          .withContext(phase + ' options')
          .toBe('options');
        await s.action('dismiss', '');
        expect(state().overlay).toBeNull();
        await s.action('dishOptions', 'd');
        await s.action('askDelete', '');
        expect(s.back()).toBeTrue();
        expect(state().overlay?.kind)
          .withContext(phase + ' confirm')
          .toBe('confirm');
        await s.action('dismiss', '');
        expect(state().overlay).toBeNull();
      }
      expect(f.calls.filter((c) => c.op === 'remove')).toEqual([]);
    } finally {
      s.free();
    }
  });
  it('discards stale reference results after dismissal and blocks duplicate confirmation', async () => {
    let allow!: () => void,
      arrived!: () => void,
      stop: 'count' | 'remove' = 'count';
    const blocked = (): Promise<void> =>
      new Promise((resolve) => {
        allow = resolve;
        arrived();
      });
    let reached = new Promise<void>((r) => (arrived = r));
    const f = await fixture(async (op) => {
        if (op === stop) await blocked();
      }),
      s = f.session;
    try {
      await s.enter();
      await s.action('ingredientOptions', 'i');
      const first = s.action('askDelete', '');
      await reached;
      expect(JSON.parse(s.snapshot()).overlay.count).toBeNull();
      await s.action('confirmDelete', '');
      expect(f.calls.some((c) => c.op === 'remove')).toBeFalse();
      expect(s.back()).toBeTrue();
      expect(JSON.parse(s.snapshot()).overlay.count).toBeNull();
      await s.action('dismiss', '');
      allow();
      await first;
      expect(JSON.parse(s.snapshot()).overlay).toBeNull();
      stop = 'remove';
      reached = new Promise<void>((r) => (arrived = r));
      await s.action('ingredientOptions', 'i');
      await s.action('askDelete', '');
      const a = s.action('confirmDelete', '');
      await reached;
      await s.action('confirmDelete', '');
      expect(f.calls.filter((c) => c.op === 'remove').length).toBe(1);
      allow();
      await a;
      expect(f.calls.filter((c) => c.op === 'changed').length).toBe(1);
    } finally {
      s.free();
    }
  });
  it('retains the new search and suppresses late work from a previous session', async () => {
    let allow!: () => void, arrived!: () => void;
    const reached = new Promise<void>((r) => (arrived = r));
    const f = await fixture(async (op, args) => {
        if (op === 'list' && args['query'] === 'old') {
          arrived();
          await new Promise<void>((r) => (allow = r));
        }
      }),
      s = f.session;
    try {
      await s.enter();
      const first = s.action('searchIngredients', 'old');
      await reached;
      await s.action('searchIngredients', 'new');
      const renders = f.calls.filter((c) => c.op === 'render').length;
      allow();
      await first;
      expect(f.calls.filter((c) => c.op === 'render').length).toBe(renders);
      expect(JSON.parse(s.snapshot()).catalog.query).toBe('new');
      f.expire();
      await s.action('create', '');
      expect(f.calls.some((c) => c.op === 'navigate')).toBeFalse();
    } finally {
      s.free();
    }
  });
  it('refreshes the catalogue after an ambiguous delete without sending the mutation again', async () => {
    const f = await fixture(async (op) => {
      if (op === 'remove') throw Error('commit acknowledgement lost');
    });
    const s = f.session;
    try {
      await s.enter();
      await s.action('ingredientOptions', 'i');
      await s.action('askDelete', '');
      await s.action('confirmDelete', '');
      expect(JSON.parse(s.snapshot()).overlay.removeError).toBeTrue();
      await s.action('refreshAfterDelete', '');
      expect(JSON.parse(s.snapshot()).overlay).toBeNull();
      expect(f.calls.filter((e) => e.op === 'remove').length).toBe(1);
      expect(f.calls.filter((e) => e.op === 'changed').length).toBe(0);
    } finally {
      s.free();
    }
  });
});
