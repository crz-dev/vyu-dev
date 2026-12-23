# Builds the release installers without absolute local paths in the binaries.
# Extra arguments go to `tauri build`, for example: --bundles nsis
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE ".cargo" }
$previousFlags = $env:CARGO_ENCODED_RUSTFLAGS

# This variable replaces the flags in src-tauri/.cargo/config.toml, so /PDBALTPATH is repeated.
# rustc applies the last matching prefix, so the most specific ones come last.
$flags = @(
  "-C", "link-arg=/PDBALTPATH:%_PDB%",
  "--remap-path-prefix", "$($env:USERPROFILE)=home",
  "--remap-path-prefix", "$cargoHome=cargo",
  "--remap-path-prefix", "$repoRoot=vyu"
)

Push-Location $repoRoot
try {
  $env:CARGO_ENCODED_RUSTFLAGS = $flags -join [char]0x1f
  pnpm tauri build @args
  if ($LASTEXITCODE -ne 0) { throw "Release build failed." }
}
finally {
  $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags
  Pop-Location
}
