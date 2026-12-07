<script lang="ts">
  import { fade, fly } from "svelte/transition";
  import { KEYBIND_ACTIONS } from "$lib/features/keybinds/keybindDefinitions";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { commandPalette } from "$lib/features/command-palette/palette.svelte";
  import {
    ACTION_META,
    CATEGORY_LABEL_KEYS,
    actionApplies,
    categoryOrder,
    commandApplies,
    type FileKind,
    type PaletteCategory,
    type PaletteCommand,
  } from "$lib/features/command-palette/paletteData";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import { getFileName } from "$lib/services/files";

  interface EntryItem {
    kind: "action" | "command";
    id: string;
    label: string;
    description: string;
    parts: string[];
    category: PaletteCategory;
    order: number;
    run?: () => void;
  }

  interface FileItem {
    kind: "file";
    id: string;
    path: string;
    name: string;
  }

  type PaletteItem = EntryItem | FileItem;

  let {
    actions,
    commands,
    fileKind,
    libraryOpen,
    fileList,
    onOpenFile,
  }: {
    actions: Record<string, () => void>;
    commands: PaletteCommand[];
    fileKind: FileKind;
    libraryOpen: boolean;
    fileList: string[];
    onOpenFile: (path: string) => void;
  } = $props();

  const t = locale.t;

  let query = $state("");
  let activeIndex = $state(0);
  let inputEl = $state<HTMLInputElement | null>(null);
  let bodyEl = $state<HTMLDivElement | null>(null);

  function duration(ms: number): number {
    return appearance.reducedMotion ? 0 : ms;
  }

  const actionItems = $derived(
    KEYBIND_ACTIONS.flatMap((action) => {
      if (action.context === "system" || !actions[action.id]) return [];
      const meta = ACTION_META[action.id];
      if (meta && !actionApplies(meta, fileKind, libraryOpen)) return [];
      const binding = keybindStore.label(action.id);
      return [
        {
          kind: "action" as const,
          id: action.id,
          label: t(action.label),
          description: t(action.description),
          parts: binding ? binding.split(" + ") : [],
          category: meta?.category ?? "general",
          order: meta?.order ?? 100,
          run: actions[action.id],
        },
      ];
    }),
  );

  const commandItems = $derived(
    commands
      .filter((command) => commandApplies(command, fileKind))
      .map((command) => ({
        kind: "command" as const,
        id: command.id,
        label: command.label,
        description: "",
        parts: [],
        category: command.category,
        order: command.order ?? 100,
        run: command.run,
      })),
  );

  const fileItems = $derived(
    fileList.map((path) => ({
      kind: "file" as const,
      id: `file:${path}`,
      path,
      name: getFileName(path),
    })),
  );

  const needle = $derived(query.trim().toLowerCase());

  function matches(item: EntryItem): boolean {
    if (!needle) return true;
    return (
      item.label.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle)
    );
  }

  const allEntries = $derived<EntryItem[]>([...actionItems, ...commandItems]);

  const favoriteEntries = $derived(
    commandPalette.favorites
      .map((id) => allEntries.find((item) => item.id === id))
      .filter((item): item is EntryItem => !!item && matches(item)),
  );

  const categorySections = $derived(
    categoryOrder(fileKind)
      .map((category) => ({
        category,
        label: t(CATEGORY_LABEL_KEYS[category]),
        items: allEntries
          .filter(
            (item) =>
              item.category === category &&
              !commandPalette.isFavorite(item.id) &&
              matches(item),
          )
          .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)),
      }))
      .filter((section) => section.items.length > 0),
  );

  const filteredFiles = $derived.by(() => {
    if (!needle) return fileItems.slice(0, 8);
    return fileItems
      .filter((item) => item.name.toLowerCase().includes(needle))
      .slice(0, 12);
  });

  const orderedEntries = $derived([
    ...favoriteEntries,
    ...categorySections.flatMap((section) => section.items),
  ]);

  const items = $derived<PaletteItem[]>([...orderedEntries, ...filteredFiles]);

  const indexById = $derived(
    new Map<string, number>(items.map((item, index) => [item.id, index])),
  );

  let wasOpen = false;

  $effect(() => {
    const isOpen = commandPalette.isOpen;
    if (isOpen && !wasOpen) {
      query = "";
      activeIndex = 0;
      requestAnimationFrame(() => {
        inputEl?.focus();
        inputEl?.select();
      });
    }
    wasOpen = isOpen;
  });

  $effect(() => {
    if (activeIndex >= items.length) {
      activeIndex = Math.max(0, items.length - 1);
    }
  });

  $effect(() => {
    const index = activeIndex;
    if (!commandPalette.isOpen || !bodyEl) return;
    bodyEl
      .querySelector<HTMLElement>(`[data-palette-index="${index}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });

  function move(delta: number) {
    if (items.length === 0) return;
    activeIndex = (activeIndex + delta + items.length) % items.length;
  }

  function run(item: PaletteItem | undefined) {
    if (!item) return;
    commandPalette.close();
    if (item.kind === "file") onOpenFile(item.path);
    else item.run?.();
  }

  function toggleFavorite(id: string) {
    commandPalette.toggleFavorite(id);
    requestAnimationFrame(() => {
      const index = indexById.get(id);
      if (index !== undefined) activeIndex = index;
    });
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      move(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      move(-1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      run(items[activeIndex]);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      commandPalette.close();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
    }
  }
</script>

{#snippet entryRow(item: EntryItem)}
  {@const index = indexById.get(item.id) ?? 0}
  <div
    class="command-palette-item"
    class:selected={activeIndex === index}
    role="button"
    tabindex="-1"
    data-palette-index={index}
    aria-current={activeIndex === index ? "true" : undefined}
    onmouseenter={() => (activeIndex = index)}
    onkeydown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        run(item);
      }
    }}
    onclick={() => run(item)}
  >
    <span class="command-palette-label">{item.label}</span>
    <span class="command-palette-trailing">
      {#if item.parts.length > 0}
        <span class="command-palette-keys" aria-hidden="true">
          {#each item.parts as part, partIndex}
            <kbd
              class="cheat-sheet-key"
              class:cheat-sheet-key-main={partIndex === item.parts.length - 1}
              >{part}</kbd
            >
          {/each}
        </span>
      {/if}
      <button
        type="button"
        tabindex="-1"
        class="command-palette-star"
        class:active={commandPalette.isFavorite(item.id)}
        aria-pressed={commandPalette.isFavorite(item.id)}
        aria-label={commandPalette.isFavorite(item.id)
          ? t("shell.commandPalette.favoriteRemove")
          : t("shell.commandPalette.favoriteAdd")}
        onmousedown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onclick={(event) => {
          event.stopPropagation();
          toggleFavorite(item.id);
        }}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill={commandPalette.isFavorite(item.id) ? "currentColor" : "none"}
          stroke="currentColor"
          stroke-width="2"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polygon
            points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"
          />
        </svg>
      </button>
    </span>
  </div>
{/snippet}

{#snippet fileRow(item: FileItem)}
  {@const index = indexById.get(item.id) ?? 0}
  <div
    class="command-palette-item"
    class:selected={activeIndex === index}
    role="button"
    tabindex="-1"
    data-palette-index={index}
    aria-current={activeIndex === index ? "true" : undefined}
    onmouseenter={() => (activeIndex = index)}
    onkeydown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        run(item);
      }
    }}
    onclick={() => run(item)}
  >
    <span class="command-palette-label">{item.name}</span>
  </div>
{/snippet}

{#if commandPalette.isOpen}
  <div
    class="command-palette-overlay"
    role="presentation"
    transition:fade={{ duration: duration(120) }}
    onmousedown={(event) => {
      if (event.target === event.currentTarget) commandPalette.close();
    }}
  >
    <div
      class="command-palette"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label={t("shell.commandPalette.title")}
      in:fly={{ y: -6, duration: duration(160), opacity: 0 }}
      out:fly={{ y: -4, duration: duration(100), opacity: 0 }}
      onkeydown={handleKeydown}
    >
      <div class="command-palette-search">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.5" y2="16.5" />
        </svg>
        <input
          bind:this={inputEl}
          bind:value={query}
          class="command-palette-input"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder={t("shell.commandPalette.placeholder")}
          aria-label={t("shell.commandPalette.placeholder")}
          oninput={() => (activeIndex = 0)}
        />
        <kbd class="cheat-sheet-key">Esc</kbd>
      </div>

      <div class="command-palette-body" bind:this={bodyEl}>
        {#if favoriteEntries.length > 0}
          <p class="command-palette-group">
            {t("shell.commandPalette.favorites")}
          </p>
          {#each favoriteEntries as item (item.id)}
            {@render entryRow(item)}
          {/each}
        {/if}

        {#each categorySections as section (section.category)}
          <p class="command-palette-group">{section.label}</p>
          {#each section.items as item (item.id)}
            {@render entryRow(item)}
          {/each}
        {/each}

        {#if filteredFiles.length > 0}
          <p class="command-palette-group">{t("shell.commandPalette.files")}</p>
          {#each filteredFiles as item (item.id)}
            {@render fileRow(item)}
          {/each}
        {/if}

        {#if items.length === 0}
          <p class="command-palette-empty">
            {t("shell.commandPalette.empty")}
          </p>
        {/if}
      </div>
    </div>
  </div>
{/if}
