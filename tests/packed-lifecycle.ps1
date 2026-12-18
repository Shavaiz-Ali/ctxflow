param([Parameter(Mandatory)][string]$Archive, [Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'
$Archive = (Resolve-Path -LiteralPath $Archive).Path
$root = [IO.Directory]::CreateTempSubdirectory('ctxflow-upgrade-').FullName
$proof = [guid]::NewGuid().ToString()
$marker = Join-Path $root '.owner'
[IO.File]::WriteAllText($marker,$proof)
$baselines = @{
 '0.1.0' = 'e13f32fc8e3335103c7699792027035df6dbf3e2fdc101b03fc986c952311f7a'
 '0.2.0-beta.2' = 'afb85702794aeb4bc9572637e87c4e628b7ac8f34de8b6e7c76fda4b29a55a00'
}
function Invoke-UpgradeCheck([string]$step) {
 node tests/packed-upgrade.ts $step $prefix $fixture $Version $source
 if ($LASTEXITCODE) { throw "Failed $step from $source" }
}
function Install-Fixture([string]$file) {
 npm install --global --prefix $prefix --ignore-scripts --no-audit --no-fund $file
 if ($LASTEXITCODE) { throw 'Fixture install failed' }
 # Compare candidate files, since a beta.2 upgrade can have identical versions.
 if ($file -eq $Archive) {
  $modules=if($IsWindows){'node_modules'}else{'lib/node_modules'}
  $installed=Join-Path $prefix "$modules/@getctxflow/cli"
  foreach ($item in Get-ChildItem -LiteralPath $expected -File -Recurse) {
    $path=Join-Path $installed ([IO.Path]::GetRelativePath($expected,$item.FullName))
    if ((Get-FileHash -LiteralPath $path).Hash -ne (Get-FileHash -LiteralPath $item.FullName).Hash) {throw "Installed candidate mismatch at $path"}
  }
 }
}
function Uninstall-Fixture {
 npm uninstall --global --prefix $prefix --ignore-scripts --no-audit --no-fund '@getctxflow/cli'
 if ($LASTEXITCODE) {throw 'Fixture removal failed'}
 $shim=if($IsWindows){'ctxflow.cmd'}else{'bin/ctxflow'}
 if(Test-Path -LiteralPath (Join-Path $prefix $shim)){throw 'Shim survived removal'}
 Invoke-UpgradeCheck uninstalled
}
try {
 $expected=Join-Path $root 'package'
 tar -xzf $Archive -C $root
 if($LASTEXITCODE){throw 'Candidate extraction failed'}
 Get-FileHash -LiteralPath $Archive | Format-List
 foreach($source in $baselines.Keys){
  $fixture=Join-Path $root "fixture $source"
  $prefix=Join-Path $root "prefix $source"
  $dist=Invoke-RestMethod "https://registry.npmjs.org/@getctxflow%2fcli/$source"
  $file=Join-Path $root "cli-$source.tgz"
  if($dist.name -cne '@getctxflow/cli' -or $dist.version -cne $source -or $dist.dist.tarball -cne "https://registry.npmjs.org/@getctxflow/cli/-/cli-$source.tgz"){throw 'Wrong source package'}
  Invoke-WebRequest $dist.dist.tarball -OutFile $file
  $sri='sha512-'+[Convert]::ToBase64String([Security.Cryptography.SHA512]::HashData([IO.File]::ReadAllBytes($file)))
  if($sri -cne $dist.dist.integrity -or (Get-FileHash $file).Hash -ne $baselines[$source]){throw 'Baseline integrity mismatch'}
  Write-Output "Verified $source $sri"
  Install-Fixture $file
  Invoke-UpgradeCheck seed
  Install-Fixture $Archive
  Invoke-UpgradeCheck verify
  Uninstall-Fixture
  Install-Fixture $Archive
  Invoke-UpgradeCheck reinstalled
  Uninstall-Fixture
  Install-Fixture $file
  Invoke-UpgradeCheck older-reader
  Uninstall-Fixture
  $prefix=Join-Path $root "relocated $source"
  Install-Fixture $Archive
  Invoke-UpgradeCheck moved
  Uninstall-Fixture
 }
} finally {
 if ((Split-Path $root -Parent) -eq [IO.Path]::GetTempPath().TrimEnd([IO.Path]::DirectorySeparatorChar) -and !(Get-Item -LiteralPath $root).LinkType -and [IO.File]::ReadAllText($marker) -ceq $proof) {
   Remove-Item -LiteralPath $root -Force -Recurse
 }
}
