<script lang="ts">
  import { untrack } from "svelte";
  import { cubicInOut } from "svelte/easing";
  import { fade } from "svelte/transition";
  import { menuOut } from "$lib/features/menus/menuTransition";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import SettingsGroupIcon from "$lib/components/SettingsGroupIcon.svelte";
  import { showToast } from "$lib/components/toast.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import { copyTextToClipboard } from "$lib/services/clipboard";
  import type { FeedbackSection } from "$lib/features/menus/menuVisibility.svelte";
  import {
    FeedbackNotConfiguredError,
    ISSUE_URL,
    SECURITY_URL,
    submitFeedback,
    type FeedbackPayload,
  } from "./feedback";

  const MAX_CHARS = 200;
  const FIELD_MAX = 500;
  const LONG_MAX = 1200;

  let {
    feedbackOpen,
    closeFeedback,
    initialSection = null,
  }: {
    feedbackOpen: boolean;
    closeFeedback: () => void;
    initialSection?: FeedbackSection | null;
  } = $props();

  const t = locale.t;
  const tp = locale.tp;

  type Usefulness = "useful" | "neutral" | "not-used";
  type FeatureRating = Usefulness | "";
  type Frequency = "low" | "medium" | "high" | "";
  type Retention = "no" | "maybe" | "yes" | "";
  type Mode = FeedbackSection;
  type Severity = "low" | "medium" | "high" | "critical" | "";

  const tabs: { id: Mode; labelKey: string }[] = [
    { id: "feedback", labelKey: "dialogs.feedback.tabs.feedback" },
    { id: "feature", labelKey: "dialogs.feedback.tabs.feature" },
    { id: "bug", labelKey: "dialogs.feedback.tabs.bug" },
    { id: "security", labelKey: "dialogs.feedback.tabs.security" },
  ];

  let mode = $state<Mode>(untrack(() => initialSection) ?? "feedback");
  let tabDirection = $state(1);
  let contentEl = $state<HTMLDivElement | null>(null);
  let tabsEl = $state<HTMLDivElement | null>(null);
  let panelReady = $state(false);

  $effect(() => {
    panelReady = true;
  });

  $effect(() => {
    if (!feedbackOpen) return;
    const active = tabsEl?.querySelector<HTMLElement>(".feedback-tab.active");
    active?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  function selectMode(id: Mode) {
    if (id === mode) return;
    const from = tabs.findIndex((tab) => tab.id === mode);
    const to = tabs.findIndex((tab) => tab.id === id);
    tabDirection = to > from ? 1 : -1;
    mode = id;
    contentEl?.scrollTo({ top: 0 });
  }

  function swipe(
    node: Element,
    {
      direction,
      duration,
      easing,
    }: {
      direction: number;
      duration: number;
      easing: (value: number) => number;
    },
  ) {
    const width = node.getBoundingClientRect().width;

    return {
      duration,
      easing,
      css: (value: number) => {
        const offset = (1 - value) * direction * width;
        return `transform: translate3d(${offset}px, 0, 0); opacity: ${value};`;
      },
    };
  }

  let overall = $state(0);
  let performance = $state(0);
  let reliability = $state(0);
  let uiClarity = $state(0);

  const features = [
    {
      id: "edit",
      icon: "pencil",
      labelKey: "dialogs.feedback.features.edit",
      descKey: "dialogs.feedback.features.edit.desc",
    },
    {
      id: "markers",
      icon: "bookmark",
      labelKey: "dialogs.feedback.features.markers",
      descKey: "dialogs.feedback.features.markers.desc",
    },
    {
      id: "library",
      icon: "layout",
      labelKey: "dialogs.feedback.features.library",
      descKey: "dialogs.feedback.features.library.desc",
    },
    {
      id: "accessibility",
      icon: "settings",
      labelKey: "dialogs.feedback.features.accessibility",
      descKey: "dialogs.feedback.features.accessibility.desc",
    },
  ];

  const starLabels = [
    "dialogs.feedback.stars.poor",
    "dialogs.feedback.stars.fair",
    "dialogs.feedback.stars.good",
    "dialogs.feedback.stars.great",
    "dialogs.feedback.stars.excellent",
  ];

  const usefulnessKeys: Record<Usefulness, string> = {
    "not-used": "dialogs.feedback.features.notUsed",
    neutral: "dialogs.feedback.features.neutral",
    useful: "dialogs.feedback.features.useful",
  };

  const usefulnessTones: Record<Usefulness, string> = {
    "not-used": "red",
    neutral: "neutral",
    useful: "green",
  };

  const frequencyKeys: Record<Exclude<Frequency, "">, string> = {
    low: "dialogs.feedback.frequency.low",
    medium: "dialogs.feedback.frequency.medium",
    high: "dialogs.feedback.frequency.high",
  };

  const retentionKeys: Record<Exclude<Retention, "">, string> = {
    no: "dialogs.feedback.retention.no",
    maybe: "dialogs.feedback.retention.maybe",
    yes: "dialogs.feedback.retention.yes",
  };

  const severityKeys: Record<Exclude<Severity, "">, string> = {
    low: "dialogs.feedback.security.low",
    medium: "dialogs.feedback.security.medium",
    high: "dialogs.feedback.security.high",
    critical: "dialogs.feedback.security.critical",
  };

  let featureRatings = $state<Record<string, FeatureRating>>(
    Object.fromEntries(features.map((f) => [f.id, "" as FeatureRating])),
  );

  let painPoint = $state("");
  let improvement = $state("");
  let frequency = $state<Frequency>("");
  let retention = $state<Retention>("");

  let hoveredRow = $state("");
  let hoveredStar = $state(0);

  let sending = $state(false);

  let bugSummary = $state("");
  let bugWhat = $state("");
  let bugSteps = $state("");
  let bugExpected = $state("");
  let bugActual = $state("");

  let featureProblem = $state("");
  let featureSolution = $state("");
  let featureAlternatives = $state("");
  let featureContext = $state("");

  let securitySeverity = $state<Severity>("");
  let securityVersion = $state(`v${__APP_VERSION__}`);
  let securityDescription = $state("");
  let securitySteps = $state("");
  let securityImpact = $state("");
  let securityContact = $state("");

  const hasBugInput = $derived(
    bugSummary.trim() !== "" && bugWhat.trim() !== "" && bugSteps.trim() !== "",
  );
  const hasFeatureInput = $derived(
    featureProblem.trim() !== "" && featureSolution.trim() !== "",
  );
  const hasSecurityInput = $derived(
    securitySeverity !== "" && securityDescription.trim() !== "",
  );

  const hasInput = $derived(
    overall > 0 ||
      performance > 0 ||
      reliability > 0 ||
      uiClarity > 0 ||
      features.some((f) => featureRatings[f.id] !== "") ||
      painPoint.trim() !== "" ||
      improvement.trim() !== "" ||
      frequency !== "" ||
      retention !== "",
  );

  function setFeature(id: string, value: Usefulness) {
    featureRatings = { ...featureRatings, [id]: value };
  }

  function reset() {
    overall = 0;
    performance = 0;
    reliability = 0;
    uiClarity = 0;
    featureRatings = Object.fromEntries(
      features.map((f) => [f.id, "" as FeatureRating]),
    );
    painPoint = "";
    improvement = "";
    frequency = "";
    retention = "";
    hoveredRow = "";
    hoveredStar = 0;
  }

  function ratingLine(label: string, value: number): string {
    const score = value > 0 ? `${value}/5 · ${t(starLabels[value - 1])}` : "—";
    return `- **${label}:** ${score}`;
  }

  function buildFeedbackReport(): string {
    return [
      `### ${t("dialogs.feedback.experience.title")}`,
      "",
      ratingLine(t("dialogs.feedback.experience.performance"), performance),
      ratingLine(t("dialogs.feedback.experience.reliability"), reliability),
      ratingLine(t("dialogs.feedback.experience.uiClarity"), uiClarity),
      ratingLine(t("dialogs.feedback.experience.overall"), overall),
      "",
      `### ${t("dialogs.feedback.features.title")}`,
      "",
      ...features.map((f) => {
        const rating = featureRatings[f.id];
        return `- **${t(f.labelKey)}:** ${rating ? t(usefulnessKeys[rating]) : "—"}`;
      }),
      "",
      `### ${t("dialogs.feedback.pain.title")}`,
      "",
      painPoint.trim() || "—",
      "",
      `${t("dialogs.feedback.pain.frequency")}: ${frequency ? t(frequencyKeys[frequency]) : "—"}`,
      "",
      `### ${t("dialogs.feedback.future.title")}`,
      "",
      improvement.trim() || "—",
      "",
      `${t("dialogs.feedback.retention.label")} ${retention ? t(retentionKeys[retention]) : "—"}`,
      "",
      `— v${__APP_VERSION__} · ${locale.current}`,
    ].join("\n");
  }

  function feedbackPayload(): FeedbackPayload {
    return {
      schemaVersion: 1,
      appVersion: __APP_VERSION__,
      locale: locale.current,
      ratings: { performance, reliability, uiClarity, overall },
      features: { ...featureRatings },
      painPoint: painPoint.trim(),
      improvement: improvement.trim(),
      frequency,
      retention,
    };
  }

  function platformLabel(): string {
    if (typeof navigator === "undefined") return "—";
    const data = (
      navigator as Navigator & { userAgentData?: { platform?: string } }
    ).userAgentData;
    return data?.platform || navigator.platform || "—";
  }

  function diagnosticsLines(): string[] {
    return [
      `- **${t("dialogs.feedback.diagnostics.version")}:** v${__APP_VERSION__}`,
      `- **${t("dialogs.feedback.diagnostics.platform")}:** ${platformLabel()}`,
      `- **${t("dialogs.feedback.diagnostics.language")}:** ${locale.current}`,
    ];
  }

  function githubIssueUrl(title: string, body: string, label: string): string {
    return `${ISSUE_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}&labels=${encodeURIComponent(label)}`;
  }

  function buildBugUrl(): string {
    return githubIssueUrl(
      bugSummary.trim(),
      [
        `### ${t("dialogs.feedback.bug.what")}`,
        "",
        bugWhat.trim() || "—",
        "",
        `### ${t("dialogs.feedback.bug.steps")}`,
        "",
        bugSteps.trim() || "—",
        "",
        `### ${t("dialogs.feedback.bug.expected")}`,
        "",
        bugExpected.trim() || "—",
        "",
        `### ${t("dialogs.feedback.bug.actual")}`,
        "",
        bugActual.trim() || "—",
        "",
        `### ${t("dialogs.feedback.diagnostics.title")}`,
        "",
        ...diagnosticsLines(),
      ].join("\n"),
      "bug",
    );
  }

  function buildFeatureUrl(): string {
    const title = featureProblem.trim().replace(/\s+/g, " ").slice(0, 80);
    return githubIssueUrl(
      title,
      [
        `### ${t("dialogs.feedback.feature.problem")}`,
        "",
        featureProblem.trim() || "—",
        "",
        `### ${t("dialogs.feedback.feature.solution")}`,
        "",
        featureSolution.trim() || "—",
        "",
        `### ${t("dialogs.feedback.feature.alternatives")}`,
        "",
        featureAlternatives.trim() || "—",
        "",
        `### ${t("dialogs.feedback.feature.context")}`,
        "",
        featureContext.trim() || "—",
      ].join("\n"),
      "enhancement",
    );
  }

  function buildSecurityReport(): string {
    return [
      `### ${t("dialogs.feedback.security.severity")}`,
      securitySeverity ? t(severityKeys[securitySeverity]) : "—",
      "",
      `### ${t("dialogs.feedback.security.version")}`,
      securityVersion.trim() || "—",
      "",
      `### ${t("dialogs.feedback.security.description")}`,
      securityDescription.trim() || "—",
      "",
      `### ${t("dialogs.feedback.bug.steps")}`,
      securitySteps.trim() || "—",
      "",
      `### ${t("dialogs.feedback.security.impact")}`,
      securityImpact.trim() || "—",
      "",
      `### ${t("dialogs.feedback.security.contact")}`,
      securityContact.trim() || "—",
    ].join("\n");
  }

  function resetBug() {
    bugSummary = "";
    bugWhat = "";
    bugSteps = "";
    bugExpected = "";
    bugActual = "";
  }

  function resetFeature() {
    featureProblem = "";
    featureSolution = "";
    featureAlternatives = "";
    featureContext = "";
  }

  function resetSecurity() {
    securitySeverity = "";
    securityVersion = `v${__APP_VERSION__}`;
    securityDescription = "";
    securitySteps = "";
    securityImpact = "";
    securityContact = "";
  }

  async function submitFeedbackForm() {
    if (sending || !hasInput) return;
    sending = true;
    try {
      await submitFeedback(feedbackPayload());
      reset();
      closeFeedback();
    } catch (e) {
      if (e instanceof FeedbackNotConfiguredError) {
        try {
          await copyTextToClipboard(buildFeedbackReport());
          showToast({
            message: t("dialogs.feedback.toast.notConfigured"),
            color: "grey",
          });
        } catch (copyError) {
          showToast({
            message: t("dialogs.feedback.toast.sendFailed", {
              error: String(copyError),
            }),
            color: "red",
          });
        }
      } else {
        showToast({
          message: t("dialogs.feedback.toast.sendFailed", {
            error: String(e),
          }),
          color: "red",
        });
      }
    } finally {
      sending = false;
    }
  }

  async function openIssue(url: string, onOpened: () => void) {
    if (sending) return;
    sending = true;
    try {
      await openUrl(url);
      onOpened();
      closeFeedback();
    } catch (e) {
      showToast({
        message: t("dialogs.feedback.toast.openFailed", { error: String(e) }),
        color: "red",
      });
    } finally {
      sending = false;
    }
  }

  function submitBug() {
    if (!hasBugInput) return;
    void openIssue(buildBugUrl(), resetBug);
  }

  function submitFeature() {
    if (!hasFeatureInput) return;
    void openIssue(buildFeatureUrl(), resetFeature);
  }

  async function copySecurityReport() {
    if (!hasSecurityInput) return;
    try {
      await copyTextToClipboard(buildSecurityReport());
      showToast({
        message: t("dialogs.feedback.security.copied"),
        color: "grey",
      });
    } catch (e) {
      showToast({
        message: t("dialogs.feedback.toast.sendFailed", { error: String(e) }),
        color: "red",
      });
    }
  }

  async function submitSecurity() {
    if (sending || !hasSecurityInput) return;
    sending = true;
    try {
      await copyTextToClipboard(buildSecurityReport());
    } catch (e) {
      showToast({
        message: t("dialogs.feedback.toast.sendFailed", { error: String(e) }),
        color: "red",
      });
      sending = false;
      return;
    }
    try {
      await openUrl(SECURITY_URL);
      resetSecurity();
      closeFeedback();
    } catch (e) {
      showToast({
        message: t("dialogs.feedback.toast.openFailed", { error: String(e) }),
        color: "red",
      });
    } finally {
      sending = false;
    }
  }
</script>

{#snippet starPicker(
  id: string,
  labelKey: string,
  value: number,
  onSet: (n: number) => void,
)}
  {@const display = hoveredRow === id && hoveredStar > 0 ? hoveredStar : value}
  <div
    class="feedback-stars"
    role="group"
    aria-label={t(labelKey)}
    onmouseleave={() => (hoveredStar = 0)}
  >
    {#each [1, 2, 3, 4, 5] as n}
      <button
        class="feedback-star-btn"
        class:filled={n <= display}
        aria-pressed={value === n}
        aria-label={tp("dialogs.feedback.stars", n)}
        onclick={() => onSet(n)}
        onmouseenter={() => {
          hoveredRow = id;
          hoveredStar = n;
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill={n <= display ? "currentColor" : "none"}
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path
            d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"
          />
        </svg>
      </button>
    {/each}
    <span class="feedback-star-label">
      {display > 0
        ? t(starLabels[display - 1])
        : t("dialogs.feedback.experience.rate")}
    </span>
  </div>
{/snippet}

{#snippet bucketIcon(value: Usefulness)}
  {#if value === "useful"}
    <path
      d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z"
    />
  {:else if value === "not-used"}
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  {:else}
    <line x1="5" y1="12" x2="19" y2="12" />
  {/if}
{/snippet}

{#if feedbackOpen}
  <div
    class="delete-overlay"
    role="presentation"
    out:fade={{ duration: appearance.reducedMotion ? 0 : 140 }}
    onmousedown={(e) => {
      if (e.target === e.currentTarget) closeFeedback();
    }}
  >
    <div
      class="delete-dialog feedback-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-title"
      out:menuOut={{ y: 10, scale: 0.92, duration: 180 }}
    >
      <div class="settings-header-bar">
        <p class="delete-title" id="feedback-title">
          <svg
            class="header-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            ><path
              d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"
            /></svg
          >
          {t("dialogs.feedback.title")}
        </p>
        <p class="delete-subtitle">{t("dialogs.feedback.subtitle")}</p>
        <button
          class="dialog-close-x"
          onclick={closeFeedback}
          aria-label={t("dialogs.feedback.close")}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg
          >
        </button>
      </div>

      <div
        class="feedback-tabs"
        role="tablist"
        aria-label={t("dialogs.feedback.title")}
        bind:this={tabsEl}
      >
        {#each tabs as tab (tab.id)}
          <button
            class="feedback-tab"
            class:active={mode === tab.id}
            data-section={tab.id}
            role="tab"
            aria-selected={mode === tab.id}
            onclick={() => selectMode(tab.id)}
          >
            {t(tab.labelKey)}
          </button>
        {/each}
      </div>

      <div class="feedback-content" role="tabpanel" bind:this={contentEl}>
        <div class="feedback-panel-stage">
          {#key mode}
            <div
              class="feedback-panel"
              in:swipe={{
                direction: tabDirection,
                duration: panelReady && !appearance.reducedMotion ? 220 : 0,
                easing: cubicInOut,
              }}
              out:swipe={{
                direction: -tabDirection,
                duration: appearance.reducedMotion ? 0 : 220,
                easing: cubicInOut,
              }}
            >
              {#if mode === "feedback"}
                <p class="feedback-intro green">
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    ><circle cx="12" cy="12" r="10" /><line
                      x1="12"
                      y1="16"
                      x2="12"
                      y2="12"
                    /><line x1="12" y1="8" x2="12.01" y2="8" /></svg
                  >
                  {t("dialogs.feedback.intro.feedback")}
                </p>
                <div class="feedback-section">
                  <div class="feedback-section-header yellow">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      ><path
                        d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"
                      /></svg
                    >
                    {t("dialogs.feedback.experience.title")}
                  </div>
                  <div class="feedback-stars-row">
                    <span class="feedback-label">
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        ><polygon
                          points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"
                        /></svg
                      >
                      {t("dialogs.feedback.experience.performance")}
                    </span>
                    {@render starPicker(
                      "performance",
                      "dialogs.feedback.experience.performance",
                      performance,
                      (n) => (performance = n),
                    )}
                  </div>
                  <div class="feedback-stars-row">
                    <span class="feedback-label">
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        ><path
                          d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"
                        /><path d="M9 12l2 2 4-4" /></svg
                      >
                      {t("dialogs.feedback.experience.reliability")}
                    </span>
                    {@render starPicker(
                      "reliability",
                      "dialogs.feedback.experience.reliability",
                      reliability,
                      (n) => (reliability = n),
                    )}
                  </div>
                  <div class="feedback-stars-row">
                    <span class="feedback-label">
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        ><path
                          d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"
                        /><circle cx="12" cy="12" r="3" /></svg
                      >
                      {t("dialogs.feedback.experience.uiClarity")}
                    </span>
                    {@render starPicker(
                      "clarity",
                      "dialogs.feedback.experience.uiClarity",
                      uiClarity,
                      (n) => (uiClarity = n),
                    )}
                  </div>
                  <div class="feedback-stars-row">
                    <span class="feedback-label">
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        ><circle cx="12" cy="12" r="10" /><path
                          d="M8 14s1.5 2 4 2 4-2 4-2"
                        /><line x1="9" y1="9" x2="9.01" y2="9" /><line
                          x1="15"
                          y1="9"
                          x2="15.01"
                          y2="9"
                        /></svg
                      >
                      {t("dialogs.feedback.experience.overall")}
                    </span>
                    {@render starPicker(
                      "overall",
                      "dialogs.feedback.experience.overall",
                      overall,
                      (n) => (overall = n),
                    )}
                  </div>
                </div>

                <div class="feedback-section">
                  <div class="feedback-section-header blue">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      ><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline
                        points="2 17 12 22 22 17"
                      /><polyline points="2 12 12 17 22 12" /></svg
                    >
                    {t("dialogs.feedback.features.title")}
                  </div>
                  <div class="feedback-feature-legend" aria-hidden="true">
                    {#each Object.entries(usefulnessKeys) as [id, key] (id)}
                      <span
                        class="feedback-legend-item {usefulnessTones[
                          id as Usefulness
                        ]}"
                      >
                        <svg
                          width="9"
                          height="9"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2.5"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        >
                          {@render bucketIcon(id as Usefulness)}
                        </svg>
                        {t(key)}
                      </span>
                    {/each}
                  </div>
                  <div class="feedback-features">
                    {#each features as f (f.id)}
                      <div class="feedback-feature-row">
                        <span class="feedback-feature-text">
                          <span class="feedback-feature-name">
                            <SettingsGroupIcon name={f.icon} />
                            {t(f.labelKey)}
                          </span>
                          <span class="feedback-feature-desc"
                            >{t(f.descKey)}</span
                          >
                        </span>
                        <div
                          class="feedback-buckets"
                          role="group"
                          aria-label={t(f.labelKey)}
                        >
                          {#each Object.entries(usefulnessKeys) as [id, key] (id)}
                            <button
                              class="feedback-bucket {usefulnessTones[
                                id as Usefulness
                              ]}"
                              class:active={featureRatings[f.id] === id}
                              aria-pressed={featureRatings[f.id] === id}
                              aria-label={t(key)}
                              onclick={() => setFeature(f.id, id as Usefulness)}
                            >
                              <svg
                                width="11"
                                height="11"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2.2"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                              >
                                {@render bucketIcon(id as Usefulness)}
                              </svg>
                            </button>
                          {/each}
                        </div>
                      </div>
                    {/each}
                  </div>
                </div>

                <div class="feedback-section">
                  <div class="feedback-section-header red">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      ><circle cx="12" cy="12" r="10" /><line
                        x1="9"
                        y1="9"
                        x2="9.01"
                        y2="9"
                      /><line x1="15" y1="9" x2="15.01" y2="9" /><path
                        d="M9 15a3 3 0 0 1 6 0"
                      /></svg
                    >
                    {t("dialogs.feedback.pain.title")}
                  </div>
                  <div
                    class="feedback-field"
                    class:at-limit={painPoint.length >= MAX_CHARS}
                  >
                    <div class="feedback-field-header">
                      <label for="feedback-pain">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><path
                            d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
                          /><line x1="12" y1="9" x2="12" y2="13" /><line
                            x1="12"
                            y1="17"
                            x2="12.01"
                            y2="17"
                          /></svg
                        >
                        {t("dialogs.feedback.pain.mostLabel")}
                      </label>
                      <span class="feedback-field-status">
                        {#if painPoint.length >= MAX_CHARS}
                          <span class="feedback-limit-warning"
                            >{t("dialogs.feedback.limitReached")}</span
                          >
                        {:else}
                          <span class="feedback-char-count">
                            {painPoint.length} / {MAX_CHARS}
                          </span>
                        {/if}
                      </span>
                    </div>
                    <textarea
                      id="feedback-pain"
                      bind:value={painPoint}
                      placeholder={t("dialogs.feedback.pain.placeholder")}
                      rows="2"
                      maxlength={MAX_CHARS}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                    <div class="feedback-frequency">
                      <span class="feedback-frequency-label"
                        >{t("dialogs.feedback.pain.frequency")}</span
                      >
                      <div class="feedback-frequency-toggle">
                        <button
                          class="feedback-freq-btn green"
                          class:active={frequency === "low"}
                          aria-pressed={frequency === "low"}
                          onclick={() =>
                            (frequency = frequency === "low" ? "" : "low")}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            ><polyline points="6 9 12 15 18 9" /></svg
                          >
                          {t("dialogs.feedback.frequency.low")}
                        </button>
                        <button
                          class="feedback-freq-btn"
                          class:active={frequency === "medium"}
                          aria-pressed={frequency === "medium"}
                          onclick={() =>
                            (frequency =
                              frequency === "medium" ? "" : "medium")}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            ><line x1="5" y1="12" x2="19" y2="12" /></svg
                          >
                          {t("dialogs.feedback.frequency.medium")}
                        </button>
                        <button
                          class="feedback-freq-btn red"
                          class:active={frequency === "high"}
                          aria-pressed={frequency === "high"}
                          onclick={() =>
                            (frequency = frequency === "high" ? "" : "high")}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            ><polyline points="6 15 12 9 18 15" /></svg
                          >
                          {t("dialogs.feedback.frequency.high")}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="feedback-section">
                  <div class="feedback-section-header green">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      ><path
                        d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                      /></svg
                    >
                    {t("dialogs.feedback.future.title")}
                  </div>
                  <div
                    class="feedback-field"
                    class:at-limit={improvement.length >= MAX_CHARS}
                  >
                    <div class="feedback-field-header">
                      <label for="feedback-improve">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><polygon
                            points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"
                          /></svg
                        >
                        {t("dialogs.feedback.future.label")}
                      </label>
                      <span class="feedback-field-status">
                        {#if improvement.length >= MAX_CHARS}
                          <span class="feedback-limit-warning"
                            >{t("dialogs.feedback.limitReached")}</span
                          >
                        {:else}
                          <span class="feedback-char-count">
                            {improvement.length} / {MAX_CHARS}
                          </span>
                        {/if}
                      </span>
                    </div>
                    <textarea
                      id="feedback-improve"
                      bind:value={improvement}
                      placeholder={t("dialogs.feedback.future.placeholder")}
                      rows="2"
                      maxlength={MAX_CHARS}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-frequency">
                      <span class="feedback-frequency-label"
                        >{t("dialogs.feedback.retention.label")}</span
                      >
                      <div class="feedback-frequency-toggle">
                        <button
                          class="feedback-freq-btn red"
                          class:active={retention === "no"}
                          aria-pressed={retention === "no"}
                          onclick={() =>
                            (retention = retention === "no" ? "" : "no")}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            ><circle cx="12" cy="12" r="10" /><line
                              x1="9"
                              y1="9"
                              x2="9.01"
                              y2="9"
                            /><line x1="15" y1="9" x2="15.01" y2="9" /><path
                              d="M9 15a3 3 0 0 1 6 0"
                            /></svg
                          >
                          {t("dialogs.feedback.retention.no")}
                        </button>
                        <button
                          class="feedback-freq-btn"
                          class:active={retention === "maybe"}
                          aria-pressed={retention === "maybe"}
                          onclick={() =>
                            (retention = retention === "maybe" ? "" : "maybe")}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            ><circle cx="12" cy="12" r="10" /><line
                              x1="9"
                              y1="9"
                              x2="9.01"
                              y2="9"
                            /><line x1="15" y1="9" x2="15.01" y2="9" /><line
                              x1="9"
                              y1="15"
                              x2="15"
                              y2="15"
                            /></svg
                          >
                          {t("dialogs.feedback.retention.maybe")}
                        </button>
                        <button
                          class="feedback-freq-btn green"
                          class:active={retention === "yes"}
                          aria-pressed={retention === "yes"}
                          onclick={() =>
                            (retention = retention === "yes" ? "" : "yes")}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            ><circle cx="12" cy="12" r="10" /><line
                              x1="9"
                              y1="9"
                              x2="9.01"
                              y2="9"
                            /><line x1="15" y1="9" x2="15.01" y2="9" /><path
                              d="M8 14s1.5 2 4 2 4-2 4-2"
                            /></svg
                          >
                          {t("dialogs.feedback.retention.yes")}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              {:else if mode === "bug"}
                <p class="feedback-intro red">
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    ><circle cx="12" cy="12" r="10" /><line
                      x1="12"
                      y1="16"
                      x2="12"
                      y2="12"
                    /><line x1="12" y1="8" x2="12.01" y2="8" /></svg
                  >
                  {t("dialogs.feedback.intro.bug")}
                </p>
                <div class="feedback-section">
                  <div class="feedback-section-header red">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      ><path d="m8 2 1.88 1.88" /><path
                        d="M14.12 3.88 16 2"
                      /><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1" /><path
                        d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"
                      /><path d="M12 20v-9" /><path
                        d="M6.53 9C4.6 8.8 3 7.1 3 5"
                      /><path d="M6 13H2" /><path
                        d="M3 21c0-2.1 1.7-3.9 3.8-4"
                      /><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4" /><path
                        d="M22 13h-4"
                      /><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4" /></svg
                    >
                    {t("dialogs.feedback.tabs.bug")}
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="bug-summary"
                        >{t("dialogs.feedback.bug.summary")} *</label
                      >
                      <span class="feedback-char-count"
                        >{bugSummary.length} / {FIELD_MAX}</span
                      >
                    </div>
                    <input
                      id="bug-summary"
                      bind:value={bugSummary}
                      placeholder={t("dialogs.feedback.bug.summaryPlaceholder")}
                      maxlength={FIELD_MAX}
                    />
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="bug-what"
                        >{t("dialogs.feedback.bug.what")} *</label
                      >
                      <span class="feedback-char-count"
                        >{bugWhat.length} / {FIELD_MAX}</span
                      >
                    </div>
                    <textarea
                      id="bug-what"
                      bind:value={bugWhat}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="3"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="bug-steps"
                        >{t("dialogs.feedback.bug.steps")} *</label
                      >
                      <span class="feedback-char-count"
                        >{bugSteps.length} / {FIELD_MAX}</span
                      >
                    </div>
                    <textarea
                      id="bug-steps"
                      bind:value={bugSteps}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="3"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="bug-expected"
                        >{t("dialogs.feedback.bug.expected")}</label
                      >
                    </div>
                    <textarea
                      id="bug-expected"
                      bind:value={bugExpected}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="2"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="bug-actual"
                        >{t("dialogs.feedback.bug.actual")}</label
                      >
                    </div>
                    <textarea
                      id="bug-actual"
                      bind:value={bugActual}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="2"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                </div>
              {:else if mode === "feature"}
                <p class="feedback-intro yellow">
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    ><circle cx="12" cy="12" r="10" /><line
                      x1="12"
                      y1="16"
                      x2="12"
                      y2="12"
                    /><line x1="12" y1="8" x2="12.01" y2="8" /></svg
                  >
                  {t("dialogs.feedback.intro.feature")}
                </p>
                <div class="feedback-section">
                  <div class="feedback-section-header yellow">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      ><path
                        d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
                      /></svg
                    >
                    {t("dialogs.feedback.tabs.feature")}
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="feature-problem"
                        >{t("dialogs.feedback.feature.problem")} *</label
                      >
                      <span class="feedback-char-count"
                        >{featureProblem.length} / {FIELD_MAX}</span
                      >
                    </div>
                    <textarea
                      id="feature-problem"
                      bind:value={featureProblem}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="3"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="feature-solution"
                        >{t("dialogs.feedback.feature.solution")} *</label
                      >
                      <span class="feedback-char-count"
                        >{featureSolution.length} / {FIELD_MAX}</span
                      >
                    </div>
                    <textarea
                      id="feature-solution"
                      bind:value={featureSolution}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="3"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="feature-alternatives"
                        >{t("dialogs.feedback.feature.alternatives")}</label
                      >
                    </div>
                    <textarea
                      id="feature-alternatives"
                      bind:value={featureAlternatives}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="2"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="feature-context"
                        >{t("dialogs.feedback.feature.context")}</label
                      >
                    </div>
                    <textarea
                      id="feature-context"
                      bind:value={featureContext}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="2"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                </div>
              {:else}
                <p class="feedback-intro blue">
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    ><circle cx="12" cy="12" r="10" /><line
                      x1="12"
                      y1="16"
                      x2="12"
                      y2="12"
                    /><line x1="12" y1="8" x2="12.01" y2="8" /></svg
                  >
                  {t("dialogs.feedback.intro.security")}
                </p>
                <div class="feedback-section">
                  <div class="feedback-section-header blue">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      ><path
                        d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"
                      /></svg
                    >
                    {t("dialogs.feedback.tabs.security")}
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <span class="feedback-group-label"
                        >{t("dialogs.feedback.security.severity")} *</span
                      >
                    </div>
                    <div
                      class="feedback-frequency-toggle feedback-severity-toggle"
                      role="group"
                      aria-label={t("dialogs.feedback.security.severity")}
                    >
                      {#each Object.entries(severityKeys) as [id, key] (id)}
                        <button
                          class="feedback-freq-btn"
                          class:green={id === "low"}
                          class:red={id === "high" || id === "critical"}
                          class:active={securitySeverity === id}
                          aria-pressed={securitySeverity === id}
                          onclick={() =>
                            (securitySeverity =
                              securitySeverity === id ? "" : (id as Severity))}
                        >
                          {t(key)}
                        </button>
                      {/each}
                    </div>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="security-version"
                        >{t("dialogs.feedback.security.version")}</label
                      >
                    </div>
                    <input
                      id="security-version"
                      bind:value={securityVersion}
                      maxlength={120}
                    />
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="security-description"
                        >{t("dialogs.feedback.security.description")} *</label
                      >
                      <span class="feedback-char-count"
                        >{securityDescription.length} / {LONG_MAX}</span
                      >
                    </div>
                    <textarea
                      id="security-description"
                      bind:value={securityDescription}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="3"
                      maxlength={LONG_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="security-steps"
                        >{t("dialogs.feedback.bug.steps")}</label
                      >
                      <span class="feedback-char-count"
                        >{securitySteps.length} / {FIELD_MAX}</span
                      >
                    </div>
                    <textarea
                      id="security-steps"
                      bind:value={securitySteps}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="3"
                      maxlength={FIELD_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="security-impact"
                        >{t("dialogs.feedback.security.impact")}</label
                      >
                      <span class="feedback-char-count"
                        >{securityImpact.length} / {LONG_MAX}</span
                      >
                    </div>
                    <textarea
                      id="security-impact"
                      bind:value={securityImpact}
                      placeholder={t("dialogs.feedback.placeholder.details")}
                      rows="2"
                      maxlength={LONG_MAX}
                      onwheel={(e) => e.stopPropagation()}
                    ></textarea>
                  </div>
                  <div class="feedback-field">
                    <div class="feedback-field-header">
                      <label for="security-contact"
                        >{t("dialogs.feedback.security.contact")}</label
                      >
                    </div>
                    <input
                      id="security-contact"
                      bind:value={securityContact}
                      maxlength={200}
                    />
                  </div>
                </div>
              {/if}
            </div>
          {/key}
        </div>
      </div>

      <div class="delete-actions feedback-footer">
        {#if mode === "feedback"}
          <span class="feedback-privacy">
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              ><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path
                d="M7 11V7a5 5 0 0110 0v4"
              /></svg
            >
            {t("dialogs.feedback.privacy")}
          </span>
          <button
            class="settings-action-btn green feedback-send-btn"
            class:faded={!hasInput || sending}
            disabled={!hasInput || sending}
            onclick={submitFeedbackForm}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              ><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" /></svg
            >
            {t("dialogs.feedback.send")}
          </button>
        {:else if mode === "bug" || mode === "feature"}
          <span class="feedback-privacy">
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              ><path
                d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"
              /></svg
            >
            {mode === "bug"
              ? t("dialogs.feedback.bug.footer")
              : t("dialogs.feedback.githubNote")}
          </span>
          <button
            class="settings-action-btn feedback-send-btn"
            class:red={mode === "bug"}
            class:yellow={mode === "feature"}
            class:faded={sending ||
              (mode === "bug" ? !hasBugInput : !hasFeatureInput)}
            disabled={sending ||
              (mode === "bug" ? !hasBugInput : !hasFeatureInput)}
            onclick={mode === "bug" ? submitBug : submitFeature}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              ><path
                d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"
              /></svg
            >
            {t("dialogs.feedback.openIssue")}
          </button>
        {:else}
          <span class="feedback-privacy">
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              ><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg
            >
            {t("dialogs.feedback.security.footer")}
          </span>
          <div class="feedback-footer-actions">
            <button
              class="settings-action-btn feedback-copy-btn"
              class:faded={!hasSecurityInput}
              disabled={!hasSecurityInput}
              onclick={copySecurityReport}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                ><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path
                  d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"
                /></svg
              >
              {t("dialogs.feedback.security.copy")}
            </button>
            <button
              class="settings-action-btn blue feedback-send-btn"
              class:faded={!hasSecurityInput || sending}
              disabled={!hasSecurityInput || sending}
              onclick={submitSecurity}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                ><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg
              >
              {t("dialogs.feedback.security.open")}
            </button>
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}
