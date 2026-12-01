
$ErrorActionPreference = 'Stop'
try {
    Add-Type -Path (Join-Path $PSScriptRoot 'core.cs'), (Join-Path $PSScriptRoot 'view.cs') -ReferencedAssemblies PresentationFramework, PresentationCore, WindowsBase, System.Xaml, System.Web.Extensions
    exit [BetterAlerts.Program]::Run()
}
finally {
    foreach ($source in 'core.cs', 'view.cs', 'helper.ps1') {
        Remove-Item -LiteralPath (Join-Path $PSScriptRoot $source) -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $PSScriptRoot -Force -ErrorAction SilentlyContinue
}
