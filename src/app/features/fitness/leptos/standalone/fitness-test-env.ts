import { setAssetPath as coreAssets } from '@ionic/core/components';
import { setAssetPath as iconAssets } from 'ionicons/components';
import { defineFitnessElements } from './elements';
export function installWorkoutTestElements(): void {
  coreAssets(document.baseURI);
  iconAssets(document.baseURI);
  defineFitnessElements();
}
