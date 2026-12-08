<script lang="ts">
  let { app, size = 16 }: { app: string; size?: number } = $props();
</script>

{#snippet slash()}
  <line x1="4" y1="20" x2="20" y2="4" />
{/snippet}

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  {#if app === "vlc"}
    <path d="M9 3h6l-1 4h-4z" />
    <path d="M8 7h8l-1 4h-6z" />
    <path d="M7 11h10l-2 10H9z" />
  {:else if app === "mpv"}
    <circle cx="12" cy="12" r="9" />
    <polygon points="10 8 16 12 10 16" fill="currentColor" stroke="none" />
  {:else if app === "mpchc"}
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <polygon points="10 9 15 12 10 15" fill="currentColor" stroke="none" />
  {:else if app === "photos"}
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="8" cy="9" r="1.5" />
    <path d="M21 15l-5-5L5 20" />
  {:else if app === "irfanview"}
    <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" />
    <circle cx="12" cy="12" r="2.5" />
  {:else if app === "imageglass"}
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="M21 15l-5-5L5 21" />
    <line x1="16" y1="3" x2="16" y2="21" />
  {:else if app === "photoshop"}
    <path d="M14 4l6 6-9 9H5v-6z" />
    <path d="M12 6l6 6" />
  {:else if app === "gimp"}
    <path d="M15 3l6 6-9 9-3-3z" />
    <path d="M7 15l-2 6 6-2" />
  {:else if app === "paint"}
    <path
      d="M12 3a9 9 0 100 18h1a2 2 0 002-2v-1a2 2 0 012-2h2a4 4 0 004-4 9 9 0 00-11-9z"
    />
    <circle cx="7.5" cy="10" r="1" />
    <circle cx="12" cy="7.5" r="1" />
    <circle cx="16.5" cy="10" r="1" />
  {:else if app === "davinci"}
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="2" />
    <circle cx="12" cy="6" r="1.5" />
    <circle cx="12" cy="18" r="1.5" />
    <circle cx="6" cy="12" r="1.5" />
    <circle cx="18" cy="12" r="1.5" />
  {:else if app === "capcut"}
    <circle cx="6" cy="6" r="2" />
    <circle cx="6" cy="18" r="2" />
    <line x1="8" y1="8" x2="20" y2="20" />
    <line x1="8" y1="16" x2="20" y2="4" />
  {:else if app === "shotcut"}
    <rect x="3" y="6" width="18" height="14" rx="2" />
    <path d="M3 10h18M7 6l2-3M12 6l2-3M17 6l2-3" />
  {:else if app === "spotify"}
    <circle cx="12" cy="12" r="9" />
    <path
      d="M8 14c2.5-1.5 5.5-1.5 8 0M7 11c3-2 7-2 10 0M6 8c4-2.5 8-2.5 12 0"
    />
  {:else if app === "foobar2000"}
    <path d="M9 18V5l10-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="16" cy="16" r="3" />
  {:else if app === "audacity"}
    <line x1="4" y1="9" x2="4" y2="15" />
    <line x1="8" y1="5" x2="8" y2="19" />
    <line x1="12" y1="8" x2="12" y2="16" />
    <line x1="16" y1="4" x2="16" y2="20" />
    <line x1="20" y1="9" x2="20" y2="15" />
  {:else if app === "audition"}
    <circle cx="12" cy="12" r="9" />
    <path d="M7 12h1l1-3 2 6 2-8 2 6 1-1h1" />
  {:else if app === "ocenaudio"}
    <circle cx="12" cy="12" r="9" />
    <path d="M8 14v-4M12 16V8M16 14v-4" />
  {:else if app === "acrobat"}
    <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <path d="M8 17l2.2-5 2.2 5M8.8 15.2h2.8" />
  {:else if app === "sumatrapdf"}
    <path d="M6 3h9l3 3v15H6z" />
    <path d="M4 7v14h11" />
    <path d="M10 11h4M10 15h4" />
  {:else if app === "foxit"}
    <path d="M6 3h9l3 3v15H6z" />
    <circle cx="14" cy="14" r="3" />
    <line x1="16.5" y1="16.5" x2="19" y2="19" />
  {:else if app === "word"}
    <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <path d="M7.5 12l1.5 5 3-4 3 4 1.5-5" />
  {:else if app === "libreoffice"}
    <path d="M6 3h9l3 3v15H6z" />
    <path d="M9 8v9h6" />
  {:else if app === "onlyoffice"}
    <path d="M6 3h9l3 3v15H6z" />
    <circle cx="12" cy="14" r="3" />
  {:else if app === "yacreader"}
    <path d="M2 4h6a4 4 0 014 4v12a3 3 0 00-3-3H2z" />
    <path d="M22 4h-6a4 4 0 00-4 4v12a3 3 0 013-3h7z" />
  {:else if app === "cdisplayex"}
    <path d="M3 5h7a3 3 0 013 3v11a2 2 0 00-2-2H3z" />
    <path d="M21 5h-7a3 3 0 00-3 3v11a2 2 0 012-2h8z" />
    <path d="M6 9h3M15 9h3" />
  {:else if app === "7zip"}
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M10 4v16" />
    <path d="M13 7h2M13 10h2M13 13h2M13 16h2" />
  {:else if app === "winrar"}
    <path d="M4 8l8-4 8 4v10l-8 4-8-4z" />
    <path d="M4 8l8 4 8-4M12 12v9" />
  {:else if app === "nanazip"}
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M8 4l4 8-4 8M12 4l4 8-4 8" />
  {:else if app === "xnviewmp"}
    <rect x="3" y="3" width="8" height="8" rx="1" />
    <rect x="13" y="3" width="8" height="8" rx="1" />
    <rect x="3" y="13" width="8" height="8" rx="1" />
    <rect x="13" y="13" width="8" height="8" rx="1" />
  {:else if app === "krita"}
    <path d="M14 4l6 6-8 8-4-4z" />
    <path d="M8 14l-1 7 7-1" />
  {:else if app === "openshot"}
    <rect x="3" y="6" width="18" height="14" rx="2" />
    <path d="M3 10h18" />
    <polygon points="11 12 15 15 11 18" fill="currentColor" stroke="none" />
  {:else if app === "wavepad"}
    <line x1="4" y1="10" x2="4" y2="14" />
    <line x1="8" y1="6" x2="8" y2="18" />
    <line x1="12" y1="9" x2="12" y2="15" />
    <line x1="16" y1="5" x2="16" y2="14" />
    <path d="M17 15l4 4" />
  {:else if app === "pdfxchange"}
    <path d="M6 3h9l3 3v15H6z" />
    <circle cx="15" cy="15" r="3" />
    <path d="M15 11v1M15 18v1M11 15h1M18 15h1" />
  {:else if app === "peazip"}
    <path d="M4 8l8-4 8 4v10l-8 4-8-4z" />
    <circle cx="12" cy="12" r="2.5" />
  {:else if app === "wps"}
    <path d="M6 3h9l3 3v15H6z" />
    <path d="M8 8l1.5 8 2.5-5 2.5 5L16 8" />
  {:else if app === "comicrack"}
    <rect x="5" y="3" width="10" height="14" rx="1" />
    <path d="M8 6h4M8 9h4M8 12h3" />
    <path d="M18 7v14H8" />
  {:else if app === "vyu"}
    <path d="M12 2L22 12L12 22L2 12Z" />
    <path d="M7 8l5 8 5-8" />
  {:else if app === "custom-app"}
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 8h18" />
    <path d="M8 14h8M8 17h5" />
  {:else if app === "choose-app"}
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M12 9v6M9 12h6" />
  {:else if app === "no-viewer"}
    <path
      d="M2 12s3.5-6 10-6c2.3 0 4.3.7 6 1.7M22 12s-3.5 6-10 6c-2.3 0-4.3-.7-6-1.7"
    />
    <circle cx="12" cy="12" r="2.5" />
    {@render slash()}
  {:else if app === "no-editor"}
    <path d="M15 3l6 6-9 9-3-3z" />
    <path d="M7 15l-2 6 6-2" />
    {@render slash()}
  {:else if app === "no-player"}
    <circle cx="12" cy="12" r="9" />
    <polygon points="10 8 16 12 10 16" fill="currentColor" stroke="none" />
    {@render slash()}
  {:else if app === "no-reader"}
    <path d="M2 4h6a4 4 0 014 4v12a3 3 0 00-3-3H2z" />
    <path d="M22 4h-6a4 4 0 00-4 4v12a3 3 0 013-3h7z" />
    {@render slash()}
  {:else if app === "no-archiver"}
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M10 4v16" />
    {@render slash()}
  {:else}
    <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <path d="M8 13h8M8 17h5" />
  {/if}
</svg>
