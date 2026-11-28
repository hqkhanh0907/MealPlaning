import { defineCustomElement as button } from '@ionic/core/components/ion-button';
import { defineCustomElement as buttons } from '@ionic/core/components/ion-buttons';
import { defineCustomElement as checkbox } from '@ionic/core/components/ion-checkbox';
import { defineCustomElement as content } from '@ionic/core/components/ion-content';
import { defineCustomElement as footer } from '@ionic/core/components/ion-footer';
import { defineCustomElement as header } from '@ionic/core/components/ion-header';
import { defineCustomElement as title } from '@ionic/core/components/ion-title';
import { defineCustomElement as toolbar } from '@ionic/core/components/ion-toolbar';
import { defineCustomElement as icon } from 'ionicons/components/ion-icon';

export function defineDashboardElements(): void {
  [button, buttons, checkbox, content, footer, header, icon, title, toolbar].forEach((define) =>
    define(),
  );
}
