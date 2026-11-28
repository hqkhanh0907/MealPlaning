import { defineCustomElement as modal } from '@ionic/core/components/ion-modal';
import { defineCustomElement as alertElement } from '@ionic/core/components/ion-alert';
import { defineCustomElement as tabBar } from '@ionic/core/components/ion-tab-bar';
import { defineCustomElement as tabButton } from '@ionic/core/components/ion-tab-button';
import { defineCustomElement as label } from '@ionic/core/components/ion-label';
import { addIcons } from 'ionicons';
import {
  arrowBackOutline,
  barbellOutline,
  calendarOutline,
  libraryOutline,
  timeOutline,
  timerOutline,
  checkmarkCircleOutline,
  refreshOutline,
  closeOutline,
  addOutline,
  listOutline,
  flashOutline,
  closeCircleOutline,
  trashOutline,
  optionsOutline,
  searchOutline,
  chevronDownOutline,
} from 'ionicons/icons';
import { defineDashboardElements } from '../../../dashboard/leptos-elements';
export function defineFitnessElements(): void {
  defineDashboardElements();
  [modal, alertElement, tabBar, tabButton, label].forEach((f) => f());
  addIcons({
    arrowBackOutline,
    barbellOutline,
    calendarOutline,
    libraryOutline,
    timeOutline,
    timerOutline,
    checkmarkCircleOutline,
    refreshOutline,
    closeOutline,
    addOutline,
    listOutline,
    flashOutline,
    closeCircleOutline,
    trashOutline,
    optionsOutline,
    searchOutline,
    chevronDownOutline,
  });
}
