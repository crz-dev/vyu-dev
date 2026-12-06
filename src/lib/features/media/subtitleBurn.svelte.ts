function createSubtitleBurn() {
  let enabled = $state(false);

  function setEnabled(value: boolean) {
    enabled = value;
  }

  function toggle() {
    enabled = !enabled;
  }

  return {
    get enabled() {
      return enabled;
    },
    setEnabled,
    toggle,
  };
}

export const subtitleBurn = createSubtitleBurn();
