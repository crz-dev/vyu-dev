export type FeedbackSection = "feedback" | "bug" | "feature" | "security";

function createMenuVisibilityStore() {
  let editMenuVisible = $state(false);
  let markupMenuVisible = $state(false);
  let effectsMenuVisible = $state(false);
  let equalizerMenuVisible = $state(false);
  let queueMenuVisible = $state(false);
  let sleepTimerMenuVisible = $state(false);
  let appDropdownVisible = $state(false);
  let settingsOpen = $state(false);
  let settingsInstance = $state(0);
  let settingsSection = $state<string | null>(null);
  let settingsGroup = $state<string | null>(null);
  let accessibilityOpen = $state(false);
  let accessibilityInstance = $state(0);
  let helpOpen = $state(false);
  let helpInstance = $state(0);
  let aboutOpen = $state(false);
  let aboutInstance = $state(0);
  let feedbackOpen = $state(false);
  let feedbackInstance = $state(0);
  let feedbackSection = $state<FeedbackSection | null>(null);
  let networkOpen = $state(false);
  let networkRequest = $state("");
  let libraryOpen = $state(false);
  let tsMenuOpen = $state(false);
  let loopMenuOpen = $state(false);
  let audioTrackMenuOpen = $state(false);
  let subtitleMenuOpen = $state(false);

  // Saved state for viewer menus when library is open
  let savedViewerMenus: {
    editMenuVisible: boolean;
    markupMenuVisible: boolean;
    effectsMenuVisible: boolean;
    equalizerMenuVisible: boolean;
    queueMenuVisible: boolean;
  } | null = null;

  return {
    get editMenuVisible() {
      return editMenuVisible;
    },
    set editMenuVisible(v: boolean) {
      editMenuVisible = v;
    },
    get markupMenuVisible() {
      return markupMenuVisible;
    },
    set markupMenuVisible(v: boolean) {
      markupMenuVisible = v;
    },
    get effectsMenuVisible() {
      return effectsMenuVisible;
    },
    set effectsMenuVisible(v: boolean) {
      effectsMenuVisible = v;
    },
    get equalizerMenuVisible() {
      return equalizerMenuVisible;
    },
    set equalizerMenuVisible(v: boolean) {
      equalizerMenuVisible = v;
    },
    get queueMenuVisible() {
      return queueMenuVisible;
    },
    set queueMenuVisible(v: boolean) {
      queueMenuVisible = v;
    },
    get sleepTimerMenuVisible() {
      return sleepTimerMenuVisible;
    },
    set sleepTimerMenuVisible(v: boolean) {
      sleepTimerMenuVisible = v;
    },
    get appDropdownVisible() {
      return appDropdownVisible;
    },
    set appDropdownVisible(v: boolean) {
      appDropdownVisible = v;
    },
    get settingsOpen() {
      return settingsOpen;
    },
    set settingsOpen(v: boolean) {
      if (v && !settingsOpen) settingsInstance++;
      settingsOpen = v;
    },
    get settingsInstance() {
      return settingsInstance;
    },
    openSettingsAt(section: string, group?: string) {
      settingsSection = section;
      settingsGroup = group ?? null;
      if (!settingsOpen) settingsInstance++;
      settingsOpen = true;
    },
    get settingsSection() {
      return settingsSection;
    },
    get settingsGroup() {
      return settingsGroup;
    },
    clearSettingsSection() {
      settingsSection = null;
      settingsGroup = null;
    },
    get accessibilityOpen() {
      return accessibilityOpen;
    },
    set accessibilityOpen(v: boolean) {
      if (v && !accessibilityOpen) accessibilityInstance++;
      accessibilityOpen = v;
    },
    get accessibilityInstance() {
      return accessibilityInstance;
    },
    get helpOpen() {
      return helpOpen;
    },
    set helpOpen(v: boolean) {
      if (v && !helpOpen) helpInstance++;
      helpOpen = v;
    },
    get helpInstance() {
      return helpInstance;
    },
    get aboutOpen() {
      return aboutOpen;
    },
    set aboutOpen(v: boolean) {
      if (v && !aboutOpen) aboutInstance++;
      aboutOpen = v;
    },
    get aboutInstance() {
      return aboutInstance;
    },
    get feedbackOpen() {
      return feedbackOpen;
    },
    set feedbackOpen(v: boolean) {
      if (v && !feedbackOpen) feedbackInstance++;
      feedbackOpen = v;
    },
    get feedbackInstance() {
      return feedbackInstance;
    },
    get feedbackSection() {
      return feedbackSection;
    },
    set feedbackSection(v: FeedbackSection | null) {
      feedbackSection = v;
    },
    get networkOpen() {
      return networkOpen;
    },
    set networkOpen(v: boolean) {
      networkOpen = v;
    },
    get networkRequest() {
      return networkRequest;
    },
    set networkRequest(v: string) {
      networkRequest = v;
    },
    get libraryOpen() {
      return libraryOpen;
    },
    set libraryOpen(v: boolean) {
      libraryOpen = v;
    },
    get tsMenuOpen() {
      return tsMenuOpen;
    },
    set tsMenuOpen(v: boolean) {
      tsMenuOpen = v;
      if (v) {
        loopMenuOpen = false;
        audioTrackMenuOpen = false;
        subtitleMenuOpen = false;
      }
    },
    get loopMenuOpen() {
      return loopMenuOpen;
    },
    set loopMenuOpen(v: boolean) {
      loopMenuOpen = v;
      if (v) {
        tsMenuOpen = false;
        audioTrackMenuOpen = false;
        subtitleMenuOpen = false;
      }
    },
    get audioTrackMenuOpen() {
      return audioTrackMenuOpen;
    },
    set audioTrackMenuOpen(v: boolean) {
      audioTrackMenuOpen = v;
      if (v) {
        tsMenuOpen = false;
        loopMenuOpen = false;
        subtitleMenuOpen = false;
      }
    },
    get subtitleMenuOpen() {
      return subtitleMenuOpen;
    },
    set subtitleMenuOpen(v: boolean) {
      subtitleMenuOpen = v;
      if (v) {
        tsMenuOpen = false;
        loopMenuOpen = false;
        audioTrackMenuOpen = false;
      }
    },
    get isAnyOpen() {
      return !!(
        editMenuVisible ||
        markupMenuVisible ||
        effectsMenuVisible ||
        equalizerMenuVisible ||
        queueMenuVisible ||
        sleepTimerMenuVisible ||
        appDropdownVisible ||
        settingsOpen ||
        accessibilityOpen ||
        helpOpen ||
        aboutOpen ||
        feedbackOpen ||
        networkOpen ||
        libraryOpen ||
        tsMenuOpen ||
        audioTrackMenuOpen ||
        subtitleMenuOpen
      );
    },
    /** Overlays that sit above the library; used where the library itself is
     * the surface being operated on (library find). */
    get isAnyOpenExceptLibrary() {
      return !!(
        editMenuVisible ||
        markupMenuVisible ||
        effectsMenuVisible ||
        equalizerMenuVisible ||
        queueMenuVisible ||
        sleepTimerMenuVisible ||
        appDropdownVisible ||
        settingsOpen ||
        accessibilityOpen ||
        helpOpen ||
        aboutOpen ||
        feedbackOpen ||
        networkOpen ||
        tsMenuOpen ||
        audioTrackMenuOpen ||
        subtitleMenuOpen
      );
    },
    saveViewerMenus() {
      audioTrackMenuOpen = false;
      subtitleMenuOpen = false;
      savedViewerMenus = {
        editMenuVisible,
        markupMenuVisible,
        effectsMenuVisible,
        equalizerMenuVisible,
        queueMenuVisible,
      };
      editMenuVisible = false;
      markupMenuVisible = false;
      effectsMenuVisible = false;
      equalizerMenuVisible = false;
      queueMenuVisible = false;
      sleepTimerMenuVisible = false;
    },
    restoreViewerMenus() {
      if (!savedViewerMenus) return;
      editMenuVisible = savedViewerMenus.editMenuVisible;
      markupMenuVisible = savedViewerMenus.markupMenuVisible;
      effectsMenuVisible = savedViewerMenus.effectsMenuVisible;
      equalizerMenuVisible = savedViewerMenus.equalizerMenuVisible;
      queueMenuVisible = savedViewerMenus.queueMenuVisible;
      savedViewerMenus = null;
    },
    closeAll() {
      editMenuVisible = false;
      markupMenuVisible = false;
      effectsMenuVisible = false;
      equalizerMenuVisible = false;
      queueMenuVisible = false;
      sleepTimerMenuVisible = false;
      appDropdownVisible = false;
      settingsOpen = false;
      settingsSection = null;
      settingsGroup = null;
      accessibilityOpen = false;
      helpOpen = false;
      aboutOpen = false;
      feedbackOpen = false;
      networkOpen = false;
      libraryOpen = false;
      tsMenuOpen = false;
    },
  };
}

export type MenuVisibilityStore = typeof menuStore;
export const menuStore = createMenuVisibilityStore();

export interface MenuActionsDeps {
  closeContextMenu: () => void;
  getFilePath: () => string;
  setEditingFilePath: (path: string) => void;
}

export function createMenuActions(deps: MenuActionsDeps) {
  function openEditMenu() {
    if (!deps.getFilePath()) return;
    deps.closeContextMenu();
    deps.setEditingFilePath(deps.getFilePath());
    menuStore.editMenuVisible = true;
  }

  function closeEditMenu() {
    menuStore.editMenuVisible = false;
  }

  function openMarkupMenu() {
    if (!deps.getFilePath()) return;
    deps.closeContextMenu();
    menuStore.markupMenuVisible = true;
  }

  function closeMarkupMenu() {
    menuStore.markupMenuVisible = false;
  }

  function openEffectsMenu() {
    deps.closeContextMenu();
    menuStore.effectsMenuVisible = true;
  }

  function closeEffectsMenu() {
    menuStore.effectsMenuVisible = false;
  }

  function openEqualizerMenu() {
    deps.closeContextMenu();
    menuStore.equalizerMenuVisible = true;
  }

  function closeEqualizerMenu() {
    menuStore.equalizerMenuVisible = false;
  }

  function toggleQueueMenu() {
    menuStore.queueMenuVisible = !menuStore.queueMenuVisible;
  }

  function closeQueueMenu() {
    menuStore.queueMenuVisible = false;
  }

  function toggleSleepTimerMenu() {
    menuStore.sleepTimerMenuVisible = !menuStore.sleepTimerMenuVisible;
  }

  function closeSleepTimerMenu() {
    menuStore.sleepTimerMenuVisible = false;
  }

  return {
    openEditMenu,
    closeEditMenu,
    openMarkupMenu,
    closeMarkupMenu,
    openEffectsMenu,
    closeEffectsMenu,
    openEqualizerMenu,
    closeEqualizerMenu,
    toggleQueueMenu,
    closeQueueMenu,
    toggleSleepTimerMenu,
    closeSleepTimerMenu,
  };
}

export function createMenuBindings() {
  return {
    get appDropdownVisible() {
      return menuStore.appDropdownVisible;
    },
    toggleAppDropdown: () =>
      (menuStore.appDropdownVisible = !menuStore.appDropdownVisible),
    closeAppDropdown: () => (menuStore.appDropdownVisible = false),
    openSettings: () => (menuStore.settingsOpen = true),
    openAccessibility: () => (menuStore.accessibilityOpen = true),
    openHelp: () => (menuStore.helpOpen = true),
    openAbout: () => (menuStore.aboutOpen = true),
    openFeedback: (section?: FeedbackSection) => {
      menuStore.feedbackSection = section ?? null;
      menuStore.feedbackOpen = true;
    },
    get settingsOpen() {
      return menuStore.settingsOpen;
    },
    closeSettings: () => {
      menuStore.settingsOpen = false;
      menuStore.clearSettingsSection();
    },
    get accessibilityOpen() {
      return menuStore.accessibilityOpen;
    },
    closeAccessibility: () => (menuStore.accessibilityOpen = false),
    get helpOpen() {
      return menuStore.helpOpen;
    },
    closeHelp: () => (menuStore.helpOpen = false),
    get aboutOpen() {
      return menuStore.aboutOpen;
    },
    closeAbout: () => (menuStore.aboutOpen = false),
    get feedbackOpen() {
      return menuStore.feedbackOpen;
    },
    get feedbackSection() {
      return menuStore.feedbackSection;
    },
    closeFeedback: () => (menuStore.feedbackOpen = false),
    openLibrary: () => (menuStore.libraryOpen = true),
    closeLibrary: () => (menuStore.libraryOpen = false),
    get libraryOpen() {
      return menuStore.libraryOpen;
    },
  };
}

export function areDialogsOpen(deps: {
  contextMenuStore: { isOpen: boolean };
  menuStore: { isAnyOpen: boolean };
  markerStore: { tsEditMenu: { visible: boolean } };
  deleteStore: { deleteConfirm: boolean; multiDeleteConfirm: boolean };
  propertiesOpen: boolean;
  libraryPropertiesOpen: boolean;
  shareOpen: boolean;
  clips: { clipDeleteConfirm: { visible: boolean } };
  editDialogStore: {
    editApplyConfirm: boolean;
    editTransparencyConfirm: boolean;
  };
  sort: { menuVisible: boolean };
}): boolean {
  // Only visible modal surfaces belong here. Invisible flags (for example a
  // media-error banner) must not disable the global keybind handler.
  return (
    deps.contextMenuStore.isOpen ||
    deps.menuStore.isAnyOpen ||
    deps.markerStore.tsEditMenu.visible ||
    deps.deleteStore.deleteConfirm ||
    deps.deleteStore.multiDeleteConfirm ||
    deps.propertiesOpen ||
    deps.libraryPropertiesOpen ||
    deps.shareOpen ||
    deps.clips.clipDeleteConfirm.visible ||
    deps.editDialogStore.editApplyConfirm ||
    deps.editDialogStore.editTransparencyConfirm ||
    deps.sort.menuVisible
  );
}
