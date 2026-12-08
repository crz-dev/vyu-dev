const BULLETS = "••••••";

function splitPath(filePath: string): { sep: string; parts: string[] } {
  const sep = filePath.includes("\\") ? "\\" : "/";
  return { sep, parts: filePath.split(sep) };
}

export function maskLabel(value: string): string {
  return value ? BULLETS : value;
}

export function redactPath(filePath: string, redactLeaf: boolean): string {
  if (!filePath) return filePath;
  const { sep, parts } = splitPath(filePath);
  if (parts.length <= 1) return redactLeaf ? maskLabel(filePath) : filePath;
  const leaf = redactLeaf
    ? maskLabel(parts[parts.length - 1])
    : parts[parts.length - 1];
  return `${BULLETS}${sep}${leaf}`;
}

export function obscurePath(filePath: string): string {
  return redactPath(filePath, false);
}

export function maskPath(filePath: string): string {
  return redactPath(filePath, true);
}

export function maskPathLeaf(filePath: string): string {
  if (!filePath) return filePath;
  const { sep, parts } = splitPath(filePath);
  if (parts.length <= 1) return maskFileName(filePath);
  const leaf = maskFileName(parts[parts.length - 1]);
  return `${parts.slice(0, -1).join(sep)}${sep}${leaf}`;
}

export function maskFileName(filePath: string): string {
  if (!filePath) return filePath;
  const name = filePath.split(/[/\\]/).pop() ?? filePath;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot) : "";
  return `${BULLETS}${ext}`;
}
