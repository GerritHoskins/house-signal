#Requires -Version 7.0
# Run: pwsh -NoProfile -File tests/delivery/android-certificate.test.ps1
# Only the pure parser function is loaded; no signing, build, key or device action occurs.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$path = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../scripts/delivery/android.ps1'))
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'The delivery script contains a syntax error.' }
$functions = @($ast.FindAll({
    param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'ConvertFrom-ApkSignerReport'
}, $false))
if ($functions.Count -ne 1) { throw 'Expected one production certificate parser.' }
. ([scriptblock]::Create($functions[0].Extent.Text))

# Labels/count lines observed from actual --verbose --print-certs output:
# build-tools 37 on the existing v2 APK and v3.0 receiver, and 35 on the v2 APK.
$digest = 'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c'
$other = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
$legacy = "Signer #1 certificate SHA-256 digest: $digest"
$v2 = "V2 Signer: certificate SHA-256 digest: $digest"
$v3 = "V3.0 Signer: certificate SHA-256 digest: $digest"
$script:checks = 0
function Assert-Accepts([string]$Report) {
    if ((ConvertFrom-ApkSignerReport $Report) -cne $digest.ToUpperInvariant()) { throw 'Incorrect certificate fingerprint returned.' }
    $script:checks++
}
function Assert-Rejects([string]$Report) {
    $rejected = $false
    try { [void](ConvertFrom-ApkSignerReport $Report) } catch { $rejected = $true }
    if (-not $rejected) { throw 'Ambiguous or incomplete signer report was accepted.' }
    $script:checks++
}
foreach ($certificate in @($legacy, $v2, $v3)) {
    Assert-Accepts "Verifies`nNumber of signers: 1`n$certificate`n"
}
Assert-Accepts "Verifies`r`nNumber of signers: 1`r`n$v2`r`n$v3`r`n"
Assert-Accepts "Number of signers: 1`n$legacy`nV3.0 Signer: certificate SHA-256 digest: $($digest.ToUpperInvariant())"
Assert-Rejects "Number of signers: 2`n$legacy`nSigner #2 certificate SHA-256 digest: $digest"
Assert-Rejects "Number of signers: 1`n$v2`nV3.0 Signer: certificate SHA-256 digest: $other"
Assert-Rejects "Number of signers: 1`n$legacy`nSigner #2 certificate SHA-256 digest: $digest"
Assert-Rejects "Number of signers: 0`n$v2"
Assert-Rejects $v2
Assert-Rejects "Number of signers: 1`nNumber of signers: 1`n$v2"
Assert-Rejects "Number of signers: 1`nV2 Signer: certificate SHA-256 digest: $($digest.Substring(1))"
Assert-Rejects "Number of signers: 1`nV2 Signer: public key SHA-256 digest: $digest"
Write-Output "PASS: $checks certificate parser checks; no build or device operations."
