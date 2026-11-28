import { loadLeptosModule } from '../../../../core/leptos-module';
import { INGREDIENT_CATEGORIES } from '../../../../core/models/management.constants';

interface Effect {
  op: string;
  token: number;
  id?: string;
  value?: Record<string, unknown>;
  url?: string;
}
interface State {
  dirty: boolean;
  saving: boolean;
  nameError: string;
  overlay: { kind: string; count?: number };
}
interface Session {
  action(kind: string, value: string): string;
  finish(token: number, ok: boolean, json: string): string;
  snapshot(): string;
  free(): void;
}
const draft = {
  name: 'Đậu xanh',
  category: 'Đậu & Hạt',
  calories: 80,
  carbs: 10,
  fat: 0,
  protein: 4,
  fiber: 0,
};
async function editor(id: string | null = null): Promise<{
  act(k: string, v?: string): Effect[];
  finish(e: Effect, result: unknown, ok?: boolean): Effect[];
  state(): State;
  dispose(): void;
}> {
  const wasm = await loadLeptosModule();
  if (!('openIngredientEditor' in wasm) || typeof wasm.openIngredientEditor !== 'function')
    throw Error('Missing independent ingredient editor');
  const s = wasm.openIngredientEditor(
    JSON.stringify({ id, categories: INGREDIENT_CATEGORIES }),
  ) as Session;
  return {
    act: (kind: string, value = '') => JSON.parse(s.action(kind, value)) as Effect[],
    finish: (effect: Effect, payload: unknown, ok = true) =>
      JSON.parse(s.finish(effect.token, ok, JSON.stringify(payload))) as Effect[],
    state: (): State => JSON.parse(s.snapshot()) as State,
    dispose: () => s.free(),
  };
}
describe('Independent ingredient editor', () => {
  it('keeps the category picker after cancelling an external route change', async () => {
    const f = await editor();
    try {
      f.act('name', 'Đậu');
      f.act('category');
      f.act('leave', '/settings');
      expect(f.state().overlay.kind).toBe('discard');
      f.act('dismiss');
      expect(f.state().overlay.kind).toBe('category');
      f.act('selectCategory', 'Đậu & Hạt');
      expect(f.act('save')[0].op).toBe('save');
    } finally {
      f.dispose();
    }
  });
  it('preserves trim, gram-only values, invalid feedback, cancel and a single write on save', async () => {
    const f = await editor();
    try {
      expect(f.act('save').some((effect) => effect.op === 'save')).toBeFalse();
      expect(f.state().nameError).toBe('Vui lòng nhập tên nguyên liệu');
      f.act('name', '  Đậu xanh  ');
      f.act('selectCategory', 'Đậu & Hạt');
      f.act('calories', '80');
      f.act('carbs', '10');
      f.act('protein', '4');
      f.act('back');
      expect(f.state().overlay.kind).toBe('discard');
      f.act('dismiss');
      expect(f.state().dirty).toBeTrue();
      const [write] = f.act('save');
      expect(write.op).toBe('save');
      expect(write.value).toEqual({ ...draft, source: 'manual' });
      expect(f.act('save')).toEqual([]);
      expect(f.finish(write, null).map((v) => v.op)).toEqual(['changed', 'navigate']);
      expect(f.state().dirty).toBeFalse();
    } finally {
      f.dispose();
    }
  });
  it('refuses linked deletion, ignores a cancelled count, then deletes the exact item once', async () => {
    const f = await editor('owned');
    try {
      f.finish(f.act('enter')[0], { ...draft, id: 'owned' });
      const [late] = f.act('askDelete');
      f.act('dismiss');
      f.finish(late, 0);
      expect(f.act('confirmDelete')).toEqual([]);
      f.finish(f.act('askDelete')[0], 2);
      expect(f.state().overlay.count).toBe(2);
      expect(f.act('confirmDelete')).toEqual([]);
      f.finish(f.act('askDelete')[0], 0);
      const [del] = f.act('confirmDelete');
      expect([del.op, del.id]).toEqual(['remove', 'owned']);
      expect(f.act('confirmDelete')).toEqual([]);
      expect(f.finish(del, null).map((v) => v.op)).toEqual(['changed', 'navigate']);
    } finally {
      f.dispose();
    }
  });
  it('preserves the duplicate choice and only writes the edited AI proposal on confirmation', async () => {
    const f = await editor();
    try {
      f.act('name', '  ĐẬU   xanh');
      const [list] = f.act('askAi');
      expect(list.op).toBe('list');
      f.finish(list, [{ ...draft, id: 'old' }]);
      expect(f.state().overlay.kind).toBe('duplicate');
      const [request] = f.act('duplicateUpdate');
      expect(request.op).toBe('lookup');
      f.finish(request, { ...draft, confidence: 'medium' });
      expect(f.state().overlay.kind).toBe('preview');
      f.act('ai:protein', '6');
      const [save] = f.act('saveAi');
      expect(save.id).toBe('old');
      expect(save.value).toEqual({ ...draft, protein: 6, source: 'ai' });
    } finally {
      f.dispose();
    }
  });
});
