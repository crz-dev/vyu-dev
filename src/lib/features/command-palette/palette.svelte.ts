import {
  loadPaletteFavorites,
  savePaletteFavorites,
} from "$lib/services/storage";

function createCommandPalette() {
  let isOpen = $state(false);
  let favorites = $state<string[]>(
    typeof localStorage !== "undefined" ? loadPaletteFavorites() : [],
  );

  function open() {
    isOpen = true;
  }

  function close() {
    isOpen = false;
  }

  function toggle() {
    isOpen = !isOpen;
  }

  function isFavorite(id: string): boolean {
    return favorites.includes(id);
  }

  function toggleFavorite(id: string) {
    favorites = isFavorite(id)
      ? favorites.filter((entry) => entry !== id)
      : [id, ...favorites];
    savePaletteFavorites(favorites);
  }

  return {
    get isOpen() {
      return isOpen;
    },
    get favorites() {
      return favorites;
    },
    open,
    close,
    toggle,
    isFavorite,
    toggleFavorite,
  };
}

export const commandPalette = createCommandPalette();
