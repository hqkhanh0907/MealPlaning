import { standaloneCalendarEnabled } from '../../calendar/leptos/standalone/enabled';
import { standaloneManagementEnabled } from '../../management/leptos/standalone/enabled';
import { standaloneFitnessEnabled } from '../../fitness/leptos/standalone/enabled';
import { standaloneSettingsEnabled } from '../../settings/leptos/standalone/enabled';
import { standaloneManagementEditorsEnabled } from '../../management/leptos/editors/document-route';
import { ManagementEditorLayer } from '../../management/leptos/editors/document-route-layer';
import type { AccountReply } from '../../../core/account/account-auth-port';
import { openSignedInRuntime } from '../../../core/signed-in/native-runtime';
import { openDashboardDocument, type DashboardEntrance } from './document';
import type { StandaloneModule } from './standalone-types';

export async function enterDashboard(
  wasm: StandaloneModule,
  input: DashboardEntrance,
  identity: () => Promise<AccountReply>,
): Promise<{ visible(): void; free(): void }> {
  const calendar = standaloneCalendarEnabled
    ? (await import('../../calendar/leptos/standalone/panel')).openCalendarPanel
    : undefined;
  return openDashboardDocument(
    wasm,
    input,
    identity,
    (data, events) =>
      openSignedInRuntime(
        {
          ownerId: data.ownerId,
          generation: data.generation,
          profile: data.profile,
          preparedByOnboarding: data.prepared,
        },
        events,
      ),
    calendar,
    standaloneManagementEnabled
      ? (...args) =>
          import('../../management/leptos/standalone/panel').then((m) =>
            m.createManagementPanel(...args),
          )
      : undefined,
    standaloneFitnessEnabled
      ? async (...args) =>
          (await import('../../fitness/leptos/standalone/panel')).openFitnessPanel(...args)
      : undefined,
    standaloneSettingsEnabled
      ? async (...args) =>
          (await import('../../settings/leptos/standalone/panel')).openSettingsPanel(...args)
      : undefined,
    standaloneManagementEditorsEnabled ? ManagementEditorLayer : undefined,
  );
}
