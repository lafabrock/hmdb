# HMDB - envoie la liste des films et series au Google Sheet de la famille.
# Lance automatiquement par le Planificateur de taches Windows (voir hmdb-auto-install.ps1).
# Avec -Auto : ne scanne que si quelqu'un a clique "Mettre a jour" sur le site,
# ou si le dernier scan a plus de 20 heures.
param([switch]$Auto)
# Fichier volontairement sans accents : les chemins accentues sont trouves avec le joker "?".

$Api  = 'https://script.google.com/macros/s/AKfycbweBnYtZOBvW1vszKQgli5UUdwyPMecMkSCiPwRKJQVIpombUxYVFf3Y0XsSlBkGk3C/exec'
$Code = 'CODE_ADMIN'   # code admin (onglet Utilisateurs du Sheet)

# Z = films du disque reseau, S = series du disque reseau, W = films de Whale, T = series de Whale
$Roots = @(
  @{ r = 'Z'; path = '\\192.168.1.125\Public\Shared Videos' },
  @{ r = 'S'; path = '\\192.168.1.125\Public\Shared S?ries' },
  @{ r = 'W'; path = 'G:\Videoth?que' },
  @{ r = 'T'; path = 'G:\S?ries' }
)

$Log  = Join-Path $PSScriptRoot 'hmdb-scan.log'

if ($Auto) {
  try {
    $st = Invoke-RestMethod -Uri ($Api + '?action=scanStatus') -TimeoutSec 60
    $old = $true
    if ($st.last) { $old = ((Get-Date) - [datetime]::ParseExact($st.last, 'yyyy-MM-dd HH:mm', $null)).TotalHours -gt 20 }
    if (-not $st.requested -and -not $old) { exit 0 }
  } catch { exit 0 }   # pas de reseau : on reessaiera au prochain passage
}
$Exts = '.mkv', '.mp4', '.avi', '.m4v', '.srt', '.ass', '.ssa', '.sub', '.vtt'
$Vids = '.mkv', '.mp4', '.avi', '.m4v'

# Langues des pistes audio / sous-titres, lues dans le fichier avec ffprobe (s'il est installe :
# winget install Gyan.FFmpeg). Resultats gardes dans hmdb-langs.json : seuls les nouveaux fichiers sont lus.
$Ff = (Get-Command ffprobe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $Ff) {
  $Ff = Get-ChildItem -Path "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Gyan.FFmpeg*\*\bin\ffprobe.exe", 'C:\ffmpeg\bin\ffprobe.exe' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
}
$LangFile = Join-Path $PSScriptRoot 'hmdb-langs.json'
$Langs = @{}
if (Test-Path $LangFile) {
  try { (Get-Content -Raw -Encoding UTF8 $LangFile | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $Langs[$_.Name] = $_.Value } } catch {}
}
$probed = 0
function Get-Langs($full) {
  $a = @(); $t = @()
  $out = & $Ff -v error -probesize 10M -analyzeduration 0 -show_entries 'stream=codec_type:stream_tags=language' -of 'csv=p=0' -- $full 2>$null
  foreach ($l in @($out)) {
    $x = "$l".Trim().Split(',')
    $lang = 'und'; if ($x.Count -gt 1 -and $x[1]) { $lang = $x[1].ToLower() }
    if ($x[0] -eq 'audio') { $a += $lang } elseif ($x[0] -eq 'subtitle') { $t += $lang }
  }
  return @{ a = (($a | Select-Object -Unique) -join ','); t = (($t | Select-Object -Unique) -join ',') }
}
$seenDir = @{}
$files = New-Object System.Collections.Generic.List[object]
$report = @()

foreach ($root in $Roots) {
  $item = Get-Item -Path $root.path -ErrorAction SilentlyContinue | Where-Object { $_.PSIsContainer } | Select-Object -First 1
  if (-not $item) { $report += "$($root.r): dossier introuvable ($($root.path))"; continue }
  $base = $item.FullName.TrimEnd('\')
  $n = 0
  Get-ChildItem -LiteralPath $base -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $Exts -contains $_.Extension.ToLower() } |
    ForEach-Object {
      $rel = $_.FullName.Substring($base.Length + 1) -replace '\\', '/'
      # date d'arrivee : la plus recente entre modification et creation (une copie garde l'ancienne date de modification)
      $d = $_.LastWriteTimeUtc; if ($_.CreationTimeUtc -gt $d) { $d = $_.CreationTimeUtc }
      $mt  = ([DateTimeOffset]$d).ToUnixTimeMilliseconds()
      $o = [ordered]@{ r = $root.r; p = $rel; s = $_.Length; m = $mt }
      if ($Ff -and ($Vids -contains $_.Extension.ToLower())) {
        $key = "$($root.r)|$rel|$($_.Length)"
        $isSer = ($root.r -eq 'S' -or $root.r -eq 'T')
        $dirKey = "$($root.r)|$($_.DirectoryName)"
        if ($Langs.ContainsKey($key)) { $o.a = $Langs[$key].a; $o.t = $Langs[$key].t }
        elseif ($isSer -and $seenDir.ContainsKey($dirKey)) { $o.a = $seenDir[$dirKey].a; $o.t = $seenDir[$dirKey].t }
        else {
          $lg = Get-Langs $_.FullName
          $probed++
          if (-not $isSer -or $lg.a) { $Langs[$key] = $lg }
          $o.a = $lg.a; $o.t = $lg.t
          if ($probed % 25 -eq 0) { Write-Host "  langues lues : $probed fichiers..." }
        }
        if ($isSer -and -not $seenDir.ContainsKey($dirKey)) { $seenDir[$dirKey] = @{ a = $o.a; t = $o.t } }
      }
      $files.Add($o)
      $n++
    }
  $report += "$($root.r): $n fichiers"
}

if ($Ff -and $probed) { try { $Langs | ConvertTo-Json -Depth 3 -Compress | Set-Content -Encoding UTF8 $LangFile } catch {} }
if ($Ff) { $report += "langues: $probed nouveaux fichiers lus" } else { $report += 'langues: ffprobe absent (winget install Gyan.FFmpeg)' }
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
if ($files.Count -eq 0) {
  Add-Content -Path $Log -Value "$stamp Aucun fichier trouve, envoi annule. $($report -join ' | ')"
  exit 1
}

$body  = @{ action = 'scan'; code = $Code; files = $files } | ConvertTo-Json -Depth 4 -Compress
$bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
try {
  $res = Invoke-RestMethod -Uri $Api -Method Post -Body $bytes -ContentType 'text/plain; charset=utf-8' -TimeoutSec 300
  if ($res.ok) { $msg = "OK : $($res.titres) titres a partir de $($res.fichiers) fichiers." }
  else { $msg = "Refuse : $($res.error)" }
} catch {
  $msg = "Erreur : $($_.Exception.Message)"
}
$line = "$stamp $msg  [$($report -join ' | ')]"
Add-Content -Path $Log -Value $line
Write-Output $line
