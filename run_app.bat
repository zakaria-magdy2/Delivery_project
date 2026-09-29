@echo off
cd /d "%~dp0"
call npm run build
if errorlevel 1 (
  echo [خطأ] فشل بناء الواجهة - تأكد من تنفيذ npm install أولاً
  pause
  exit /b 1
)
cd /d "%~dp0server"
call npm run build
if errorlevel 1 (
  echo [خطأ] فشل بناء السيرفر - تأكد من تنفيذ npm install داخل مجلد server أولاً
  pause
  exit /b 1
)
call npx prisma migrate deploy
if errorlevel 1 (
  echo [تحذير] فشل ترحيل قاعدة البيانات - تأكد من تشغيل PostgreSQL وإعداد DATABASE_URL
  pause
)
cd /d "%~dp0"
call npx electron .