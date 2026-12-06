<#
.SYNOPSIS
  LibreTV v4.0 Windows PowerShell 一键打包上传与远端部署脚本（仅支持 SSH 密钥或交互认证，严禁硬编码密码）
.EXAMPLE
  .\deploy\upload-deploy.ps1 -ServerHost 192.144.137.50 -ServerUser root -RemoteDir /opt/libretv
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$ServerHost,

  [string]$ServerUser = 'root',
  [string]$RemoteDir = '/opt/libretv',
  [int]$Port = 22,
  [string]$IdentityFile = "$env:USERPROFILE\.ssh\id_ed25519"
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$TarName = "libretv-deploy-$(Get-Date -Format 'yyyyMMdd-HHmmss').tar.gz"
$LocalTar = Join-Path $env:TEMP $TarName
$RemoteTar = "/tmp/$TarName"

$SshArgs = @('-p', "$Port", '-o', 'StrictHostKeyChecking=accept-new')
$ScpArgs = @('-P', "$Port", '-o', 'StrictHostKeyChecking=accept-new')
if (Test-Path $IdentityFile) {
  $SshArgs += @('-i', $IdentityFile)
  $ScpArgs += @('-i', $IdentityFile)
}

Write-Host "[1/3] 打包干净源码 -> $LocalTar"
Push-Location $RepoRoot
try {
  tar -czf $LocalTar `
    --exclude=node_modules `
    --exclude=.next `
    --exclude=dist `
    --exclude=.git `
    --exclude=data `
    --exclude=.env `
    --exclude=.env*.local `
    --exclude=.legacy `
    --exclude=docs `
    --exclude=*.bak `
    --exclude=*.log `
    --exclude=*.tsbuildinfo `
    package.json package-lock.json tsconfig.json docker-compose.yml .dockerignore .env.example packages apps deploy
  if ($LASTEXITCODE -ne 0) { throw 'tar 打包失败' }
} finally {
  Pop-Location
}

try {
  Write-Host "[2/3] 上传安装包至 ${ServerUser}@${ServerHost}:${RemoteTar}"
  & scp @ScpArgs $LocalTar "${ServerUser}@${ServerHost}:${RemoteTar}"
  if ($LASTEXITCODE -ne 0) { throw 'scp 上传失败' }

  Write-Host "[3/3] 触发远端解压与 Docker Compose 构建启动 (${RemoteDir})"
  $RemoteCmd = "mkdir -p '$RemoteDir' && tar -xzf '$RemoteTar' -C '$RemoteDir' && rm -f '$RemoteTar' && sed -i 's/\r$//' '$RemoteDir/deploy/remote-up.sh' && chmod +x '$RemoteDir/deploy/remote-up.sh' && cd '$RemoteDir' && bash '$RemoteDir/deploy/remote-up.sh'"
  & ssh @SshArgs "${ServerUser}@${ServerHost}" $RemoteCmd
  if ($LASTEXITCODE -ne 0) { throw '远端部署失败' }

  Write-Host "[DONE] LibreTV v4.0 部署完成"
} finally {
  Remove-Item -Force -ErrorAction SilentlyContinue $LocalTar
}
