<script lang="ts">
  import { locale } from "$lib/features/i18n/locale.svelte";

  let { time }: { time: string } = $props();

  const t = locale.t;

  const quarter = $derived(
    `Q${Math.floor(new Date().getMonth() / 3) + 1} · ${new Date().getFullYear()}`,
  );
  const today = $derived(
    locale.formatDate(new Date(), {
      weekday: "long",
      month: "long",
      day: "numeric",
    }),
  );
  const months = $derived(
    Array.from({ length: 6 }, (_, index) => {
      const date = new Date();
      date.setDate(1);
      date.setMonth(date.getMonth() - (5 - index));
      return locale.formatDate(date, { month: "short" });
    }),
  );

  const navItems = $derived([
    {
      label: t("shell.workspace.nav.overview"),
      path: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
    },
    {
      label: t("shell.workspace.nav.analytics"),
      path: "M4 19V9M10 19V5M16 19v-7M22 19H2",
    },
    {
      label: t("shell.workspace.nav.projects"),
      path: "M3 7h7l2 2h9v10H3z",
    },
    {
      label: t("shell.workspace.nav.team"),
      path: "M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM21 20v-1a4 4 0 0 0-3-3.87M16 5.13a3 3 0 0 1 0 5.74",
    },
    {
      label: t("shell.workspace.nav.reports"),
      path: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h6",
    },
  ]);

  const metrics = $derived([
    {
      label: t("shell.workspace.metrics.revenue"),
      value: locale.formatNumber(128400, {
        style: "currency",
        currency: "USD",
        notation: "compact",
        maximumFractionDigits: 1,
      }),
      delta: "+12.6%",
      trend: "up",
      path: "M12 2v20M17 7.5c0-1.9-2.2-3-5-3s-5 1-5 3 2.2 3 5 3 5 1 5 3-2.2 3-5 3-5-1-5-3",
      spark: "M0 18 L8 15 L16 16 L24 11 L32 13 L40 7 L48 9 L56 3",
    },
    {
      label: t("shell.workspace.metrics.projects"),
      value: locale.formatNumber(24),
      delta: "+3",
      trend: "up",
      path: "M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
      spark: "M0 16 L8 14 L16 15 L24 10 L32 12 L40 8 L48 9 L56 4",
    },
    {
      label: t("shell.workspace.metrics.utilization"),
      value: locale.formatNumber(0.87, { style: "percent" }),
      delta: "+4.2%",
      trend: "up",
      path: "M12 2a10 10 0 1 0 10 10M12 2v10h10",
      spark: "M0 17 L8 16 L16 12 L24 14 L32 9 L40 10 L48 6 L56 5",
    },
    {
      label: t("shell.workspace.metrics.tickets"),
      value: locale.formatNumber(1284),
      delta: "+18%",
      trend: "up",
      path: "M22 11.08V12a10 10 0 1 1-5.93-9.14M22 4 12 14.01l-3-3",
      spark: "M0 15 L8 12 L16 14 L24 8 L32 10 L40 6 L48 7 L56 2",
    },
  ]);

  const team = $derived([
    {
      name: "Maya Chen",
      role: t("shell.workspace.team.design"),
      initials: "MC",
      value: 82,
    },
    {
      name: "Noah Patel",
      role: t("shell.workspace.team.engineering"),
      initials: "NP",
      value: 91,
    },
    {
      name: "Lena Ortiz",
      role: t("shell.workspace.team.product"),
      initials: "LO",
      value: 74,
    },
    {
      name: "Sam Rivera",
      role: t("shell.workspace.team.operations"),
      initials: "SR",
      value: 68,
    },
  ]);

  const projects = $derived([
    {
      name: "Atlas",
      owner: "Maya Chen",
      initials: "MC",
      progress: 76,
      status: t("shell.workspace.status.onTrack"),
      tone: "track",
    },
    {
      name: "Nimbus",
      owner: "Noah Patel",
      initials: "NP",
      progress: 54,
      status: t("shell.workspace.status.onTrack"),
      tone: "track",
    },
    {
      name: "Orion",
      owner: "Lena Ortiz",
      initials: "LO",
      progress: 38,
      status: t("shell.workspace.status.atRisk"),
      tone: "risk",
    },
    {
      name: "Beacon",
      owner: "Sam Rivera",
      initials: "SR",
      progress: 21,
      status: t("shell.workspace.status.planning"),
      tone: "planning",
    },
  ]);

  const budget = $derived.by(() => {
    let offset = 0;
    return [
      { label: t("shell.workspace.team.product"), value: 46, color: "#4ade80" },
      {
        label: t("shell.workspace.team.operations"),
        value: 32,
        color: "#60a5fa",
      },
      {
        label: t("shell.workspace.budget.marketing"),
        value: 22,
        color: "#fbbf24",
      },
    ].map((segment) => {
      const result = { ...segment, offset };
      offset += segment.value;
      return result;
    });
  });
  const budgetCircumference = 2 * Math.PI * 42;
  const budgetTotal = $derived(
    locale.formatNumber(48200, {
      style: "currency",
      currency: "USD",
      notation: "compact",
      maximumFractionDigits: 1,
    }),
  );

  const chartPoints = [
    [0, 168],
    [48, 154],
    [96, 158],
    [144, 132],
    [192, 139],
    [240, 112],
    [288, 119],
    [336, 92],
    [384, 102],
    [432, 73],
    [480, 84],
    [528, 58],
    [576, 65],
    [640, 38],
  ];

  const chartLine = chartPoints
    .map(([x, y], index) => `${index === 0 ? "M" : "L"} ${x} ${y}`)
    .join(" ");
  const chartArea = `${chartLine} L 640 200 L 0 200 Z`;
</script>

<div class="quick-hide-workspace" aria-hidden="true">
  <aside class="workspace-sidebar">
    <div class="workspace-brand">
      <span class="workspace-brand-mark">
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M4 20V6l8 8 8-8v14" />
        </svg>
      </span>
      <span class="workspace-brand-name">{t("shell.workspace.brand")}</span>
    </div>

    <nav class="workspace-nav">
      {#each navItems as item, index (item.label)}
        <div class="workspace-nav-item" class:active={index === 0}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d={item.path} />
          </svg>
          <span>{item.label}</span>
        </div>
      {/each}
    </nav>

    <div class="workspace-sidebar-footer">
      <span class="workspace-avatar">MC</span>
      <span class="workspace-sidebar-copy">
        <span class="workspace-sidebar-name">Maya Chen</span>
        <span class="workspace-sidebar-status"
          ><i></i>{t("shell.workspace.nav.team")}</span
        >
      </span>
    </div>
  </aside>

  <main class="workspace-main">
    <header class="workspace-header">
      <div class="workspace-heading">
        <p class="workspace-eyebrow">{today}</p>
        <h2>{t("shell.workspace.title")}</h2>
        <p class="workspace-subtitle">{t("shell.workspace.subtitle")}</p>
      </div>
      <div class="workspace-header-actions">
        <div class="workspace-search">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.2-3.2" />
          </svg>
          <span>{t("shell.workspace.search")}</span>
          <kbd>Ctrl K</kbd>
        </div>
        <span class="workspace-live"><i></i>{time}</span>
        <span class="workspace-icon-btn">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
            <path d="M13.7 21a2 2 0 0 1-3.4 0" />
          </svg>
          <i></i>
        </span>
        <span class="workspace-icon-btn">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
          </svg>
        </span>
        <span class="workspace-avatar workspace-avatar-lg">MC</span>
      </div>
    </header>

    <div class="workspace-metrics">
      {#each metrics as metric (metric.label)}
        <article class="workspace-card workspace-metric">
          <div class="workspace-metric-head">
            <span>{metric.label}</span>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d={metric.path} />
            </svg>
          </div>
          <div class="workspace-metric-value">{metric.value}</div>
          <div class="workspace-metric-foot">
            <div
              class="workspace-metric-delta"
              class:down={metric.trend === "down"}
            >
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 19V5M6 11l6-6 6 6"
                  stroke="currentColor"
                  stroke-width="2.4"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              {metric.delta}
            </div>
            <svg
              class="workspace-spark"
              viewBox="0 0 56 20"
              preserveAspectRatio="none"
            >
              <path
                d={metric.spark}
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </div>
        </article>
      {/each}
    </div>

    <div class="workspace-grid">
      <section class="workspace-card workspace-chart-card">
        <header class="workspace-card-head">
          <div>
            <h3>{t("shell.workspace.chart.title")}</h3>
            <p class="workspace-card-sub">{quarter}</p>
          </div>
          <div class="workspace-period">
            <span>7D</span>
            <span class="active">30D</span>
            <span>90D</span>
          </div>
        </header>

        <div class="workspace-chart-wrap">
          <div class="workspace-chart-yaxis">
            <span>$120K</span>
            <span>$80K</span>
            <span>$40K</span>
            <span>$0</span>
          </div>
          <div class="workspace-chart">
            <svg viewBox="0 0 640 200" preserveAspectRatio="none">
              <defs>
                <linearGradient id="workspaceArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stop-color="#4ade80" stop-opacity="0.26" />
                  <stop offset="1" stop-color="#4ade80" stop-opacity="0" />
                </linearGradient>
              </defs>
              {#each [40, 80, 120, 160] as y}
                <line
                  x1="0"
                  y1={y}
                  x2="640"
                  y2={y}
                  stroke="rgba(255,255,255,0.055)"
                  stroke-width="1"
                />
              {/each}
              <path d={chartArea} fill="url(#workspaceArea)" />
              <path
                d={chartLine}
                fill="none"
                stroke="#4ade80"
                stroke-width="2.3"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <path
                d="M 0 150 C 90 142, 150 132, 220 126 S 340 104, 420 96 S 540 74, 640 62"
                fill="none"
                stroke="rgba(255,255,255,0.32)"
                stroke-width="1.5"
                stroke-dasharray="5 5"
                stroke-linecap="round"
              />
              <line
                x1="640"
                y1="38"
                x2="640"
                y2="200"
                stroke="rgba(74,222,128,0.18)"
                stroke-width="1"
                stroke-dasharray="3 4"
              />
              <circle cx="640" cy="38" r="4" fill="#4ade80" />
              <circle cx="640" cy="38" r="8" fill="#4ade80" opacity="0.14" />
            </svg>
          </div>
        </div>
        <div class="workspace-chart-axis">
          {#each months as month (month)}
            <span>{month}</span>
          {/each}
        </div>

        <div class="workspace-chart-footer">
          <div class="workspace-legend">
            <span
              ><i class="actual"></i>{t("shell.workspace.chart.actual")}</span
            >
            <span
              ><i class="target"></i>{t("shell.workspace.chart.target")}</span
            >
          </div>
          <span class="workspace-chart-note">+$24.8K</span>
        </div>
      </section>

      <section class="workspace-card workspace-team-card">
        <header class="workspace-card-head">
          <div>
            <h3>{t("shell.workspace.team.title")}</h3>
            <p class="workspace-card-sub">{quarter}</p>
          </div>
          <span class="workspace-chip">87%</span>
        </header>
        <div class="workspace-team-list">
          {#each team as member (member.name)}
            <div class="workspace-team-row">
              <span class="workspace-avatar">{member.initials}</span>
              <div class="workspace-team-info">
                <div class="workspace-team-meta">
                  <span class="workspace-team-name">{member.name}</span>
                  <span>{member.value}%</span>
                </div>
                <div class="workspace-team-role">{member.role}</div>
                <div class="workspace-progress">
                  <span style={`width: ${member.value}%`}></span>
                </div>
              </div>
            </div>
          {/each}
        </div>
      </section>
    </div>

    <div class="workspace-lower-grid">
      <section class="workspace-card workspace-projects-card">
        <header class="workspace-card-head">
          <h3>{t("shell.workspace.nav.projects")}</h3>
          <span class="workspace-live workspace-live-muted"
            ><i></i>{t("shell.workspace.live")}</span
          >
        </header>
        <div class="workspace-table">
          <div class="workspace-table-head">
            <span>{t("shell.workspace.table.project")}</span>
            <span>{t("shell.workspace.table.owner")}</span>
            <span>{t("shell.workspace.table.progress")}</span>
            <span>{t("shell.workspace.table.status")}</span>
          </div>
          {#each projects as project (project.name)}
            <div class="workspace-table-row">
              <div class="workspace-project-name">
                <span
                  class="workspace-project-dot"
                  class:risk={project.tone === "risk"}
                  >{project.name.slice(0, 1)}</span
                >
                <span>{project.name}</span>
              </div>
              <div class="workspace-owner">
                <span class="workspace-avatar">{project.initials}</span>
                <span>{project.owner}</span>
              </div>
              <div class="workspace-project-progress">
                <div class="workspace-progress">
                  <span style={`width: ${project.progress}%`}></span>
                </div>
                <span>{project.progress}%</span>
              </div>
              <span
                class="workspace-status"
                class:track={project.tone === "track"}
                class:risk={project.tone === "risk"}
                ><i></i>{project.status}</span
              >
            </div>
          {/each}
        </div>
      </section>

      <section class="workspace-card workspace-budget-card">
        <header class="workspace-card-head">
          <div>
            <h3>{t("shell.workspace.budget.title")}</h3>
            <p class="workspace-card-sub">{budgetTotal}</p>
          </div>
          <span class="workspace-chip">{budgetTotal}</span>
        </header>
        <div class="workspace-budget-body">
          <svg class="workspace-donut" viewBox="0 0 112 112">
            <circle
              cx="56"
              cy="56"
              r="42"
              fill="none"
              stroke="rgba(255,255,255,0.06)"
              stroke-width="12"
            />
            {#each budget as segment (segment.label)}
              <circle
                cx="56"
                cy="56"
                r="42"
                fill="none"
                stroke={segment.color}
                stroke-width="12"
                stroke-linecap="round"
                stroke-dasharray={`${(segment.value / 100) * budgetCircumference} ${budgetCircumference}`}
                stroke-dashoffset={-(segment.offset / 100) *
                  budgetCircumference}
                transform="rotate(-90 56 56)"
              />
            {/each}
            <text
              x="56"
              y="60"
              text-anchor="middle"
              class="workspace-donut-value"
            >
              100%
            </text>
          </svg>
          <div class="workspace-budget-legend">
            {#each budget as segment (segment.label)}
              <div class="workspace-budget-row">
                <span
                  class="workspace-budget-dot"
                  style={`background: ${segment.color}`}
                ></span>
                <span class="workspace-budget-name">{segment.label}</span>
                <span class="workspace-budget-pct">{segment.value}%</span>
              </div>
            {/each}
          </div>
        </div>
      </section>
    </div>
  </main>
</div>
