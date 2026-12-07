// Single byte formatter for labels and diagnostics. Values under 1 KB stay in
// bytes; larger values use one decimal so a non-zero size never reads as 0.0.
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;

  const units = ["KB", "MB", "GB", "TB", "PB"];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)) - 1,
  );
  const value = bytes / 1024 ** (index + 1);
  const text = value.toFixed(1);
  return `${text === "0.0" ? "<0.1" : text} ${units[index]}`;
}
