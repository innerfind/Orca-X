# PowerShell 7. Build a reproducible, inspectable local install without any user data.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$manifest = Get-Content -LiteralPath (Join-Path $root 'orca-plugin.json') -Raw | ConvertFrom-Json
$package = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
if ($package.version -ne $manifest.version -or $manifest.version -notmatch '^\d+\.\d+\.\d+$') {
    throw 'The manifest and package must have the same release version.'
}

$files = @(
    'orca-plugin.json', 'README.md', 'LICENSE', 'docs/release.md',
    'package.json', 'package-lock.json', 'tsconfig.json', '.gitattributes', '.gitignore',
    'tools/demo.mjs', 'tools/smoke.mjs', 'tools/package.ps1',
    'tests/fixtures/panel.mjs', 'tests/fixtures/feed.html', 'tests/panel.browser.spec.mjs',
    $manifest.icon, $manifest.cover.path
) + @($manifest.screenshots.path)
foreach ($folder in @('src', 'tests')) {
    $files += Get-ChildItem -LiteralPath (Join-Path $root $folder) -Recurse -File |
        Where-Object { $_.FullName -match '[/\\]src[/\\].+\.(?:ts|html|css)$' -or $_.Name -match '\.test\.ts$' } |
        ForEach-Object { [IO.Path]::GetRelativePath($root, $_.FullName).Replace('\', '/') }
}
$files = @($files | Sort-Object -Unique -CaseSensitive -Culture 'en-US')

$bytes = [IO.MemoryStream]::new()
$zip = [IO.Compression.ZipArchive]::new($bytes, [IO.Compression.ZipArchiveMode]::Create, $true)
try {
    foreach ($name in $files) {
        if ($name -notmatch '^[a-zA-Z0-9_./-]+$' -or $name.StartsWith('/') -or $name.Contains('..')) {
            throw "Invalid package path $name"
        }
        $file = Get-Item -LiteralPath (Join-Path $root $name) -Force
        if ($file.PSIsContainer -or $file.LinkType) { throw "Expected a regular file at $name" }
        $entry = $zip.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
        $entry.LastWriteTime = [DateTimeOffset]::new(2026, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
        $stream = $entry.Open()
        try { $stream.Write([IO.File]::ReadAllBytes($file.FullName)) } finally { $stream.Dispose() }
    }
} finally { $zip.Dispose() }

$dist = Join-Path $root 'dist'
[void][IO.Directory]::CreateDirectory($dist)
$archive = Join-Path $dist ("Orca-X-" + $manifest.version + '.zip')
try { [IO.File]::WriteAllBytes($archive, $bytes.ToArray()) } finally { $bytes.Dispose() }
$hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
$stage = Join-Path $root ('.orca/release/Orca-X-' + $hash.Substring(0, 12))
if (-not (Test-Path -LiteralPath $stage)) {
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $stage)
}
if (@(Get-ChildItem -LiteralPath $stage -Recurse -File -Force).Count -ne $files.Count) {
    throw 'The extracted file count does not match the package.'
}
foreach ($name in $files) {
    $original = (Get-FileHash -LiteralPath (Join-Path $root $name)).Hash
    $copy = (Get-FileHash -LiteralPath (Join-Path $stage $name)).Hash
    if ($original -ne $copy) { throw "Incorrect extracted file $name" }
}
orca plugin validate $stage
if ($LASTEXITCODE -ne 0) { throw 'Plugin validation failed.' }
[IO.File]::WriteAllText($archive + '.sha256', "$hash  " + [IO.Path]::GetFileName($archive) + [Environment]::NewLine)
Write-Output "$($files.Count) files verified"
Write-Output "ZIP     $archive"
Write-Output "SHA256  $hash"
Write-Output "DIR     $stage"
