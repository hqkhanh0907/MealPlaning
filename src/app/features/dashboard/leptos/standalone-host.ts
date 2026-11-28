import { initialize } from '@ionic/core/components';
import { defineCustomElement as app } from '@ionic/core/components/ion-app';
import { defineCustomElement as tabBar } from '@ionic/core/components/ion-tab-bar';
import { defineCustomElement as tabButton } from '@ionic/core/components/ion-tab-button';
import { defineCustomElement as label } from '@ionic/core/components/ion-label';
import { defineCustomElement as toast } from '@ionic/core/components/ion-toast';
import { addIcons } from 'ionicons';
import {
  barbellOutline,
  homeOutline,
  restaurantOutline,
  calendarOutline,
  cameraOutline,
  chevronForwardOutline,
  cloudOfflineOutline,
  fitnessOutline,
  flameOutline,
  scaleOutline,
  settingsOutline,
  sparklesOutline,
} from 'ionicons/icons';
import { defineDashboardElements } from '../leptos-elements';
import type { DocumentTab, StandaloneModule } from './standalone-types';

export function dashboardElements(): void {
  defineDashboardElements();
  [app, tabBar, tabButton, label, toast].forEach((f) => f());
  addIcons({
    barbellOutline,
    homeOutline,
    restaurantOutline,
    calendarOutline,
    cameraOutline,
    chevronForwardOutline,
    cloudOfflineOutline,
    fitnessOutline,
    flameOutline,
    scaleOutline,
    settingsOutline,
    sparklesOutline,
  });
}
export function mountDashboardHost(
  wasm: StandaloneModule,
  go: (path: string) => void,
  includeCalendar = false,
  includeManagement = false,
  includeFitness = false,
): {
  app: HTMLElement;
  page: HTMLElement;
  calendar: HTMLElement | null;
  management: HTMLElement | null;
  fitness: HTMLElement | null;
  select(tab: DocumentTab): void;
  free(): void;
} {
  document.documentElement.classList.add('ion-ce');
  initialize();
  dashboardElements();
  const outer = document.createElement('ion-app');
  document.querySelector('app-root')!.replaceChildren(outer);
  delete document.documentElement.dataset['theme'];
  const frame = wasm.mountDashboardTabs(
    outer,
    go,
    includeCalendar,
    includeManagement,
    includeFitness,
  );
  const page = outer.querySelector<HTMLElement>('app-leptos-dashboard')!;
  return {
    app: outer,
    page,
    calendar: outer.querySelector('app-leptos-calendar'),
    management: outer.querySelector('[data-rust-startup=management]'),
    fitness: outer.querySelector('[data-workout-host]'),
    select: (tab) =>
      frame.selectTab ? frame.selectTab(tab) : frame.selectCalendar?.(tab === 'calendar'),
    free: () => frame.free(),
  };
}
export async function dashboardToast(text: string): Promise<void> {
  const toast = document.createElement('ion-toast');
  toast.message = text;
  toast.duration = 2200;
  toast.position = 'bottom';
  toast.positionAnchor = 'ion-tab-bar';
  document.querySelector('ion-app')?.append(toast);
  await toast.present();
}
