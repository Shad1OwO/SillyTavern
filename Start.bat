@echo off
pushd %~dp0
set NODE_ENV=production
call npm install --no-save --no-audit --no-fund --loglevel=error --no-progress --omit=dev --ignore-scripts
call npm --prefix web install --no-audit --no-fund --loglevel=error --no-progress --include=dev
if not exist web\.next\BUILD_ID call npm --prefix web run build
node server.js %*
pause
popd
