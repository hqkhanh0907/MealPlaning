import { loadLeptosModule } from '../../../core/leptos-module';
import type { StandaloneSession } from './standalone-types';

const profile = {
  id: 'profile',
  onboarding_completed: 1,
  fitness_level: 'beginner',
  target_calories: 1800,
  target_protein: 110,
  target_carbs: 200,
  target_fat: 58,
};
const actor = { id: 'aaaaaaaaaaaaaaa', generation: 'one' };
const totals = { calories: 200, protein: 20, carbs: 17, fat: 7, fiber: 1 };
const snapshot = {
  ownerId: actor.id,
  date: '2026-11-28',
  profile,
  totals,
  loggedTotals: totals,
  weight: { currentKg: 65, source: 'profile', date: null, deltaKg: null },
  streakDays: 2,
  workout: { streakWeeks: 3, workoutStreakWeeks: 3, currentWeekVolume: 150 },
  lastSession: null,
  pendingMeal: { date: '2026-11-28', mealType: 'lunch', plannedDishId: 'first' },
};
async function wait(condition: () => boolean): Promise<void> {
  for (let n = 0; n < 100; n++) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error('view did not update');
}
interface Module {
  openStandaloneDashboard(
    owner: string,
    generation: string,
    profile: string,
    bridge: (op: string, data?: unknown) => unknown,
  ): StandaloneSession;
}
describe('standalone Dashboard session', () => {
  it('renders the actual native summary, keeps an insight on Back and clears it when the lease changes', async () => {
    const module = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      Module;
    expect(typeof module.openStandaloneDashboard).toBe('function');
    let current = { ...actor };
    let requested = 0;
    const first = document.createElement('div'),
      next = document.createElement('div');
    document.body.append(first, next);
    const s = module.openStandaloneDashboard(
      actor.id,
      actor.generation,
      JSON.stringify(profile),
      (op, d) => {
        switch (op) {
          case 'identity':
            return { identity: { id: current.id }, generation: current.generation };
          case 'date':
            return snapshot.date;
          case 'dayLabel':
            return 'Thứ Bảy, 28/11';
          case 'summary':
            return snapshot;
          case 'status':
            return true;
          case 'pending':
            return { ownerId: actor.id, items: [] };
          case 'insight':
            requested++;
            return {
              tone: 'success',
              title: 'Nhận xét riêng',
              body: 'Đã cập nhật',
              action: 'Kiểm tra',
            };
          case 'reset':
            return;
          default:
            throw Error(op + ' ' + typeof d);
        }
      },
    );
    try {
      s.attach(first);
      await s.visible();
      await wait(() => first.textContent!.includes('200 kcal'));
      Array.from(first.querySelectorAll<HTMLButtonElement>('button'))
        .find(
          (b) =>
            b.textContent?.toLocaleLowerCase('vi').includes('nhận xét') ||
            b.getAttribute('aria-label')?.includes('nhận xét'),
        )!
        .click();
      await wait(() => first.textContent!.includes('Nhận xét riêng'));
      expect(requested).toBe(1);
      s.detach();
      expect(first.querySelector('.dashboard-hero')).toBeNull();
      s.attach(next);
      await s.visible();
      await wait(() => next.textContent!.includes('Nhận xét riêng'));
      current = { ...actor, generation: 'two' };
      await expectAsync(s.visible()).toBeRejected();
      expect(next.textContent).not.toContain('Nhận xét riêng');
      expect(requested).toBe(1);
    } finally {
      s.free();
      first.remove();
      next.remove();
    }
  });
});

describe('standalone Dashboard photo handoff', () => {
  it('preserves the draft after failed manual navigation and clears it only after Calendar accepts', async () => {
    const module = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      Module;
    const root = document.createElement('div');
    document.body.append(root);
    let reached = false,
      proposals = 0;
    const navigations: unknown[] = [];
    const s = module.openStandaloneDashboard(
      actor.id,
      actor.generation,
      JSON.stringify(profile),
      (op, data) => {
        switch (op) {
          case 'identity':
            return { identity: { id: actor.id }, generation: actor.generation };
          case 'date':
            return snapshot.date;
          case 'hour':
            return 11;
          case 'dayLabel':
            return snapshot.date;
          case 'number':
            return String((data as number[])[0]);
          case 'summary':
            return snapshot;
          case 'status':
            return true;
          case 'pending':
            return { ownerId: actor.id, items: [] };
          case 'photoProposal': {
            proposals++;
            return {
              ownerId: actor.id,
              captureId: 'test',
              date: snapshot.date,
              mealType: 'lunch',
              analysis: {
                imageQualityWarning: null,
                items: [
                  {
                    name: 'Bún',
                    estimatedGrams: 100,
                    calories: 200,
                    protein: 20,
                    carbs: 25,
                    fat: 4,
                    fiber: 2,
                    confidence: 'high',
                    warning: null,
                  },
                ],
              },
            };
          }
          case 'photoSave':
            throw Error('local write failed');
          case 'navigate':
            navigations.push(data);
            return reached;
          default:
            throw Error(op);
        }
      },
    );
    try {
      s.attach(root);
      await s.visible();
      const camera = root.querySelector<HTMLButtonElement>(
        'button[aria-label="Chụp hoặc chọn ảnh món ăn"]',
      )!;
      await wait(() => !camera.disabled);
      camera.click();
      await wait(() => !!root.querySelector('#photo-name-0'));
      root.querySelector<HTMLElement>('.photo-card__actions ion-button:last-child')!.click();
      await wait(() => root.textContent!.includes('Khẩu phần vừa sửa vẫn còn'));
      const manual = (): HTMLElement =>
        root.querySelector<HTMLElement>('ion-button.photo-card__manual')!;
      manual().click();
      await wait(() => root.textContent!.includes('Chưa mở được màn ghi tay'));
      expect(root.querySelector<HTMLInputElement>('#photo-name-0')?.value).toBe('Bún');
      reached = true;
      manual().click();
      await wait(() => !root.querySelector('#photo-name-0'));
      expect(navigations).toEqual(
        Array(2).fill({ route: '/tabs/calendar', entry: { kind: 'add', date: snapshot.date } }),
      );
      expect(proposals).toBe(1);
    } finally {
      s.free();
      root.remove();
    }
  });
});
