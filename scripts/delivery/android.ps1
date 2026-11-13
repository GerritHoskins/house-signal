#Requires -Version 7.0
[CmdletBinding()]
param(
    [int]$VersionCode,
    [string]$Keystore,
    [string]$KeyAlias,
    [string]$PasswordFile,
    [string]$AndroidSdk,
    [string]$Device,
    [switch]$Install,
    [switch]$CheckSigningKeyOnly,
    [switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($Help) {
    Write-Output @'
Build a standalone private Android APK without creating credentials.
  ./scripts/delivery/android.ps1 -VersionCode 5 -Keystore .local/signing/house-signal.jks -KeyAlias house-signal
  Add -Install -Device DEVICE_SERIAL for a checked same-certificate update.
Passwords: hidden prompts, or HS_ANDROID_STORE_PASSWORD / HS_ANDROID_KEY_PASSWORD.
Or -PasswordFile with an existing Windows CurrentUser DPAPI-encrypted password.
Use -CheckSigningKeyOnly to inspect/reject a key without building or installing.
No key generation, uninstall, downgrade, account changes, or npm installation.
'@
    return
}
if (-not $IsWindows) { throw 'Run this wrapper with PowerShell 7 on Windows.' }
if (-not $CheckSigningKeyOnly -and ($VersionCode -lt 1 -or $VersionCode -gt 2100000000)) { throw 'Supply a positive -VersionCode no greater than 2100000000.' }
if (-not $Keystore -or -not $KeyAlias) { throw 'Supply the existing owner-held -Keystore and -KeyAlias; this script never creates a key.' }
if ($Install -and -not $Device) { throw '-Install requires an explicit -Device serial.' }
if ($Install -and $CheckSigningKeyOnly) { throw '-CheckSigningKeyOnly cannot be combined with -Install.' }

$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$packageId = 'dev.housesignal.app'
# Public Expo 58 template certificate, independently checked against template.tgz.
$expoDebugCertificate = 'FAC61745DC0903786FB9EDE62A962B399F7348F0BB6F899B8332667591033B9C'

function Invoke-DeliveryProcess {
    param([string]$File, [string[]]$Arguments, [hashtable]$Environment = @{}, [switch]$ShowOutput)
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $File
    $start.WorkingDirectory = $repo
    $start.UseShellExecute = $false
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    # The two caller-owned inputs are never inherited by unrelated build tools.
    [void]$start.Environment.Remove('HS_ANDROID_STORE_PASSWORD')
    [void]$start.Environment.Remove('HS_ANDROID_KEY_PASSWORD')
    foreach ($name in $Environment.Keys) { $start.Environment[$name] = [string]$Environment[$name] }
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $start
    try {
        [void]$process.Start()
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        $process.WaitForExit()
        $stdout = $stdoutTask.GetAwaiter().GetResult()
        $stderr = $stderrTask.GetAwaiter().GetResult()
        foreach ($name in $Environment.Keys) {
            if ($name -match 'PASSWORD' -and $Environment[$name]) {
                $stdout = $stdout.Replace([string]$Environment[$name], '[redacted]')
                $stderr = $stderr.Replace([string]$Environment[$name], '[redacted]')
            }
        }
        if ($ShowOutput) { Write-Host $stdout; if ($stderr) { Write-Host $stderr } }
        if ($process.ExitCode -ne 0) { throw "$(Split-Path $File -Leaf) failed ($($process.ExitCode)). $stderr $stdout" }
        return $stdout + $stderr
    } finally { $process.Dispose() }
}

function Get-Password([string]$Variable, [string]$Prompt, [Security.SecureString]$Fallback) {
    $value = [Environment]::GetEnvironmentVariable($Variable, 'Process')
    if ($value) { return ConvertTo-SecureString -String $value -AsPlainText -Force }
    $secret = Read-Host $Prompt -AsSecureString
    if ($secret.Length -eq 0) {
        if ($null -ne $Fallback) { $secret.Dispose(); return $Fallback.Copy() }
        $secret.Dispose()
        throw 'The keystore password cannot be empty.'
    }
    return $secret
}

function Get-PlainText([Security.SecureString]$Secret) {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secret)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function ConvertFrom-ApkSignerReport([string]$Report) {
    $counts = [regex]::Matches($Report, '(?m)^Number of signers: ([0-9]+)[ \t]*\r?$')
    if ($counts.Count -ne 1 -or $counts[0].Groups[1].Value -ne '1') { throw 'Expected exactly one verified APK signer.' }
    # Older tools print "Signer #1"; build-tools 37 prints "V2 Signer:" or
    # "V3.0 Signer:". A single signer may be repeated across verified schemes.
    $certificates = [regex]::Matches($Report, '(?m)^(?:Signer #(?<index>[1-9][0-9]*)|V[0-9]+(?:\.[0-9]+)* Signer:) certificate SHA-256 digest: (?<digest>[0-9a-fA-F]{64})[ \t]*\r?$')
    foreach ($certificate in $certificates) {
        if ($certificate.Groups['index'].Success -and $certificate.Groups['index'].Value -ne '1') {
            throw 'Expected exactly one verified APK signer.'
        }
    }
    $digests = @($certificates | ForEach-Object { $_.Groups['digest'].Value.ToUpperInvariant() } | Sort-Object -Unique)
    if ($digests.Count -ne 1) { throw 'Expected exactly one verified APK signing certificate.' }
    return $digests[0]
}

function Get-ApkCertificate([string]$Apk) {
    # Invoke-DeliveryProcess rejects failed cryptographic verification before parsing.
    $result = Invoke-DeliveryProcess $java @('-jar', $apksigner, 'verify', '--verbose', '--print-certs', $Apk)
    return ConvertFrom-ApkSignerReport $result
}

function Get-ApkIdentity([string]$Apk) {
    $result = Invoke-DeliveryProcess $aapt @('dump', 'badging', $Apk)
    $identity = [regex]::Match($result, "(?m)^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']*)'")
    if (-not $identity.Success) { throw 'Cannot determine the APK package and version.' }
    if ($result -match '(?m)^application-debuggable') { throw 'Refusing a debuggable household APK.' }
    return @{ package = $identity.Groups[1].Value; versionCode = [long]$identity.Groups[2].Value; versionName = $identity.Groups[3].Value }
}

function Get-FileDigest([string]$Path) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Test-ExactPackageListed([string]$Output, [string]$Package) {
    $lines = @($Output -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    foreach ($line in $lines) {
        if ($line -notmatch '^package:[A-Za-z0-9_.]+$') { throw 'Unexpected package-list output. No installation was attempted.' }
    }
    return $lines -ccontains ('package:' + $Package)
}

$storePassword = $null
$keyPassword = $null
$callerStorePassword = $env:HS_ANDROID_STORE_PASSWORD
$callerKeyPassword = $env:HS_ANDROID_KEY_PASSWORD
$previousVersion = $env:HS_DELIVERY_VERSION_CODE
$previousAndroidHome = $env:ANDROID_HOME
$previousAndroidSdkRoot = $env:ANDROID_SDK_ROOT
Push-Location $repo
try {
    $keystorePath = (Resolve-Path -LiteralPath $Keystore).Path
    if (-not $keystorePath.StartsWith($repo + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Use an ignored keystore under this checkout, such as .local/signing/house-signal.jks.'
    }
    & git check-ignore --quiet -- $keystorePath
    if ($LASTEXITCODE -ne 0) { throw 'The signing keystore must be ignored by Git.' }
    $git = (Get-Command git.exe -ErrorAction Stop).Source
    $sourceCommit = (Invoke-DeliveryProcess $git @('rev-parse', 'HEAD')).Trim()
    if (-not $CheckSigningKeyOnly -and (Invoke-DeliveryProcess $git @('status', '--porcelain', '--untracked-files=normal')).Trim()) {
        throw 'Commit or isolate tracked/untracked changes before producing a reproducible household build.'
    }
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $javaRoot = $env:JAVA_HOME
    $java = if ($javaRoot) { Join-Path $javaRoot 'bin/java.exe' } else { (Get-Command java.exe -ErrorAction Stop).Source }
    $keytool = if ($javaRoot) { Join-Path $javaRoot 'bin/keytool.exe' } else { (Get-Command keytool.exe -ErrorAction Stop).Source }
    if (-not $AndroidSdk) { $AndroidSdk = $env:ANDROID_HOME }
    if (-not $AndroidSdk) { $AndroidSdk = $env:ANDROID_SDK_ROOT }
    if (-not $AndroidSdk) {
        $adbCommand = Get-Command adb.exe -ErrorAction SilentlyContinue
        if ($adbCommand) { $AndroidSdk = Split-Path (Split-Path $adbCommand.Source -Parent) -Parent }
    }
    if (-not $AndroidSdk) { throw 'Supply -AndroidSdk or set ANDROID_HOME to the existing Android SDK.' }
    $AndroidSdk = (Resolve-Path -LiteralPath $AndroidSdk).Path
    $buildTools = Get-ChildItem -LiteralPath (Join-Path $AndroidSdk 'build-tools') -Directory |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
    if (-not $buildTools) { throw 'No stable Android build-tools installation was found.' }
    $apksigner = Join-Path $buildTools.FullName 'lib/apksigner.jar'
    $aapt = Join-Path $buildTools.FullName 'aapt.exe'
    $adb = Join-Path $AndroidSdk 'platform-tools/adb.exe'
    $expo = Join-Path $repo 'node_modules/expo/bin/cli'
    foreach ($required in @($java, $keytool, $apksigner, $aapt, $expo)) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Required existing tool is missing: $required" }
    }
    if ($Install -and -not (Test-Path -LiteralPath $adb -PathType Leaf)) { throw 'The existing Android SDK has no adb executable.' }

    if ($PasswordFile) {
        $passwordPath = (Resolve-Path -LiteralPath $PasswordFile).Path
        if (-not $passwordPath.StartsWith($repo + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'The DPAPI password file must be ignored under this checkout.' }
        & git check-ignore --quiet -- $passwordPath
        if ($LASTEXITCODE -ne 0) { throw 'The DPAPI password file must be ignored by Git.' }
        try { $storePassword = ConvertTo-SecureString -String (Get-Content -Raw -LiteralPath $passwordPath).Trim() }
        catch { throw 'Cannot decrypt the DPAPI password file. Use the Windows user and computer that created it, or supply passwords through hidden prompts.' }
        $keyPassword = if ($env:HS_ANDROID_KEY_PASSWORD) {
            ConvertTo-SecureString -String $env:HS_ANDROID_KEY_PASSWORD -AsPlainText -Force
        } else { $storePassword.Copy() }
    } else {
        $storePassword = Get-Password 'HS_ANDROID_STORE_PASSWORD' 'Keystore password' $null
        $keyPassword = Get-Password 'HS_ANDROID_KEY_PASSWORD' 'Key password (Enter uses keystore password)' $storePassword
    }
    Remove-Item Env:HS_ANDROID_STORE_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:HS_ANDROID_KEY_PASSWORD -ErrorAction SilentlyContinue
    $certificate = Invoke-DeliveryProcess $keytool @('-J-Duser.language=en', '-J-Duser.country=US', '-list', '-v', '-keystore', $keystorePath,
        '-storepass:env', 'HS_DELIVERY_STORE_PASSWORD', '-alias', $KeyAlias) @{ HS_DELIVERY_STORE_PASSWORD = (Get-PlainText $storePassword) }
    $digest = [regex]::Matches($certificate, 'SHA256: ([0-9A-F:]+)')
    if ($certificate -notmatch 'Entry type: PrivateKeyEntry' -or $digest.Count -lt 1) { throw 'The selected alias must contain a private signing key and its certificate.' }
    $ownerCertificate = $digest[0].Groups[1].Value.Replace(':', '')
    if ($ownerCertificate -eq $expoDebugCertificate -or $certificate -match 'Owner:.*CN=Android Debug(?:,|$)') {
        throw 'Refusing the public Expo/Android debug signing identity. Supply an approved owner-held private key.'
    }
    if ($CheckSigningKeyOnly) {
        Write-Output "Owner signing certificate SHA-256: $ownerCertificate"
        Write-Output 'Key preflight passed. No build or device action was performed.'
        return
    }

    $packageDigest = Get-FileDigest (Join-Path $repo 'package.json')
    $lockDigest = Get-FileDigest (Join-Path $repo 'package-lock.json')
    # The explicit/discovered SDK also controls native generation and Gradle,
    # not only the adb/aapt/apksigner paths selected above. Restore caller state.
    $env:ANDROID_HOME = $AndroidSdk
    $env:ANDROID_SDK_ROOT = $AndroidSdk
    [void](Invoke-DeliveryProcess $node @($expo, 'prebuild', '--platform', 'android', '--no-install', '--no-clean', '--skip-dependency-update', 'react,react-native') @{ CI = '1' } -ShowOutput)
    if ((Get-FileDigest (Join-Path $repo 'package.json')) -ne $packageDigest -or (Get-FileDigest (Join-Path $repo 'package-lock.json')) -ne $lockDigest) {
        throw 'Prebuild changed a package manifest or lockfile. Inspect those changes; no build or install will continue.'
    }
    $env:HS_DELIVERY_VERSION_CODE = [string]$VersionCode
    Push-Location (Join-Path $repo 'android')
    try {
        & ./gradlew.bat --no-daemon --console=plain app:assembleRelease '-PreactNativeArchitectures=arm64-v8a' --init-script (Join-Path $PSScriptRoot 'android-version.gradle')
        if ($LASTEXITCODE -ne 0) { throw 'The Android Release build failed.' }
    } finally { Pop-Location }

    $buildApk = Join-Path $repo 'android/app/build/outputs/apk/release/app-release.apk'
    $artifactDirectory = Join-Path $repo ('.local/delivery/android/' + $VersionCode + '-' + $sourceCommit.Substring(0, 12) + '-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))
    if (Test-Path -LiteralPath $artifactDirectory) { throw 'This artifact directory already exists; it will not be overwritten.' }
    [void](New-Item -ItemType Directory -Path $artifactDirectory)
    $signedApk = Join-Path $artifactDirectory 'HouseSignal.apk'
    # apksigner replaces the template signature in a separate artifact; it never
    # changes the keystore or puts its passwords in command-line arguments.
    [void](Invoke-DeliveryProcess $java @('-jar', $apksigner, 'sign', '--ks', $keystorePath, '--ks-key-alias', $KeyAlias,
        '--ks-pass', 'env:HS_DELIVERY_STORE_PASSWORD', '--key-pass', 'env:HS_DELIVERY_KEY_PASSWORD', '--out', $signedApk, $buildApk) @{
            HS_DELIVERY_STORE_PASSWORD = (Get-PlainText $storePassword); HS_DELIVERY_KEY_PASSWORD = (Get-PlainText $keyPassword)
        })
    $actualCertificate = Get-ApkCertificate $signedApk
    $identity = Get-ApkIdentity $signedApk
    if ($actualCertificate -ne $ownerCertificate -or $actualCertificate -eq $expoDebugCertificate) { throw 'The final APK signer does not match the approved owner key.' }
    if ($identity.package -ne $packageId -or $identity.versionCode -ne $VersionCode) { throw 'The final APK has an unexpected package or versionCode.' }
    $manifest = [ordered]@{
        sourceCommit = $sourceCommit; platform = 'android'; package = $packageId
        versionName = $identity.versionName; versionCode = $VersionCode
        certificateSha256 = $actualCertificate.ToLowerInvariant(); apkSha256 = (Get-FileDigest $signedApk)
        buildTools = $buildTools.Name; createdUtc = [DateTime]::UtcNow.ToString('o'); installation = 'not-requested'
    }
    $manifestPath = Join-Path $artifactDirectory 'manifest.json'
    $manifest | ConvertTo-Json | Set-Content -LiteralPath $manifestPath -Encoding utf8

    if ($Install) {
        if ((Invoke-DeliveryProcess $adb @('-s', $Device, 'get-state')).Trim() -ne 'device') { throw 'The selected device is not ready and authorized.' }
        # pm path exits 1 for an absent package. A successful package listing
        # distinguishes normal first installation from an adb/shell failure.
        $listed = Invoke-DeliveryProcess $adb @('-s', $Device, 'shell', 'pm', 'list', 'packages', $packageId)
        if (Test-ExactPackageListed $listed $packageId) {
            $paths = Invoke-DeliveryProcess $adb @('-s', $Device, 'shell', 'pm', 'path', $packageId)
            $base = [regex]::Matches($paths, '(?m)^package:(.+/base\.apk)\r?$')
            if ($base.Count -ne 1) { throw 'Cannot identify the installed base APK. No update was attempted.' }
            $installedApk = Join-Path $artifactDirectory 'previous-base.apk'
            [void](Invoke-DeliveryProcess $adb @('-s', $Device, 'pull', $base[0].Groups[1].Value.Trim(), $installedApk))
            $installedIdentity = Get-ApkIdentity $installedApk
            if ((Get-ApkCertificate $installedApk) -ne $actualCertificate) {
                throw 'Installed signing certificate differs. No uninstall was attempted. The initial debug-to-private replacement needs separate approval because uninstalling erases local app data.'
            }
            if ($installedIdentity.package -ne $packageId -or $VersionCode -le $installedIdentity.versionCode) {
                throw 'The update must preserve the package and use a strictly greater versionCode. No downgrade was attempted.'
            }
        }
        $installResult = Invoke-DeliveryProcess $adb @('-s', $Device, 'install', '-r', $signedApk)
        if ($installResult -notmatch '(?m)^Success\s*$') { throw 'adb did not confirm installation success.' }
        $manifest.installation = 'adb-confirmed'
        $manifest | ConvertTo-Json | Set-Content -LiteralPath $manifestPath -Encoding utf8
    }
    Write-Output "Verified private APK: $signedApk"
    Write-Output "Build record: $manifestPath"
    Write-Output 'Native launch, sign-in and retained-data behavior still require their separate acceptance checks.'
} finally {
    if ($null -ne $storePassword) { $storePassword.Dispose() }
    if ($null -ne $keyPassword) { $keyPassword.Dispose() }
    $env:HS_ANDROID_STORE_PASSWORD = $callerStorePassword
    $env:HS_ANDROID_KEY_PASSWORD = $callerKeyPassword
    $env:HS_DELIVERY_VERSION_CODE = $previousVersion
    $env:ANDROID_HOME = $previousAndroidHome
    $env:ANDROID_SDK_ROOT = $previousAndroidSdkRoot
    Pop-Location
}
