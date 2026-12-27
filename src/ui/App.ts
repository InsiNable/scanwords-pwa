import { ScanwordCodec } from '../core/codec';
import { GameController } from '../core/gameController';
import type { ScanwordPuzzle } from '../core/models';
import { ScanwordRepository } from '../data/repository';
import { SettingsStore } from '../data/settingsStore';
import {
  bindBackdropDismiss,
  dismissAllOpenModals,
  downloadTextFile,
  pickTextFile,
  registerModalCleanup,
} from './format';
import { GameView } from './screens/GameView';
import { showGeneratorModal } from './screens/GeneratorModal';
import { LibraryView } from './screens/LibraryView';
import { SettingsView } from './screens/SettingsView';
import { StatsView } from './screens/StatsView';
import { applyThemeToDocument, getPalette } from './theme/themes';

type Route = 'library' | 'game' | 'stats' | 'settings';

export class ScanwordApp {
  private readonly root: HTMLElement;
  private readonly settingsStore = new SettingsStore();
  private readonly repository = new ScanwordRepository();
  private readonly gameController: GameController;

  private readonly libraryView: LibraryView;
  private readonly gameView: GameView;
  private readonly statsView: StatsView;
  private readonly settingsView: SettingsView;

  private currentRoute: Route = 'library';
  private previousBeforeSettings: Route = 'library';
  private pushedHistoryDepth = 0;
  private updateToastShown = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.gameController = new GameController(this.repository, () => this.settingsStore.current);

    this.libraryView = new LibraryView({
      onOpenPuzzle: (puzzle) => void this.openPuzzle(puzzle),
      onDeleteCustomPuzzle: (puzzle) => this.confirmDeleteCustomPuzzle(puzzle),
      onOpenGenerator: () => this.openGenerator(),
      onImportFile: () => void this.launchImport(),
      onOpenStats: () => this.navigateTo('stats', true),
      onOpenSettings: () => {
        this.previousBeforeSettings = 'library';
        this.navigateTo('settings', true);
      },
    });

    this.gameView = new GameView(this.gameController, {
      onBack: () => this.navigateBack('library'),
      onOpenSettings: () => {
        this.previousBeforeSettings = 'game';
        this.gameView.boardCanvas.hideSystemKeyboard();
        this.navigateTo('settings', true);
      },
      onToggleInputMode: () => {
        const next =
          this.settingsStore.current.inputMode === 'SYSTEM_IME'
            ? 'IN_APP_RUSSIAN'
            : 'SYSTEM_IME';
        this.settingsStore.update({ inputMode: next, lazyKeyboardMode: 'OFF' });
      },
      onCycleLazyKeyboardMode: () => {
        const cur = this.settingsStore.current.lazyKeyboardMode;
        const next =
          cur === 'OFF' ? 'AROUND_CLICK' : cur === 'AROUND_CLICK' ? 'AROUND_BOARD' : 'OFF';
        this.settingsStore.update({ lazyKeyboardMode: next });
      },
      onExportCurrentPuzzle: () => this.exportCurrentPuzzle(),
    });

    this.statsView = new StatsView({
      onBack: () => this.navigateBack('library'),
      onExportBackup: () => void this.exportBackup(),
      onImportFile: () => void this.launchImport(),
    });

    this.settingsView = new SettingsView({
      onBack: () => this.navigateBack(this.previousBeforeSettings),
      onSelectTheme: (mode) => this.settingsStore.update({ themeMode: mode }),
      onSelectInputMode: (mode) => this.settingsStore.update({ inputMode: mode }),
      onSelectLazyKeyboardMode: (mode) => this.settingsStore.update({ lazyKeyboardMode: mode }),
      onUpdateSetting: (patch) => this.settingsStore.update(patch),
      onImportFile: () => void this.launchImport(),
      onExportBackup: () => void this.exportBackup(),
    });

    this.root.innerHTML = '';
    this.root.append(
      this.libraryView.element,
      this.gameView.element,
      this.statsView.element,
      this.settingsView.element,
    );

    this.bindReactiveStreams();
    this.bindLifecycleAndViewport();
    this.navigateTo('library', false);
    this.registerServiceWorker();

    void this.repository.initialize();
  }

  private bindReactiveStreams(): void {
    this.settingsStore.subscribe((settings) => {
      const palette = getPalette(settings.themeMode);
      applyThemeToDocument(palette);
      this.gameView.applyThemeAndSettings(palette, settings);
      this.settingsView.update(settings);
      this.gameController.onSettingsChanged(settings);
    });

    this.repository.subscribe((snap) => {
      this.libraryView.updateData(snap.starterPacks, snap.customPuzzles, snap.progressMap);
      this.statsView.update(snap.statistics);
    });

    this.gameController.subscribe((state) => {
      this.gameView.renderState(state);
    });
  }

  private bindLifecycleAndViewport(): void {
    // Sync app height to visualViewport so iOS Safari virtual keyboard never covers the active cell
    const syncViewportHeight = () => {
      const vv = window.visualViewport;
      const h = vv ? Math.round(vv.height) : window.innerHeight;
      document.documentElement.style.setProperty('--app-height', `${h}px`);
      if (this.currentRoute === 'game') {
        this.gameView.boardCanvas.onViewportResized();
      }
    };
    syncViewportHeight();
    window.addEventListener('resize', syncViewportHeight);
    window.visualViewport?.addEventListener('resize', syncViewportHeight);

    document.addEventListener('visibilitychange', () => {
      this.gameController.setPaused(document.hidden);
    });

    window.addEventListener('pagehide', () => {
      void this.gameController.persistNow();
    });

    // Browser / iOS swipe-back navigation
    if (typeof history !== 'undefined') {
      try {
        history.replaceState({ route: 'library', depth: 0 }, '');
      } catch {
        // ignore in restricted contexts
      }
    }

    window.addEventListener('popstate', (event) => {
      dismissAllOpenModals();
      const state = event.state as { route?: Route; depth?: number } | null;
      let targetRoute: Route;
      if (
        state &&
        (state.route === 'library' ||
          state.route === 'game' ||
          state.route === 'stats' ||
          state.route === 'settings')
      ) {
        targetRoute = state.route;
        this.pushedHistoryDepth =
          typeof state.depth === 'number' && state.depth >= 0
            ? state.depth
            : Math.max(0, this.pushedHistoryDepth - 1);
      } else {
        targetRoute =
          this.currentRoute === 'settings' ? this.previousBeforeSettings : 'library';
        this.pushedHistoryDepth = Math.max(0, this.pushedHistoryDepth - 1);
      }

      if (targetRoute === 'game' && !this.gameController.state.board) {
        targetRoute = 'library';
      }
      if (this.currentRoute === 'game' && targetRoute !== 'game') {
        this.gameController.closePuzzle();
      } else if (targetRoute === 'game' && this.currentRoute !== 'game') {
        this.gameController.resumeIfOpen();
      }
      this.applyRoute(targetRoute);
    });
  }

  private applyRoute(route: Route): void {
    this.currentRoute = route;
    this.libraryView.element.hidden = route !== 'library';
    this.gameView.element.hidden = route !== 'game';
    this.statsView.element.hidden = route !== 'stats';
    this.settingsView.element.hidden = route !== 'settings';

    this.gameView.setActive(route === 'game');

    if (route === 'settings') {
      void this.repository
        .getLexiconWordCount()
        .then((count) => this.settingsView.update(this.settingsStore.current, count))
        .catch(() => {});
    }
  }

  private navigateTo(route: Route, pushHistory: boolean): void {
    dismissAllOpenModals();
    if (pushHistory && typeof history !== 'undefined') {
      this.pushedHistoryDepth++;
      try {
        history.pushState({ route, depth: this.pushedHistoryDepth }, '');
      } catch {
        this.pushedHistoryDepth--;
      }
    }
    this.applyRoute(route);
  }

  private navigateBack(fallbackRoute: Route): void {
    dismissAllOpenModals();
    if (this.currentRoute === 'game') {
      this.gameController.closePuzzle();
    }
    if (this.pushedHistoryDepth > 0 && typeof history !== 'undefined') {
      history.back();
    } else {
      this.applyRoute(fallbackRoute);
    }
  }

  private returnToLibraryRoot(): void {
    dismissAllOpenModals();
    if (this.currentRoute === 'game') {
      this.gameController.closePuzzle();
    }
    if (this.pushedHistoryDepth > 0 && typeof history !== 'undefined') {
      history.go(-this.pushedHistoryDepth);
    } else {
      this.applyRoute('library');
    }
  }

  private async openPuzzle(puzzle: ScanwordPuzzle): Promise<void> {
    await this.gameController.openPuzzle(puzzle);
    this.navigateTo('game', true);
  }

  private openGenerator(): void {
    showGeneratorModal(async (config) => {
      const outcome = await this.repository.generateAndSavePuzzle(config);
      await this.openPuzzle(outcome.puzzle);
    });
  }

  private confirmDeleteCustomPuzzle(puzzle: ScanwordPuzzle): void {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    registerModalCleanup(backdrop, () => backdrop.remove());
    const card = document.createElement('div');
    card.className = 'modal-card modal-compact';
    const h2 = document.createElement('h2');
    h2.className = 'modal-title';
    h2.textContent = 'Удалить сканворд?';
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = `Сканворд «${puzzle.title}» и прогресс будут удалены.`;
    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pill-btn';
    cancel.textContent = 'Отмена';
    cancel.addEventListener('click', () => backdrop.remove());

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'pill-btn filled';
    del.textContent = 'Удалить';
    del.addEventListener('click', () => {
      backdrop.remove();
      void this.repository.deleteCustomPuzzle(puzzle.id);
    });

    bindBackdropDismiss(backdrop, () => backdrop.remove());
    actions.append(cancel, del);
    card.append(h2, p, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
  }

  private async launchImport(): Promise<void> {
    const raw = await pickTextFile();
    if (!raw) return;
    try {
      const summary = await this.repository.importFromJson(raw);
      this.libraryView.setSnackbar(summary.messageRu);
      if (this.currentRoute !== 'library') {
        this.returnToLibraryRoot();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'некорректный файл';
      this.libraryView.setSnackbar(`Ошибка импорта: ${msg}`);
      if (this.currentRoute !== 'library') {
        this.returnToLibraryRoot();
      }
    }
  }

  private async exportBackup(): Promise<void> {
    try {
      const json = await this.repository.exportBackupJson();
      downloadTextFile('scanwords_backup.json', json);
      this.libraryView.setSnackbar('Резервная копия сохранена (scanwords_backup.json)');
    } catch (err) {
      this.libraryView.setSnackbar(
        `Ошибка экспорта: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private exportCurrentPuzzle(): void {
    const puzzle = this.gameController.state.board?.puzzle;
    if (!puzzle) return;
    const json = ScanwordCodec.encodePuzzle(puzzle, true);
    downloadTextFile(`${puzzle.id}.scw.json`, json);
  }

  private registerServiceWorker(): void {
    if (!('serviceWorker' in navigator)) return;
    // Only register SW in production builds (skip Vite dev HMR)
    if (import.meta.env.DEV) return;

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((reg) => {
          if (reg.waiting && navigator.serviceWorker.controller) {
            this.showUpdateToast(reg.waiting);
          }
          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                this.showUpdateToast(newWorker);
              }
            });
          });
        })
        .catch(() => {
          // Non-fatal in non-HTTPS contexts
        });
    });
  }

  private showUpdateToast(worker: ServiceWorker): void {
    if (this.updateToastShown) return;
    this.updateToastShown = true;
    const toast = document.createElement('div');
    toast.className = 'update-toast';
    const text = document.createElement('span');
    text.textContent = 'Доступна новая версия приложения';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill-btn compact filled';
    btn.textContent = 'Обновить';
    btn.addEventListener('click', () => {
      btn.disabled = true;
      let reloaded = false;
      const reloadOnce = () => {
        if (reloaded) return;
        reloaded = true;
        window.location.reload();
      };
      navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true });
      worker.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(reloadOnce, 1200);
    });
    toast.append(text, btn);
    document.body.appendChild(toast);
  }
}
