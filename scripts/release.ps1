# Publishes a Vyu release: pnpm release <version> [-DryRun]
# Checks, builds, pushes this repository, syncs release/ to the public repository,
# and publishes the installer there. -DryRun stops before anything is pushed.
param(
  [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
  [switch]$DryRun
)
$ErrorActionPreference = "Stop"

$publicRepo = "vyumedia/vyu"
$tag = "v$Version"
# GPL source for the FFmpeg build pinned in dl-ffmpeg.ps1. Update both together.
$ffmpegSource = "ffmpeg-9.1.tar.xz"
$ffmpegSourceSha256 = "1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433"
$versionFiles = "package.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"

$repoRoot = Split-Path -Parent $PSScriptRoot
$out = Join-Path $repoRoot "src-tauri/target/publish"
$publicCopy = Join-Path ([IO.Path]::GetTempPath()) "vyu-public-$([Guid]::NewGuid().ToString('N'))"

function Invoke-Step([string]$name, [scriptblock]$command) {
  Write-Host "`n== $name" -ForegroundColor Cyan
  & $command
  if ($LASTEXITCODE -ne 0) { throw "$name failed." }
}

# Changes only the first match, which is Vyu's own version in every file.
function Set-FileVersion([string]$file, [string]$pattern) {
  $path = Join-Path $repoRoot $file
  $text = [IO.File]::ReadAllText($path)
  $regex = [regex]::new($pattern)
  if (-not $regex.IsMatch($text)) { throw "No version found in $file." }
  [IO.File]::WriteAllText($path, $regex.Replace($text, "`${1}$Version`${2}", 1))
}

function Test-ContainsText([byte[]]$bytes, [string]$text) {
  $latin1 = [Text.Encoding]::Latin1
  $haystack = $latin1.GetString($bytes)
  foreach ($encoding in [Text.Encoding]::UTF8, [Text.Encoding]::Unicode) {
    $needle = $latin1.GetString($encoding.GetBytes($text))
    if ($haystack.Contains($needle, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

Push-Location $repoRoot
try {
  # Everything that could stop the release is checked before the slow steps.
  if (git status --porcelain) { throw "Commit or stash your changes first." }
  if ((git branch --show-current) -ne "main") { throw "Releases are made from main." }
  Invoke-Step "Fetch" { git fetch origin main --tags --quiet }
  if ([int](git rev-list --count HEAD..origin/main) -gt 0) { throw "main is behind origin. Pull first." }

  $changelog = [IO.File]::ReadAllText((Join-Path $repoRoot "release/CHANGELOG.md")) -replace "`r", ""
  $section = [regex]::Match($changelog, "(?ms)^## $([regex]::Escape($Version))\s*\n(.+?)(?=^## |\z)")
  if (-not $section.Success) { throw "Add a '## $Version' section to release/CHANGELOG.md first." }

  $releases = gh release list --repo $publicRepo --limit 100 --json tagName,isDraft | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0) { throw "Could not read the releases of $publicRepo. Run 'gh auth login'." }
  $existing = $releases | Where-Object tagName -eq $tag
  if ($existing -and -not $existing.isDraft) { throw "$tag is already published." }
  foreach ($release in $releases | Where-Object { -not $_.isDraft }) {
    if ([version]$release.tagName.TrimStart("v") -gt [version]$Version) {
      throw "$($release.tagName) is newer than $tag."
    }
  }

  Set-FileVersion "package.json" '("version": ")[^"]+(")'
  Set-FileVersion "src-tauri/tauri.conf.json" '("version": ")[^"]+(")'
  Set-FileVersion "src-tauri/Cargo.toml" '(?m)(^version = ")[^"]+(")'
  Set-FileVersion "src-tauri/Cargo.lock" '(name = "vyu"\r?\nversion = ")[^"]+(")'

  Invoke-Step "Install packages" { pnpm install --frozen-lockfile }
  Invoke-Step "Svelte and TypeScript" { pnpm check }
  Invoke-Step "Translations" { pnpm check:i18n }
  Invoke-Step "Formatting" { pnpm exec prettier --check . }
  Invoke-Step "FFmpeg" { pnpm ffmpeg:ensure }
  Invoke-Step "Rust tests" { cargo test --manifest-path src-tauri/Cargo.toml --locked }

  $bundle = "src-tauri/target/release/bundle/nsis/Vyu_${Version}_x64-setup.exe"
  if (Test-Path $bundle) { Remove-Item $bundle }
  Invoke-Step "Build the installer" { & "$PSScriptRoot/build-release.ps1" --bundles nsis }

  Write-Host "`n== Look for local paths" -ForegroundColor Cyan
  foreach ($file in "src-tauri/target/release/vyu.exe", $bundle) {
    $bytes = [IO.File]::ReadAllBytes((Join-Path $repoRoot $file))
    foreach ($path in $env:USERPROFILE, $env:USERPROFILE.Replace("\", "/"), $repoRoot) {
      if (Test-ContainsText $bytes $path) { throw "$file contains a local path." }
    }
  }

  if (Test-Path $out) { Remove-Item $out -Recurse -Force }
  New-Item -ItemType Directory $out | Out-Null
  Copy-Item $bundle "$out/Vyu-Setup.exe"
  Invoke-WebRequest "https://ffmpeg.org/releases/$ffmpegSource" -OutFile "$out/$ffmpegSource"
  if ((Get-FileHash "$out/$ffmpegSource").Hash -ne $ffmpegSourceSha256) {
    throw "The FFmpeg source download does not match its checksum."
  }
  $sums = foreach ($name in "Vyu-Setup.exe", $ffmpegSource) {
    "$((Get-FileHash "$out/$name").Hash.ToLower())  $name"
  }
  [IO.File]::WriteAllText("$out/SHA256SUMS.txt", ($sums -join "`n") + "`n")
  $notes = @"
$($section.Groups[1].Value.Trim())

**To install or update:** download ``Vyu-Setup.exe`` below and run it. Updating keeps your settings.

The installer isn't code-signed yet, so Windows may show a warning. Choose **More info**, then **Run anyway**. The other files are checksums and the source code of the bundled FFmpeg.
"@
  [IO.File]::WriteAllText("$out/notes.md", $notes)

  if ($DryRun) {
    git checkout --quiet -- $versionFiles
    Write-Host "`nReady. Nothing was published. The files are in $out" -ForegroundColor Green
    return
  }

  if (git status --porcelain) {
    Invoke-Step "Commit the version" { git commit --quiet -m "chore: release $Version" -- $versionFiles }
  }
  # Moves the tag only if an earlier attempt failed before publishing.
  Invoke-Step "Tag" { git tag --force $tag }
  Invoke-Step "Push vyu-dev" { git push --quiet origin main }
  Invoke-Step "Push the tag" { git push --quiet --force origin "refs/tags/$tag" }

  Invoke-Step "Get $publicRepo" { gh repo clone $publicRepo $publicCopy -- --quiet }
  Get-ChildItem $publicCopy -Force | Where-Object Name -ne ".git" | Remove-Item -Recurse -Force
  Copy-Item "release/*" $publicCopy -Recurse
  Copy-Item "LICENSE", "src-tauri/legal/THIRD_PARTY_NOTICES.txt" $publicCopy
  git -C $publicCopy config user.name (git config user.name)
  git -C $publicCopy config user.email (git config user.email)
  git -C $publicCopy add --all
  if (git -C $publicCopy status --porcelain) {
    Invoke-Step "Commit to $publicRepo" { git -C $publicCopy commit --quiet -m "Vyu $Version" }
    Invoke-Step "Push $publicRepo" { git -C $publicCopy push --quiet origin HEAD }
  }

  # Uploaded as a draft first, so the download link never points at a missing file.
  if ($existing) { Invoke-Step "Remove the unfinished draft" { gh release delete $tag --repo $publicRepo --yes } }
  Invoke-Step "Upload" {
    gh release create $tag "$out/Vyu-Setup.exe" "$out/SHA256SUMS.txt" "$out/$ffmpegSource" `
      --repo $publicRepo --title "Vyu $Version" --notes-file "$out/notes.md" --draft `
      --target (git -C $publicCopy rev-parse HEAD)
  }
  Invoke-Step "Publish" { gh release edit $tag --repo $publicRepo --draft=false --latest }
  Write-Host "`nVyu $Version is out: https://github.com/$publicRepo/releases/latest" -ForegroundColor Green
}
finally {
  if (Test-Path $publicCopy) { Remove-Item $publicCopy -Recurse -Force }
  Pop-Location
}
