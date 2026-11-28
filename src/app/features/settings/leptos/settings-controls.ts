import { defineCustomElement as button } from '@ionic/core/components/ion-button';
import { defineCustomElement as item } from '@ionic/core/components/ion-item';
import { defineCustomElement as label } from '@ionic/core/components/ion-label';
import { defineCustomElement as list } from '@ionic/core/components/ion-list';
import { defineCustomElement as listHeader } from '@ionic/core/components/ion-list-header';
import { defineCustomElement as note } from '@ionic/core/components/ion-note';
import { defineCustomElement as toggle } from '@ionic/core/components/ion-toggle';
import { defineCustomElement as radio } from '@ionic/core/components/ion-radio';
import { defineCustomElement as radioGroup } from '@ionic/core/components/ion-radio-group';
import { defineCustomElement as icon } from 'ionicons/components/ion-icon';
export function registerControls(): void {
  for (const register of [
    button,
    item,
    label,
    list,
    listHeader,
    note,
    toggle,
    radio,
    radioGroup,
    icon,
  ])
    register();
}
