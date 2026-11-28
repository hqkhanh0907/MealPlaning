import { defineCustomElement as defineButton } from '@ionic/core/components/ion-button';
import { defineCustomElement as defineButtons } from '@ionic/core/components/ion-buttons';
import { defineCustomElement as defineContent } from '@ionic/core/components/ion-content';
import { defineCustomElement as defineFooter } from '@ionic/core/components/ion-footer';
import { defineCustomElement as defineHeader } from '@ionic/core/components/ion-header';
import { defineCustomElement as defineProgress } from '@ionic/core/components/ion-progress-bar';
import { defineCustomElement as defineText } from '@ionic/core/components/ion-text';
import { defineCustomElement as defineTitle } from '@ionic/core/components/ion-title';
import { defineCustomElement as defineToolbar } from '@ionic/core/components/ion-toolbar';
import { addIcons } from 'ionicons';
import { defineCustomElement as defineIcon } from 'ionicons/components/ion-icon';
import {
  arrowBackOutline,
  barbellOutline,
  bodyOutline,
  checkmark,
  chevronDownOutline,
  scaleOutline,
  trophyOutline,
} from 'ionicons/icons';

export function defineOnboardingElements(): void {
  [
    defineButton,
    defineButtons,
    defineContent,
    defineFooter,
    defineHeader,
    defineProgress,
    defineText,
    defineTitle,
    defineToolbar,
    defineIcon,
  ].forEach((register) => register());
  addIcons({
    arrowBackOutline,
    barbellOutline,
    bodyOutline,
    checkmark,
    chevronDownOutline,
    scaleOutline,
    trophyOutline,
  });
}
