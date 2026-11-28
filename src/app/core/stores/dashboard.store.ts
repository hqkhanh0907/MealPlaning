import { percentOfNutritionTarget, ZERO_TOTALS, type NutritionTotals } from '../models/nutrition';
import { addCalendarDays, localIsoDate, parseLocalDate } from '../utils/local-date';
import {
  computed,
  DestroyRef,
  effect,
  inject,
  Injectable,
  linkedSignal,
  signal,
  type WritableSignal,
  untracked,
} from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../account/account-session';
import { readAccountDashboard, type NativeDashboardSummary } from '../account/dashboard-read';
import { dashboardTransport, type RefreshTicket } from '../account/dashboard-refresh';
import {
  openDashboardPhotoDraft,
  type PhotoDraftEditor,
  type PhotoDraftView,
  type PhotoEditField,
} from '../account/dashboard-photo-draft';
import { v4 as uuid } from 'uuid';
import { MEAL_LABELS, type MealType } from '../models/meal-plan.types';
import { validPhotoGrams, validPhotoName, type PhotoMealReviewPortion } from '../models/photo-meal';
import { PhotoMealRepository } from '../repositories/photo-meal.repository';
import { CalendarStore, type PendingMealTarget } from './calendar.store';
import { NutritionStore } from './nutrition.store';
import { ProfileStore } from './profile.store';
import { NetworkStore } from './network.store';
import { LocalDay } from './local-day';
import { UserProfileRepository } from '../repositories/user-profile.repository';
import { DayPlanRepository } from '../repositories/day-plan.repository';
import { WorkoutRepository } from '../repositories/workout.repository';
import { workoutNumber, type FitnessProgressSummary } from '../models/fitness.types';
import {
  CameraCapture,
  type CapturedImage,
  type PendingPhoto,
} from '../services/camera/camera-capture';
import { FoodImageAi, type FoodImageAnalysisResult } from '../services/ai/food-image-ai';
import { InsightAi, type DailyInsight, type DailyInsightAiInput } from '../services/ai/insight-ai';
import { NutritionQuery, type DayTotals } from '../services/nutrition/nutrition-query';

type DashboardInsightTone = 'info' | 'warning';
type MacroMetric = 'protein' | 'carbs' | 'fat' | 'fiber';

export interface DashboardInsight {
  tone: DashboardInsightTone;
  title: string;
  body: string;
  ctaLabel: string;
  ctaRoute: string;
}

export interface DashboardMacroRow {
  metric: MacroMetric;
  label: string;
  value: number;
  target: number;
  percent: number | null;
  valueLabel: string;
  targetLabel: string;
  percentLabel: string;
  progressCss: string;
}

export interface DashboardWeightSummary {
  currentKg: number | null;
  source: 'weight_log' | 'profile' | null;
  date: string | null;
  deltaKg: number | null;
}

export interface DashboardWorkoutSummary {
  currentWeekVolume: number;
  previousWeekVolume: number;
  streakWeeks: number;
  lastSessionLabel: string | null;
}

interface DashboardValues {
  totals: NutritionTotals;
  loggedTotals: NutritionTotals;
  weightSummary: DashboardWeightSummary;
  nutritionStreakDays: number | null;
  workoutSummary: DashboardWorkoutSummary;
  pendingMeal: PendingMealTarget | null;
}

const STREAK_LOOKBACK_DAYS = 30;
const CALORIE_STREAK_MIN_PCT = 80;
const CALORIE_STREAK_MAX_PCT = 120;

interface MealPhotoDraft {
  nativeOwnerId?: string;
  captureId: string;
  date: string;
  mealType: MealType;
  analysis: FoodImageAnalysisResult;
  portions: readonly PhotoMealReviewPortion[];
}

const MACRO_LABELS: Record<MacroMetric, string> = {
  protein: 'Protein',
  carbs: 'Carbs',
  fat: 'Fat',
  fiber: 'Fiber',
};

@Injectable({ providedIn: 'root' })
export class DashboardStore {
  private readonly nativeSession =
    Capacitor.getPlatform() === 'android' ? inject(AccountSession) : null;
  private readonly calendarStore = inject(CalendarStore);
  private readonly localDay = inject(LocalDay);
  private readonly nutritionStore = inject(NutritionStore);
  private readonly profileStore = inject(ProfileStore);
  private readonly networkStore = inject(NetworkStore);
  private readonly profileRepo = inject(UserProfileRepository);
  private readonly dayPlanRepo = inject(DayPlanRepository);
  private readonly nutritionQuery = inject(NutritionQuery);
  private readonly workoutRepo = inject(WorkoutRepository);
  private readonly cameraCapture = inject(CameraCapture);
  private readonly foodImageAi = inject(FoodImageAi);
  private readonly photoMeals = inject(PhotoMealRepository);
  private readonly insightAi = inject(InsightAi);
  get insightProvider(): InsightAi['providerName'] {
    return this.insightAi.providerName;
  }

  private refreshSeq = 0;

  private readonly refreshBinding = computed(() => this.nativeSession?.dataBinding() ?? null);
  private forBinding<T>(initial: T): WritableSignal<T> {
    return linkedSignal({ source: this.refreshBinding, computation: () => initial });
  }
  readonly todayIso = signal(localIsoDate());
  readonly totals = this.forBinding<NutritionTotals>({ ...ZERO_TOTALS });
  readonly loggedTotals = this.forBinding<NutritionTotals>({ ...ZERO_TOTALS });
  readonly loggedCalories = computed(() => Math.round(this.loggedTotals().calories));
  readonly pendingMeal = this.forBinding<PendingMealTarget | null>(null);
  readonly loading = this.forBinding(true);
  readonly refreshFailed = this.forBinding(false);
  readonly nutritionStreakDays = this.forBinding<number | null>(null);
  readonly weightSummary = this.forBinding<DashboardWeightSummary>({
    currentKg: null,
    source: null,
    date: null,
    deltaKg: null,
  });
  readonly workoutSummary = this.forBinding<DashboardWorkoutSummary>({
    currentWeekVolume: 0,
    previousWeekVolume: 0,
    streakWeeks: 0,
    lastSessionLabel: null,
  });
  private insightRequest = 0;
  private readonly savedInsight = this.forBinding<{ key: string; value: DailyInsight } | null>(
    null,
  );
  readonly dailyAiLoading = this.forBinding(false);
  private readonly photoOwner = computed(
    () => {
      const id = this.nativeSession?.current()?.id;
      const binding = this.nativeSession?.dataBinding();
      return id && binding ? { id, binding } : null;
    },
    { equal: (old, next) => old?.id === next?.id && old?.binding === next?.binding },
  );
  private photoEditor: { binding: string; editor: PhotoDraftEditor } | null = null;
  private readonly photoLifetime = inject(DestroyRef);
  private photoOwned<T>(initial: T): WritableSignal<T> {
    return linkedSignal({ source: this.photoOwner, computation: () => initial });
  }
  readonly photoDraft = this.photoOwned<MealPhotoDraft | null>(null);
  readonly foodImageLoading = this.photoOwned(false);
  readonly photoSaving = this.photoOwned(false);
  private readonly pendingPhotos = this.photoOwned<readonly PendingPhoto[]>([]);
  private metadataRequest = 0;
  readonly photoRecovery = computed(() =>
    this.foodImageLoading() || this.photoDraft() ? [] : this.pendingPhotos(),
  );
  private readonly includedPhotoPortions = computed(
    () => this.photoDraft()?.portions.filter(({ included }) => included) ?? [],
  );
  readonly canSavePhoto = computed(() => {
    const draft = this.photoDraft();
    if (!draft || this.photoSaving()) return false;
    if (this.photoEditor) return this.photoEditor.editor.canSave(this.photoOwner()?.binding ?? '');
    const portions = this.includedPhotoPortions();
    return (
      portions.length > 0 &&
      portions.every(({ item, grams }) => validPhotoGrams(grams) && validPhotoName(item.name))
    );
  });

  readonly targets = computed(() => this.nutritionStore.targets());

  private readonly insightInput = computed<DailyInsightAiInput>(() => ({
    date: this.todayIso(),
    level: this.profileStore.profile()?.fitness_level ?? 'beginner',
    totals: this.totals(),
    logged: this.loggedTotals(),
    targets: this.targets(),
    workoutVolumeKg: this.workoutSummary().currentWeekVolume,
    workoutStreakWeeks: this.workoutSummary().streakWeeks,
  }));
  private readonly insightKey = computed(() =>
    JSON.stringify([this.refreshBinding(), this.insightInput()]),
  );
  readonly dailyAiInsight = computed(() => {
    const saved = this.savedInsight();
    return saved?.key === this.insightKey() ? saved.value : null;
  });

  readonly todayLabel = computed(() => formatDisplayDate(this.todayIso()));
  readonly roundedCalories = computed(() => Math.round(this.totals().calories));
  readonly caloriePercent = computed(() =>
    percentOfNutritionTarget(this.totals().calories, this.targets().calories),
  );
  readonly proteinPercent = computed(() =>
    percentOfNutritionTarget(this.totals().protein, this.targets().protein),
  );
  readonly caloriePercentLabel = computed(() => percentLabel(this.caloriePercent()));
  readonly calorieTargetLabel = computed(() => {
    const target = this.targets().calories;
    return isPositive(target)
      ? `${formatNumber(Math.round(target))} kcal`
      : 'Chưa có mục tiêu kcal';
  });
  readonly hasNutritionData = computed(() => this.totals().calories > 0);

  readonly macroRows = computed<DashboardMacroRow[]>(() => {
    const totals = this.totals();
    const targets = this.targets();
    return (['protein', 'carbs', 'fat', 'fiber'] as const).map((metric) => {
      const pct = percentOfNutritionTarget(totals[metric], targets[metric]);
      return {
        metric,
        label: MACRO_LABELS[metric],
        value: Math.round(totals[metric]),
        target: targets[metric],
        percent: pct,
        valueLabel: `${formatNumber(Math.round(totals[metric]))} g`,
        targetLabel: isPositive(targets[metric])
          ? `${formatNumber(Math.round(targets[metric]))} g`
          : 'Chưa có mục tiêu',
        percentLabel: percentLabel(pct),
        progressCss: percentCss(pct),
      };
    });
  });

  readonly insight = computed<DashboardInsight | null>(() => {
    const totals = this.totals();
    const targets = this.targets();
    const caloriePct = this.caloriePercent();
    const proteinPct = this.proteinPercent();

    if (totals.calories <= 0) return null;

    if (caloriePct !== null && caloriePct > CALORIE_STREAK_MAX_PCT) {
      return {
        tone: 'warning',
        title: 'Kế hoạch calo đang vượt mục tiêu',
        body: `Các món theo lịch cả ngày tương ứng ${Math.round(caloriePct)}% mục tiêu kcal.`,
        ctaLabel: 'Điều chỉnh lịch ăn',
        ctaRoute: '/tabs/calendar',
      };
    }

    if (isPositive(targets.protein) && proteinPct !== null && caloriePct !== null) {
      const hasMeaningfulPlan = caloriePct >= 50;
      if (hasMeaningfulPlan && proteinPct < 70) {
        return {
          tone: 'warning',
          title: 'Protein đang thấp so với kế hoạch',
          body: `Các món theo lịch cung cấp ${Math.round(proteinPct)}% mục tiêu Protein và ${Math.round(caloriePct)}% mục tiêu kcal.`,
          ctaLabel: 'Thêm món giàu Protein',
          ctaRoute: '/tabs/calendar',
        };
      }
    }

    return null;
  });

  readonly weightDisplay = computed(() => {
    const weight = this.weightSummary().currentKg;
    return weight === null ? '—' : `${formatWeight(weight)} kg`;
  });

  readonly weightMeta = computed(() => {
    const summary = this.weightSummary();
    if (summary.currentKg === null) return 'Chưa có cân nặng trong hồ sơ';
    if (summary.deltaKg === null) {
      return summary.source === 'weight_log'
        ? 'Chưa có mốc cân trước đó'
        : 'Dữ liệu từ hồ sơ cá nhân';
    }
    const prefix = summary.deltaKg > 0 ? '+' : '';
    return `${prefix}${formatWeight(summary.deltaKg)} kg so với lần cân trước`;
  });

  readonly workoutTitle = computed(() => {
    const summary = this.workoutSummary();
    if (summary.currentWeekVolume > 0) {
      return `Tuần này ${workoutNumber.format(summary.currentWeekVolume)} kg khối lượng`;
    }
    if (summary.streakWeeks > 0) return 'Đã tập trong tuần này';
    return summary.lastSessionLabel ? 'Tuần này chưa có buổi tập' : 'Chưa có buổi tập nào';
  });

  readonly workoutBody = computed(() => {
    const summary = this.workoutSummary();
    if (summary.currentWeekVolume > 0) {
      if (summary.previousWeekVolume > 0) {
        const delta = summary.currentWeekVolume - summary.previousWeekVolume;
        if (delta > 0) {
          return `Tăng ${workoutNumber.format(delta)} kg khối lượng so với tuần trước.`;
        }
        if (delta < 0) {
          return `Giảm ${workoutNumber.format(Math.abs(delta))} kg khối lượng so với tuần trước.`;
        }
        return 'Khối lượng hiện bằng tuần trước.';
      }
      return 'Tuần trước chưa ghi nhận khối lượng tạ để so sánh.';
    }
    if (summary.lastSessionLabel) {
      return `Buổi gần nhất: ${summary.lastSessionLabel}. Mở tab Tập luyện để bắt đầu buổi mới.`;
    }
    return 'Chọn giáo án hoặc bắt đầu Buổi tự do trong tab Tập luyện để Dashboard hiển thị số liệu thật.';
  });

  readonly workoutStreakDisplay = computed(() => {
    const streak = this.workoutSummary().streakWeeks;
    return streak > 0 ? `${streak} tuần` : '—';
  });

  constructor() {
    if (this.nativeSession) {
      this.photoLifetime.onDestroy(() => this.releasePhotoEditor());
      effect(() => {
        const binding = this.photoOwner()?.binding;
        if (this.photoEditor && this.photoEditor.binding !== binding) this.releasePhotoEditor();
      });
    }
    if (this.nativeSession && this.cameraCapture.nativeRecovery)
      effect(() => {
        this.photoOwner();
        this.cameraCapture.restoreVersion();
        untracked(() => {
          void this.refreshPendingPhotos();
        });
      });
    effect(() => {
      this.nativeSession?.current();
      this.nativeSession?.dataBinding();
      this.calendarStore.invalidationTick();
      this.localDay.iso();
      this.profileStore.profile();
      untracked(() => {
        queueMicrotask(() => {
          void this.refresh();
        });
      });
    });
  }

  async refresh(now: Date = new Date()): Promise<void> {
    const request = ++this.refreshSeq;
    const session = this.nativeSession;
    const identity = session?.current();
    const generation = session?.dataBinding() ?? null;
    const originalDay = this.localDay.iso();
    const date = localIsoDate(now);
    const current = (): RefreshTicket => ({
      request: this.refreshSeq,
      owner: identity === session?.current() ? (identity?.id ?? null) : null,
      generation: session?.dataBinding() ?? null,
      date: originalDay === this.localDay.iso() ? this.todayIso() : '',
    });
    const ticket: RefreshTicket = { request, owner: identity?.id ?? null, generation, date };
    const stillCurrent = (): boolean => {
      if (!session) return request === this.refreshSeq;
      const active = current();
      return (
        active.request === request &&
        active.owner === ticket.owner &&
        active.generation === generation &&
        active.date === date
      );
    };
    const finish = (failed: boolean): void => {
      this.refreshFailed.set(failed);
      this.loading.set(false);
    };
    this.todayIso.set(date);
    this.loading.set(true);
    this.refreshFailed.set(false);
    try {
      if (session) {
        const handled = await dashboardTransport.refresh(ticket, {
          current,
          local: () => this.readDashboardValues(now, date),
          publishNative: (snapshot) => this.publishNativeSnapshot(snapshot),
          publishLocal: (values) => this.publishValues(values),
          finish,
        });
        if (handled || !stillCurrent()) return;
        if (!identity) throw Error('A current dashboard account is required.');
        const snapshot = await readAccountDashboard(date, identity.id, dashboardTransport.read);
        if (!stillCurrent()) return;
        if (snapshot) {
          this.publishNativeSnapshot(snapshot);
          finish(false);
          return;
        }
      }
      const values = await this.readDashboardValues(now, date);
      if (stillCurrent()) {
        this.publishValues(values);
        finish(false);
      }
    } catch {
      if (stillCurrent()) finish(true);
    }
  }

  private async readDashboardValues(now: Date, date: string): Promise<DashboardValues> {
    const [totals, logged, weightSummary, nutritionStreakDays, workoutSummary, pendingMeal] =
      await Promise.all([
        this.nutritionQuery.dailyTotals(date),
        this.nutritionQuery.loggedTotalsForDates([date]),
        this.loadWeightSummary(),
        this.loadNutritionStreak(now),
        this.loadWorkoutSummary(now),
        this.findPendingMeal(date),
      ]);
    return {
      totals,
      loggedTotals: logged.find((day) => day.date === date) ?? ZERO_TOTALS,
      weightSummary,
      nutritionStreakDays,
      workoutSummary,
      pendingMeal,
    };
  }

  private publishNativeSnapshot(snapshot: NativeDashboardSummary): void {
    this.publishValues({
      totals: snapshot.totals,
      loggedTotals: snapshot.loggedTotals,
      weightSummary: snapshot.weight.negativeZeroDelta
        ? { ...snapshot.weight, deltaKg: -0 }
        : snapshot.weight,
      nutritionStreakDays: snapshot.streakDays,
      workoutSummary: toDashboardWorkoutSummary(snapshot.workout, snapshot.lastSession),
      pendingMeal: snapshot.pendingMeal,
    });
  }

  private publishValues(values: DashboardValues): void {
    this.totals.set(values.totals);
    this.loggedTotals.set(values.loggedTotals);
    this.weightSummary.set(values.weightSummary);
    this.nutritionStreakDays.set(values.nutritionStreakDays);
    this.workoutSummary.set(values.workoutSummary);
    this.pendingMeal.set(values.pendingMeal);
  }

  private async findPendingMeal(date: string): Promise<PendingMealTarget | null> {
    const plan = await this.dayPlanRepo.findByDate(date);
    for (const slot of plan?.meal_slots ?? []) {
      const dish = slot.planned_dishes.find((item) => item.is_completed === 0);
      if (dish) return { date, mealType: slot.meal_type, plannedDishId: dish.id };
    }
    return null;
  }

  async generateDailyAiInsight(): Promise<DailyInsight | null> {
    if (!this.networkStore.online()) {
      throw new Error('DashboardStore: daily insight requires network connection.');
    }
    const request = ++this.insightRequest;
    const key = this.insightKey();
    const binding = this.refreshBinding();
    this.dailyAiLoading.set(true);
    try {
      const insight = await this.insightAi.generateDailyInsight(this.insightInput());
      if (request !== this.insightRequest || key !== this.insightKey()) return null;
      this.savedInsight.set({ key, value: insight });
      return insight;
    } finally {
      if (request === this.insightRequest && binding === this.refreshBinding())
        this.dailyAiLoading.set(false);
    }
  }

  async refreshPendingPhotos(): Promise<void> {
    const request = ++this.metadataRequest,
      owner = this.photoOwner();
    if (!owner || !this.cameraCapture.nativeRecovery) return;
    try {
      const items = await this.cameraCapture.pending(owner.id);
      if (
        request === this.metadataRequest &&
        this.photoOwner() === owner &&
        items.every((i) => i.ownerId === owner.id)
      )
        this.pendingPhotos.set(items);
    } catch {
      // A reload or another restored result can retry a temporarily unavailable native ledger.
    }
  }

  private assertPhotoOwner(owner: { id: string; binding: string } | null): void {
    if (this.photoLifetime.destroyed || owner !== this.photoOwner())
      throw Error('Tài khoản ảnh đã thay đổi.');
  }

  private startPhotoAnalysis(): void {
    if (!this.networkStore.online()) {
      throw new Error('DashboardStore: food image analysis requires network connection.');
    }
    if (this.foodImageLoading() || this.photoDraft()) {
      throw new Error('Một ảnh món ăn đang chờ xác nhận.');
    }
    this.foodImageLoading.set(true);
  }

  private async reviewImage(
    owner: { id: string; binding: string } | null,
    image: CapturedImage,
    captureId: string,
    date: string,
    mealType: MealType,
    context: string,
  ): Promise<FoodImageAnalysisResult> {
    this.assertPhotoOwner(owner);
    const analysis = await this.foodImageAi.analyzeMealPhoto(image, context);
    this.assertPhotoOwner(owner);
    const editor = owner
      ? await openDashboardPhotoDraft(owner.binding, mealType, analysis.items)
      : null;
    let view: PhotoDraftView | undefined;
    try {
      this.assertPhotoOwner(owner);
      view = editor?.view(owner?.binding ?? '');
      if (editor && !view) throw Error('Tài khoản ảnh đã thay đổi.');
    } catch (error) {
      editor?.free();
      throw error;
    }
    this.releasePhotoEditor();
    if (editor && owner) this.photoEditor = { binding: owner.binding, editor };
    this.photoDraft.set({
      captureId,
      date,
      mealType,
      analysis,
      ...(owner && this.cameraCapture.nativeRecovery ? { nativeOwnerId: owner.id } : {}),
      portions:
        view?.portions ??
        analysis.items.map((item) => ({
          item,
          grams: item.estimatedGrams,
          included: true,
        })),
    });
    return analysis;
  }

  async analyzeMealPhoto(): Promise<FoodImageAnalysisResult> {
    const owner = this.photoOwner();
    if (this.nativeSession && !owner) throw Error('Đăng nhập để chụp ảnh bữa ăn.');
    this.startPhotoAnalysis();
    const now = new Date(),
      date = localIsoDate(now),
      hour = now.getHours();
    const mealType = hour < 10 ? 'breakfast' : hour < 15 ? 'lunch' : 'dinner';
    try {
      if (owner && this.cameraCapture.nativeRecovery) {
        const photo = await this.cameraCapture.captureForMeal({
          ownerId: owner.id,
          date,
          mealType,
        });
        this.assertPhotoOwner(owner);
        if (
          photo.ownerId !== owner.id ||
          photo.date !== date ||
          photo.mealType !== mealType ||
          photo.state !== 'ready' ||
          photo.requiresConfirmation
        ) {
          throw Error('Cần xác nhận lại ảnh bữa ăn.');
        }
        return await this.reviewImage(
          owner,
          photo.image,
          photo.captureId,
          date,
          mealType,
          'bữa ăn hôm nay',
        );
      }
      const image = await this.cameraCapture.captureMealPhoto();
      return await this.reviewImage(owner, image, uuid(), date, mealType, 'bữa ăn hôm nay');
    } catch (error) {
      this.assertPhotoOwner(owner);
      throw error;
    } finally {
      if (owner === this.photoOwner()) {
        this.foodImageLoading.set(false);
        void this.refreshPendingPhotos();
      }
    }
  }

  async resumePhoto(id: string): Promise<boolean> {
    const owner = this.photoOwner(),
      item = this.photoRecovery().find((i) => i.captureId === id);
    if (!owner || !item || item.ownerId !== owner.id || item.state !== 'ready') return false;
    this.startPhotoAnalysis();
    try {
      const photo = await this.cameraCapture.read(owner.id, id, item.requiresConfirmation);
      this.assertPhotoOwner(owner);
      if (
        photo.ownerId !== owner.id ||
        photo.captureId !== id ||
        photo.date !== item.date ||
        photo.mealType !== item.mealType ||
        photo.state !== 'ready'
      )
        throw Error('Thông tin ảnh đã thay đổi.');
      await this.reviewImage(
        owner,
        photo.image,
        id,
        item.date,
        item.mealType,
        MEAL_LABELS[item.mealType] + ' ngày ' + item.date,
      );
      return true;
    } catch (error) {
      this.assertPhotoOwner(owner);
      throw error;
    } finally {
      if (owner === this.photoOwner()) {
        this.foodImageLoading.set(false);
        void this.refreshPendingPhotos();
      }
    }
  }

  async discardPendingPhoto(id: string): Promise<void> {
    const owner = this.photoOwner();
    if (
      !owner ||
      !this.photoRecovery().some((item) => item.captureId === id && item.ownerId === owner.id)
    )
      return;
    await this.cameraCapture.discard(owner.id, id);
    if (owner === this.photoOwner()) {
      this.pendingPhotos.update((items) => items.filter((item) => item.captureId !== id));
      await this.refreshPendingPhotos();
    }
  }

  setPhotoGrams(index: number, grams: number): void {
    if (this.editRustPhoto('grams', index, grams)) return;
    this.editPhotoPortion(index, (portion) => ({ ...portion, grams }));
  }

  setPhotoName(index: number, name: string): void {
    if (this.editRustPhoto('name', index, name)) return;
    this.editPhotoPortion(index, (portion) => ({ ...portion, item: { ...portion.item, name } }));
  }

  setPhotoIncluded(index: number, included: boolean): void {
    if (this.editRustPhoto('included', index, included)) return;
    this.editPhotoPortion(index, (portion) => ({ ...portion, included }));
  }

  private editRustPhoto(
    field: PhotoEditField,
    index: number,
    value: string | number | boolean,
  ): boolean {
    if (!this.photoEditor) return false;
    const draft = this.photoDraft();
    if (draft) {
      const next = this.photoEditor.editor.edit(
        this.photoOwner()?.binding ?? '',
        field,
        index,
        value,
      );
      if (next) this.photoDraft.set({ ...draft, ...next });
    }
    return true;
  }

  private releasePhotoEditor(): void {
    const active = this.photoEditor;
    this.photoEditor = null;
    active?.editor.free();
  }

  private editPhotoPortion(
    index: number,
    edit: (portion: PhotoMealReviewPortion) => PhotoMealReviewPortion,
  ): void {
    if (this.photoSaving()) return;
    this.photoDraft.update((draft) =>
      draft?.portions[index]
        ? {
            ...draft,
            portions: draft.portions.map((portion, i) => (i === index ? edit(portion) : portion)),
          }
        : draft,
    );
  }

  setPhotoMealType(mealType: MealType): void {
    if (this.editRustPhoto('meal', 0, mealType)) return;
    if (!this.photoSaving()) this.photoDraft.update((draft) => draft && { ...draft, mealType });
  }

  discardPhoto(): void {
    if (this.photoSaving()) return;
    const draft = this.photoDraft();
    this.releasePhotoEditor();
    this.photoDraft.set(null);
    if (draft?.nativeOwnerId) void this.refreshPendingPhotos();
  }

  async savePhoto(): Promise<boolean> {
    const draft = this.photoDraft();
    const owner = this.photoOwner();
    if (!draft || !this.canSavePhoto()) return false;
    if (draft.nativeOwnerId && owner?.id !== draft.nativeOwnerId) return false;
    const active = this.photoEditor;
    const submission = active
      ? active.editor.beginSave(owner?.binding ?? '')
      : {
          mealType: draft.mealType,
          portions: this.includedPhotoPortions().map(({ item, grams }) => ({
            item: { ...item, name: item.name.trim() },
            grams,
          })),
        };
    if (!submission) return false;
    const { mealType, portions } = submission;
    this.photoSaving.set(true);
    try {
      if (draft.nativeOwnerId) {
        await this.cameraCapture.save(
          draft.nativeOwnerId,
          draft.captureId,
          mealType,
          portions,
          false,
        );
      } else {
        await this.photoMeals.save(draft.date, mealType, portions, draft.captureId);
      }
      if (owner !== this.photoOwner()) return false;
      this.pendingPhotos.update((items) =>
        items.filter((item) => item.captureId !== draft.captureId),
      );
      this.releasePhotoEditor();
      this.photoDraft.set(null);
      this.calendarStore.invalidationTick.update((n) => n + 1);
      if (draft.nativeOwnerId) void this.refreshPendingPhotos();
      return true;
    } finally {
      if (owner === this.photoOwner()) {
        if (active && this.photoEditor === active) active.editor.retry(owner?.binding ?? '');
        this.photoSaving.set(false);
      }
    }
  }

  private async loadWeightSummary(): Promise<DashboardWeightSummary> {
    const [profile, latest] = await Promise.all([
      Promise.resolve(this.profileStore.profile()),
      this.profileRepo.getLatestWeightLog(),
    ]);
    if (!latest) {
      return {
        currentKg: profile?.weight_kg ?? null,
        source: profile ? 'profile' : null,
        date: null,
        deltaKg: null,
      };
    }

    const previous = await this.profileRepo.getPreviousWeightLog(latest.date);
    return {
      currentKg: latest.weight_kg,
      source: 'weight_log',
      date: latest.date,
      deltaKg: previous ? roundOneDecimal(latest.weight_kg - previous.weight_kg) : null,
    };
  }

  private async loadNutritionStreak(now: Date): Promise<number | null> {
    const target = this.targets().calories;
    if (!isPositive(target)) return null;

    const dates = previousDates(now, STREAK_LOOKBACK_DAYS);
    const rows = await this.nutritionQuery.loggedTotalsForDates(dates);
    return countConsecutiveStreak(rows, target);
  }

  private async loadWorkoutSummary(now: Date): Promise<DashboardWorkoutSummary> {
    const [progress, recent] = await Promise.all([
      this.workoutRepo.progressSummary(now),
      this.workoutRepo.recentSessions(1),
    ]);
    return toDashboardWorkoutSummary(progress, recent[0] ?? null);
  }
}

function percentCss(pct: number | null): string {
  if (pct === null) return '0%';
  return `${Math.min(100, Math.round(pct))}%`;
}

function percentLabel(pct: number | null): string {
  return pct === null ? '—' : `${formatNumber(Math.round(pct))}%`;
}

function countConsecutiveStreak(rows: readonly DayTotals[], targetCalories: number): number {
  let count = 0;
  for (const row of rows) {
    const pct = percentOfNutritionTarget(row.calories, targetCalories);
    if (
      pct === null ||
      row.calories <= 0 ||
      pct < CALORIE_STREAK_MIN_PCT ||
      pct > CALORIE_STREAK_MAX_PCT
    ) {
      break;
    }
    count += 1;
  }
  return count;
}

function previousDates(now: Date, count: number): string[] {
  const dates: string[] = [];
  for (let i = 1; i <= count; i += 1) {
    dates.push(localIsoDate(addCalendarDays(now, -i)));
  }
  return dates;
}

function formatDisplayDate(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
  }).format(parseLocalDate(iso));
}

function toDashboardWorkoutSummary(
  progress: FitnessProgressSummary,
  lastSession: { date: string; total_volume: number } | null,
): DashboardWorkoutSummary {
  return {
    currentWeekVolume: progress.currentWeekVolume,
    previousWeekVolume: progress.previousWeekVolume,
    streakWeeks: progress.workoutStreakWeeks,
    lastSessionLabel: lastSession
      ? `${formatDisplayDate(lastSession.date)} · ${workoutNumber.format(lastSession.total_volume)} kg khối lượng tạ`
      : null,
  };
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(value);
}

function formatWeight(value: number): string {
  return new Intl.NumberFormat('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(value);
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function isPositive(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}
