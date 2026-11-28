import { registerPlugin } from '@capacitor/core';
import type { AccountReply } from '../../../core/account/account-auth-port';
import { nativeAccount } from '../../../core/account/native-account';
import type { CalendarEntry } from '../../../core/account/calendar-navigation';
import { MEAL_LABELS, type MealType } from '../../../core/models/meal-plan.types';
import type { PhotoMealPortion } from '../../../core/models/photo-meal';
import type { FoodImageAnalysisResult } from '../../../core/services/ai/food-photo-request';
import type { BuildDailyInsightPromptInput } from '../../../core/services/ai/prompts/daily-insight.prompt';
import { AiRequestError } from '../../../core/services/ai/ai-request-error';
import {
  dashboardGroqStatus,
  dashboardGroqInsight,
  dashboardGroqPhoto,
} from '../../../core/services/ai/dashboard-groq';
import type { NativePhoto } from '../../../core/services/camera/photo-recovery';
import { localIsoDate, parseLocalDate } from '../../../core/utils/local-date';
import { dashboardToast } from './standalone-host';
import type { DashboardActor } from './standalone-types';

const photo = registerPlugin<NativePhoto>('MealPlanPhoto');
interface PhotoRequest {
  captureId?: string;
  date: string;
  mealType: MealType;
  confirm?: boolean;
}
interface Operations {
  actor: DashboardActor;
  identity: () => Promise<AccountReply>;
  active: () => boolean;
  navigate: (target: string, entry: CalendarEntry | null) => Promise<boolean>;
  reset: () => void;
  missingSummary: () => void;
  mealSaved: () => void;
}
export function standaloneOperations(ops: Operations): (name: string, value?: unknown) => unknown {
  const { actor, identity } = ops;
  const ownerId = actor.id;
  const lease = { ownerId, generation: actor.generation, isCurrent: ops.active };
  const assertOwner = async (): Promise<void> => {
    const reply = await identity();
    if (
      !ops.active() ||
      !('generation' in reply) ||
      reply.identity.id !== ownerId ||
      reply.generation !== actor.generation
    )
      throw Error('Tài khoản ảnh đã thay đổi.');
  };
  const mappedError = (error: unknown, fallback: string, allowCancel = false): never => {
    if (
      error instanceof AiRequestError ||
      (allowCancel && error instanceof Error && /cancelled|canceled/i.test(error.message))
    )
      throw error;
    throw Error(
      error instanceof Error && error.message.includes('requires network')
        ? 'Cần kết nối mạng để dùng AI'
        : fallback,
    );
  };
  const proposal = async (
    request: PhotoRequest,
  ): Promise<{
    ownerId: string;
    captureId: string;
    mealType: MealType;
    date: string;
    analysis: FoodImageAnalysisResult;
  }> => {
    await assertOwner();
    const saved =
      request.captureId ??
      (await photo.capture({ ownerId, date: request.date, mealType: request.mealType })).captureId;
    await assertOwner();
    const found = await photo.read({
      ownerId,
      captureId: saved,
      confirmSameOwner: request.confirm === true,
    });
    if (
      found.ownerId !== ownerId ||
      found.captureId !== saved ||
      found.state !== 'ready' ||
      found.date !== request.date ||
      found.mealType !== request.mealType ||
      (!request.captureId && found.requiresConfirmation)
    )
      throw Error('Thông tin ảnh đã thay đổi.');
    if (
      !found.image?.data ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(found.image.mimeType)
    )
      throw Error('Ảnh chưa sẵn sàng.');
    await assertOwner();
    const context = request.captureId
      ? MEAL_LABELS[request.mealType] + ' ngày ' + request.date
      : 'bữa ăn hôm nay';
    const analysis = await dashboardGroqPhoto(lease, found.image, context);
    await assertOwner();
    return { ownerId, captureId: saved, date: found.date, mealType: found.mealType, analysis };
  };
  const dayFormat = new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
  });
  const numbers = [0, 1].map(
    (maximumFractionDigits) =>
      new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits }),
  );
  return (op, value) => {
    switch (op) {
      case 'identity':
        return identity();
      case 'date':
        return localIsoDate();
      case 'hour':
        return new Date().getHours();
      case 'dayLabel':
        return dayFormat.format(parseLocalDate(value as string));
      case 'number': {
        const [n, p] = value as [number, number];
        return numbers[p].format(n);
      }
      case 'summary':
        return nativeAccount.dashboardSummary(value as { date: string });
      case 'status':
        return dashboardGroqStatus(ownerId);
      case 'pending':
        return photo.pending({ ownerId });
      case 'insight':
        return dashboardGroqInsight(lease, value as BuildDailyInsightPromptInput).catch(
          (e: unknown) => mappedError(e, 'AI chưa tạo được nhận xét. Vui lòng thử lại.'),
        );
      case 'photoProposal':
        return proposal(value as PhotoRequest).catch((e: unknown) =>
          mappedError(e, 'Chưa phân tích được ảnh. Hãy thử lại.', true),
        );
      case 'photoSave':
        return photo
          .save({
            ownerId,
            confirmSameOwner: false,
            ...(value as {
              captureId: string;
              mealType: MealType;
              portions: readonly PhotoMealPortion[];
            }),
          })
          .then(async () => {
            await assertOwner();
            ops.mealSaved();
          });
      case 'photoDiscard':
        return photo.discard({ ownerId, captureId: (value as { captureId: string }).captureId });
      case 'navigate': {
        const data = value as { route: string; entry: CalendarEntry | null };
        return ops.navigate(data.route, data.entry);
      }
      case 'toast':
        return dashboardToast(value as string);
      case 'missingSummary':
        return ops.missingSummary();
      case 'reset':
        return ops.reset();
      default:
        throw Error('Unknown dashboard operation.');
    }
  };
}
