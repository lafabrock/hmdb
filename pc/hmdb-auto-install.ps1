# HMDB - a lancer UNE fois : met en place la mise a jour automatique de la videotheque.
# Toutes les 10 minutes (et a l'ouverture de session), le PC regarde si quelqu'un a clique
# "Mettre a jour" sur le site ; il scanne alors les disques. Il rescanne aussi une fois par jour.
# Rattrape les passages manques (PC eteint ou en veille). Pas besoin des droits administrateur.
$script = Join-Path $PSScriptRoot 'hmdb-scan.ps1'
if (-not (Test-Path $script)) { Write-Host "hmdb-scan.ps1 introuvable a cote de ce fichier." -ForegroundColor Red; exit 1 }

# l'ancienne tache de 21 h n'est plus utile
schtasks /Delete /TN "HMDB scan" /F 2>$null | Out-Null

# conhost --headless : lance PowerShell sans aucune fenetre (plus de clignotement toutes les 10 minutes)
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ('--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + $script + '" -Auto')
$every  = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 10)
$logon  = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$set    = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'HMDB auto' -Action $action -Trigger @($every, $logon) -Settings $set -Description 'HMDB : mise a jour de la videotheque' -Force | Out-Null

Write-Host "OK : la videotheque se mettra a jour toute seule (bouton du site pris en compte en 10 minutes maximum)." -ForegroundColor Green
