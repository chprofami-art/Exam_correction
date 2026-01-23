
@echo off
cd /d "%~dp0"
title ProfAssistant AI - Lanceur

cls
echo ===================================================
echo      ProfAssistant AI - Gestionnaire de Clé
echo ===================================================
echo.

:: 1. Vérification de Node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
    color 0C
    echo [ERREUR CRITIQUE] Node.js est introuvable.
    echo Veuillez installer Node.js depuis : https://nodejs.org/
    echo Une fois installe, relancez ce fichier.
    pause
    exit
)

:: 2. Gestion intelligente de la Clé API
set "KEY_FILE=gemini_key.secret"
set "API_KEY="
set "CHANGE_KEY=N"

:: Lecture du fichier existant si présent
if exist "%KEY_FILE%" (
    set /p API_KEY=<"%KEY_FILE%"
)

:: Si une clé existe déjà, on la montre (masquée) et on propose de changer
if defined API_KEY (
    echo [INFO] Une cle API est deja enregistree.
    echo (Elle commence par : %API_KEY:~0,5%...)
    echo.
    set /p "CHANGE_KEY=Voulez-vous CHANGER cette cle (pour une neuve) ? (O/N) : "
)

:: Si l'utilisateur veut changer (O) ou si aucune clé n'est définie
if /i "%CHANGE_KEY%"=="O" set "API_KEY="

if not defined API_KEY (
    echo.
    echo ---------------------------------------------------------------
    echo [CONFIGURATION] Clé API requise pour le fonctionnement de l'IA.
    echo.
    echo 1. Allez sur : https://aistudio.google.com/
    echo 2. Cliquez sur "Get API key" puis "Create API key".
    echo 3. Copiez la clé et collez-la ci-dessous (clic droit pour coller).
    echo ---------------------------------------------------------------
    echo.
    set /p "API_KEY=Votre Clé API : "
    
    :: Sauvegarde de la clé dans le fichier secret
    echo %API_KEY%> "%KEY_FILE%"
) else (
    :: Relecture de sécurité pour s'assurer qu'il n'y a pas d'espaces
    set /p API_KEY=<"%KEY_FILE%"
)

:: 3. Installation des dépendances (seulement si le dossier node_modules est absent)
if not exist "node_modules" (
    echo.
    echo [INSTALLATION] Premier lancement detecte...
    echo Installation des modules requis en cours...
    call npm install
    if %errorlevel% neq 0 (
        color 0C
        echo [ERREUR] L'installation a echoue. Verifiez votre connexion internet.
        pause
        exit
    )
)

:: 4. Lancement de l'application
cls
echo ===================================================
echo      Demarrage de l'application...
echo ===================================================
echo.
echo L'interface va s'ouvrir dans votre navigateur.
echo Laissez cette fenetre ouverte tant que vous utilisez l'app.
echo.

:: Injection de la clé dans l'environnement du processus
set API_KEY=%API_KEY%

:: Démarrage de Vite
call npm run dev
