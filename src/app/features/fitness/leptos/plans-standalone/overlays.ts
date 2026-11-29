import { modalController } from '@ionic/core';
import { exerciseGuide } from '../../../../core/models/exercise-guides';
import type { Exercise } from '../../../../core/models/fitness.types';
import type { LibraryRegion, LibrarySnapshot } from '../library-standalone/types';
import { fitnessCatalog } from '../standalone/catalog-platform';
import type { FitnessCommand, FitnessLease } from '../standalone/data';
import { defineFitnessElements } from '../standalone/elements';
import type { PlansModule } from './types';

type ModalKind = 'editor' | 'picker' | 'guide';
interface RegionEvent {
  type: string;
  value: string;
}
type Place = Extract<FitnessCommand, { op: 'saveFitnessPlace' }>['place'];
type PickerSnapshot = LibrarySnapshot & {
  view: string;
  query: string;
  muscle: string | null;
  gear: string | null;
  placeId: string | null;
  saving: boolean;
};
type PickerPreferences = Pick<PickerSnapshot, 'query' | 'muscle' | 'gear' | 'placeId'>;
interface Overlay {
  kind: ModalKind;
  page: HTMLElement;
  modal?: HTMLIonModalElement;
  presentation?: Promise<void>;
  saving: boolean;
  closing?: boolean;
  cleanup?: () => void;
  canDismiss?: () => boolean;
  onClosed: () => void;
}
interface PlanOverlays {
  editor(snapshot: unknown): Promise<void>;
  picker(exercises: Exercise[]): Promise<void>;
  guide(id: string, name: string): Promise<void>;
  closeEditor(): void;
  closePicker(): void;
  closeGuide(): void;
  overlay(): boolean;
  back(): boolean;
  free(): void;
}
const programmatic = 'fitness-plans';
const disallowed = 'Workout account changed.';

export function openPlanOverlays(
  wasm: PlansModule,
  lease: FitnessLease,
  data: { command(command: FitnessCommand): Promise<unknown> },
  dispatch: (name: string, id?: string) => Promise<void>,
): PlanOverlays {
  let disposed = false;
  const active: Partial<Record<ModalKind, Overlay>> = {};
  const allocated = new Set<Overlay>();
  let editorView: LibraryRegion | undefined;
  let pickerPreferences: PickerPreferences | undefined;
  let pickerOpener: HTMLElement | undefined;

  function signedIn(): boolean {
    if (disposed) return false;
    if (lease.isCurrent()) return true;
    clear();
    return false;
  }

  function current(overlay: Overlay): boolean {
    return signedIn() && active[overlay.kind] === overlay;
  }

  function post(name: string, value?: string): void {
    if (signedIn()) {
      void dispatch(name, value).catch(() => signedIn());
    }
  }

  function start(kind: ModalKind, onClosed: () => void): Overlay {
    defineFitnessElements();
    const page = document.createElement('div');
    page.className = 'ion-page';
    const overlay = { kind, page, saving: false, onClosed };
    allocated.add(overlay);
    active[kind] = overlay;
    return overlay;
  }

  function cleanup(overlay: Overlay): void {
    if (!allocated.delete(overlay)) return;
    overlay.cleanup?.();
    overlay.page.remove();
  }

  function forget(overlay: Overlay): void {
    if (active[overlay.kind] !== overlay) return;
    delete active[overlay.kind];
    if (overlay.kind === 'editor') {
      editorView = undefined;
      pickerPreferences = pickerOpener = undefined;
    }
  }

  async function present(overlay: Overlay, label: string): Promise<boolean> {
    const modal = await modalController.create({
      component: overlay.page,
      canDismiss: async (_data, role) =>
        role === programmatic ||
        (current(overlay) && !overlay.saving && (overlay.canDismiss?.() ?? true)),
      htmlAttributes: {
        'aria-label': label,
        'data-rust-startup': 'fitness-plans',
        'data-rust-plans-overlay': overlay.kind,
      },
    });
    if (!current(overlay)) {
      modal.remove();
      return false;
    }
    overlay.modal = modal;
    modal.addEventListener(
      'ionModalDidDismiss',
      () => {
        const notify = current(overlay);
        forget(overlay);
        cleanup(overlay);
        if (notify) overlay.onClosed();
      },
      { once: true },
    );
    overlay.presentation = modal.present();
    await overlay.presentation;
    return current(overlay);
  }

  function close(overlay: Overlay, closed?: () => void): void {
    if (overlay.closing) return;
    overlay.closing = true;
    forget(overlay);
    if (!overlay.modal) {
      cleanup(overlay);
      closed?.();
      return;
    }
    const modal = overlay.modal;
    void Promise.resolve(overlay.presentation)
      .then(() => modal.dismiss(undefined, programmatic))
      .catch(() => undefined)
      .finally(() => {
        cleanup(overlay);
        modal.remove();
        closed?.();
      });
  }

  function clear(): void {
    for (const overlay of allocated) {
      close(overlay);
      cleanup(overlay);
    }
  }

  function restorePickerFocus(editor: Overlay, opener: HTMLElement | undefined): void {
    requestAnimationFrame(() => {
      if (!current(editor) || active.picker) return;
      const target = opener?.isConnected
        ? (opener.shadowRoot?.querySelector('button') ?? opener)
        : editor.page.querySelector<HTMLElement>('h2[tabindex]');
      target?.focus({ preventScroll: true });
    });
  }

  function closePicker(): void {
    if (!signedIn()) return;
    const { picker, editor } = active;
    if (!picker || !editor) return;
    const opener = pickerOpener;
    pickerOpener = undefined;
    close(picker, () => restorePickerFocus(editor, opener));
  }

  function closeEditor(): void {
    if (!signedIn() || !active.editor) return;
    closePicker();
    close(active.editor);
  }

  function closeGuide(): void {
    if (signedIn() && active.guide) close(active.guide);
  }

  return {
    async editor(snapshot: unknown): Promise<void> {
      if (!signedIn()) return;
      const saving = (snapshot as { saving: boolean }).saving;
      if (active.editor) {
        active.editor.saving = saving;
        editorView?.update(JSON.stringify(snapshot));
        return;
      }
      const overlay = start('editor', () => {
        if (active.picker) close(active.picker);
        post('editorCancel');
      });
      overlay.saving = saving;
      const handle = ({ type, value }: RegionEvent): void => {
        if (!current(overlay)) return;
        if (type === 'editorPick') {
          pickerOpener =
            overlay.page.querySelector<HTMLElement>(
              value ? `[data-plan-replace="${CSS.escape(value)}"]` : '#personal-plan-exercise',
            ) ?? undefined;
        }
        post(type, value);
      };
      try {
        const view = wasm.mountTrainingPlanEditor(overlay.page, JSON.stringify(snapshot), handle);
        editorView = view;
        overlay.cleanup = () => view.free();
        await present(overlay, 'Chỉnh giáo án');
      } catch (error) {
        if (!current(overlay)) return;
        closeEditor();
        throw error;
      }
    },

    async picker(exercises: Exercise[]): Promise<void> {
      if (!signedIn() || !active.editor || active.picker) return;
      const editor = active.editor;
      const opener = pickerOpener;
      const preference = pickerPreferences;
      const allowed = new Set(exercises.map(({ id }) => id));
      const catalog = fitnessCatalog(wasm);
      let restoring = !!preference;
      let frame: LibraryRegion | undefined;
      let results: LibraryRegion | undefined;
      let fullResults: ReturnType<typeof catalog.query> | undefined;
      let selected = false;
      const overlay = start('picker', () => {
        pickerOpener = undefined;
        post('editorClosePick');
        restorePickerFocus(editor, opener);
      });
      function render(snapshot: PickerSnapshot): void {
        overlay.saving = snapshot.saving;
        if (!restoring) {
          const { query, muscle, gear, placeId } = snapshot;
          pickerPreferences = { query, muscle, gear, placeId };
        }
        overlay.modal?.setAttribute(
          'aria-label',
          snapshot.view === 'place'
            ? 'Dụng cụ nơi tập'
            : snapshot.view === 'filters'
              ? 'Lọc bài tập'
              : 'Chọn bài tập',
        );
        frame?.update(JSON.stringify(snapshot));
        results?.update(JSON.stringify({ ...snapshot.results, ...fullResults, embedded: false }));
      }
      function effect(op: string, value?: unknown): unknown {
        if (op === 'current') return current(overlay);
        if (!current(overlay)) throw Error(disallowed);
        switch (op) {
          case 'seed':
          case 'seedReady':
            return;
          case 'exercises':
            return exercises;
          case 'places':
            return data.command({ op: 'fitnessPlaces' });
          case 'savePlace':
            return data.command({ op: 'saveFitnessPlace', place: value as Place });
          case 'changed':
            return;
          case 'configureIndex':
            return catalog.load(value as Exercise[]);
          case 'searchIndex':
            fullResults = catalog.query(value as Parameters<typeof catalog.query>[0]);
            return fullResults;
          case 'inventory':
            return catalog.inventory(value as string);
          case 'render':
            return render(value as PickerSnapshot);
          case 'focus':
            requestAnimationFrame(() => {
              if (!current(overlay)) return;
              void overlay.page.querySelector('ion-content')?.scrollToTop(0);
              overlay.page
                .querySelector<HTMLElement>(String(value))
                ?.focus({ preventScroll: true });
            });
            return;
          default:
            throw Error(`Unknown plan exercise picker operation: ${op}`);
        }
      }
      try {
        overlay.cleanup = () => catalog.free();
        const session = wasm.openStandaloneFitnessLibrary(lease.ownerId, lease.generation, effect);
        overlay.cleanup = () => {
          results?.free();
          frame?.free();
          session.free();
          catalog.free();
        };
        overlay.canDismiss = () => !session.back();
        const handle = ({ type, value }: RegionEvent): void => {
          if (!current(overlay) || restoring || selected) return;
          if (type === 'pick') {
            const available = fullResults?.rows.some(({ id }) => id === value);
            if (allowed.has(value) && available) {
              selected = true;
              post('editorSelect', value);
            }
          } else if (type === 'close') {
            post('editorClosePick');
          } else {
            void session.action(type, value).catch(() => current(overlay));
          }
        };
        const initial = session.snapshot();
        frame = wasm.mountFitnessLibraryFrame(overlay.page, initial, handle, true);
        const host = overlay.page.querySelector<HTMLElement>('[data-library-results]');
        if (!host) throw Error('Missing exercise picker results.');
        const snapshot = JSON.parse(initial) as PickerSnapshot;
        results = wasm.mountFitness(
          host,
          'exercises',
          JSON.stringify({ ...snapshot.results, embedded: false }),
          handle,
        );
        if (!(await present(overlay, 'Chọn bài tập'))) return;
        const loading = session.enter();
        if (preference) {
          const filters = [
            ['query', preference.query],
            ['muscle', preference.muscle],
            ['gear', preference.gear],
            ['place', preference.placeId],
          ] as const;
          for (const [action, value] of filters) {
            if (!current(overlay)) break;
            if (value) await session.action(action, value);
          }
        }
        await loading;
        if (current(overlay)) {
          restoring = false;
          render(JSON.parse(session.snapshot()) as PickerSnapshot);
        }
      } catch (error) {
        if (!current(overlay)) return;
        closePicker();
        throw error;
      }
    },

    async guide(id: string, name: string): Promise<void> {
      if (!signedIn() || active.guide) return;
      const overlay = start('guide', () => post('guideClose'));
      try {
        const view = wasm.mountFitnessLibraryGuide(
          overlay.page,
          JSON.stringify({ id, name, guide: exerciseGuide(id) ?? null }),
          ({ type }) => {
            if (current(overlay) && type === 'dismissGuide') post('guideClose');
          },
        );
        overlay.cleanup = () => view.free();
        await present(overlay, 'Cách thực hiện');
      } catch (error) {
        if (!current(overlay)) return;
        closeGuide();
        throw error;
      }
    },

    closeEditor,
    closePicker,
    closeGuide,
    overlay(): boolean {
      return signedIn() && Object.keys(active).length > 0;
    },
    back(): boolean {
      if (!signedIn()) return false;
      const overlay = active.picker ?? active.editor ?? active.guide;
      if (!overlay) return false;
      if (overlay.saving) return true;
      if (overlay.modal) {
        void overlay.modal.dismiss(undefined, 'backdrop').catch(() => current(overlay));
      } else {
        close(overlay);
        overlay.onClosed();
      }
      return true;
    },
    free(): void {
      if (disposed) return;
      disposed = true;
      clear();
    },
  };
}
