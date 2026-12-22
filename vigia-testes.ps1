# Vigia automatico de testes do Mentor Concursos IA
# Deixe esta janela aberta. Quando um arquivo de codigo mudar, ele espera
# 20 segundos de silencio (para agrupar uma leva de edicoes) e roda a
# verificacao completa sozinho, gravando em resultado-testes-p0.txt,
# no mesmo formato do rodar-testes-p0.bat.
# Para parar: feche a janela ou aperte Ctrl+C.

$ErrorActionPreference = 'Continue'
$ProjectRoot = $PSScriptRoot
$LogName = 'resultado-testes-p0.txt'
$LogPath = Join-Path $ProjectRoot $LogName
$DebounceSeconds = 20

$Extensions = @('.ts', '.tsx', '.js', '.jsx', '.json', '.css', '.sql')
$IgnoredDirs = @('node_modules', '.next', '.git', '.vercel', 'coverage', 'out', 'build', 'playwright-report', 'test-results')
$IgnoredFiles = @($LogName, 'vigia-testes.ps1', 'iniciar-vigia.bat', 'tsconfig.tsbuildinfo', 'next-env.d.ts')

function Write-Stamp([string]$Message) {
    $now = Get-Date -Format 'HH:mm:ss'
    Write-Host "[$now] $Message"
}

function Test-RelevantChange([string]$RelativePath) {
    if ([string]::IsNullOrEmpty($RelativePath)) { return $false }
    $parts = $RelativePath -split '[\\/]'
    foreach ($part in $parts) {
        if ($IgnoredDirs -contains $part) { return $false }
    }
    $fileName = $parts[$parts.Length - 1]
    if ($IgnoredFiles -contains $fileName) { return $false }
    $ext = [System.IO.Path]::GetExtension($fileName).ToLowerInvariant()
    return ($Extensions -contains $ext)
}

function Invoke-Step([string]$Title, [string]$Command) {
    Add-Content -Path $LogPath -Value "===== $Title =====" -Encoding UTF8
    Write-Stamp "Rodando $Title ..."
    & cmd.exe /c "$Command >> $LogName 2>&1"
    $code = $LASTEXITCODE
    Add-Content -Path $LogPath -Value "Saida ${Title}: $code" -Encoding UTF8
    return $code
}

function Get-LogNumber([string]$Text, [string]$Pattern) {
    $m = [regex]::Match($Text, $Pattern)
    if ($m.Success) { return $m.Groups[1].Value }
    return $null
}

function Invoke-Verification {
    $started = Get-Date
    Write-Stamp 'Comecando a verificacao completa (testes, tipos, lint e build). Isso leva alguns minutos.'

    $npm = Get-Command npm -ErrorAction SilentlyContinue
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $npm -or -not $node) {
        Write-Host ''
        Write-Host 'ERRO: nao achei o npm/node neste computador.' -ForegroundColor Red
        Write-Host 'Instale o Node.js (https://nodejs.org), feche esta janela e abra o iniciar-vigia.bat de novo.' -ForegroundColor Red
        Write-Host 'O vigia continua aberto e tenta de novo na proxima mudanca.' -ForegroundColor Yellow
        Write-Host ''
        return
    }

    Push-Location $ProjectRoot
    try {
        $stamp = $started.ToString('yyyy-MM-dd HH:mm:ss')
        Set-Content -Path $LogPath -Value "Rodada do vigia: $stamp" -Encoding UTF8

        $codeTest  = Invoke-Step 'npm test' 'npm test'
        $codeTsc   = Invoke-Step 'tsc' 'npx tsc --noEmit'
        $codeLint  = Invoke-Step 'lint' 'npm run lint'
        $codeBuild = Invoke-Step 'build' 'npm run build'
    }
    finally {
        Pop-Location
    }

    $elapsed = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
    $logText = ''
    try { $logText = Get-Content -Path $LogPath -Raw -ErrorAction Stop } catch { }
    $testsTotal = Get-LogNumber $logText '(?m)^[^\r\n]*\btests\s+(\d+)'
    $testsPass  = Get-LogNumber $logText '(?m)^[^\r\n]*\bpass\s+(\d+)'
    $testsFail  = Get-LogNumber $logText '(?m)^[^\r\n]*\bfail\s+(\d+)'
    $lintTotal  = Get-LogNumber $logText '(\d+) problems'

    Write-Host ''
    Write-Stamp "Verificacao terminada em $elapsed min. Resultado gravado em $LogName."
    if ($testsTotal) {
        Write-Host "  Testes: $testsPass de $testsTotal passando, $testsFail falhando (saida $codeTest)"
    } else {
        Write-Host "  Testes: saida $codeTest"
    }
    Write-Host "  Tipos (tsc): saida $codeTsc"
    if ($lintTotal) {
        Write-Host "  Lint: $lintTotal problemas (saida $codeLint)"
    } else {
        Write-Host "  Lint: saida $codeLint"
    }
    Write-Host "  Build: saida $codeBuild"
    if ($codeTest -eq 0 -and $codeTsc -eq 0 -and $codeBuild -eq 0) {
        Write-Host '  Tudo certo. O Muse le o resultado direto do arquivo.' -ForegroundColor Green
    } else {
        Write-Host '  Algo falhou. O Muse le os detalhes direto do arquivo.' -ForegroundColor Yellow
    }
    Write-Host ''
}

# --- Vigia ---------------------------------------------------------------

Write-Host '============================================================'
Write-Host ' Vigia automatico de testes - Mentor Concursos IA'
Write-Host '============================================================'
Write-Host " Pasta vigiada: $ProjectRoot"
Write-Host " Ao detectar mudanca de codigo, espero $DebounceSeconds segundos"
Write-Host ' de silencio e rodo testes, tipos, lint e build sozinho.'
Write-Host ' Deixe esta janela aberta. Para parar: Ctrl+C ou feche a janela.'
Write-Host ''

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host 'AVISO: npm nao encontrado agora. Se a verificacao falhar por isso,' -ForegroundColor Yellow
    Write-Host 'instale o Node.js (https://nodejs.org) e abra o vigia de novo.' -ForegroundColor Yellow
    Write-Host ''
}

$watcher = New-Object System.IO.FileSystemWatcher
$watcher.Path = $ProjectRoot
$watcher.IncludeSubdirectories = $true
$watcher.InternalBufferSize = 65536
$watcher.NotifyFilter = [System.IO.NotifyFilters]::FileName -bor `
    [System.IO.NotifyFilters]::LastWrite -bor `
    [System.IO.NotifyFilters]::Size
$watcher.EnableRaisingEvents = $true

$pending = $false
$lastChange = Get-Date
$lastNotice = [datetime]::MinValue

try {
    while ($true) {
        $result = $watcher.WaitForChanged(
            [System.IO.WatcherChangeTypes]::All, 1000)

        if (-not $result.TimedOut) {
            if (Test-RelevantChange $result.Name) {
                $pending = $true
                $lastChange = Get-Date
                if (((Get-Date) - $lastNotice).TotalSeconds -ge 5) {
                    Write-Stamp "Mudanca detectada: $($result.Name)"
                    $lastNotice = Get-Date
                }
            }
            continue
        }

        if ($pending -and ((Get-Date) - $lastChange).TotalSeconds -ge $DebounceSeconds) {
            $pending = $false
            Invoke-Verification

            # Mudou arquivo durante a rodada? Agenda outra, sem rodar
            # duas verificacoes ao mesmo tempo.
            $changedDuringRun = $false
            while ($true) {
                $extra = $watcher.WaitForChanged(
                    [System.IO.WatcherChangeTypes]::All, 0)
                if ($extra.TimedOut) { break }
                if (Test-RelevantChange $extra.Name) {
                    $changedDuringRun = $true
                }
            }
            if ($changedDuringRun) {
                Write-Stamp 'Arquivo mudou durante a verificacao. Nova rodada em seguida.'
                $pending = $true
                $lastChange = Get-Date
            } else {
                Write-Stamp 'Aguardando a proxima mudanca...'
            }
        }
    }
}
finally {
    $watcher.EnableRaisingEvents = $false
    $watcher.Dispose()
}
