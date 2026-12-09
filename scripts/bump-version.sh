#!/usr/bin/env bash
# Change le numéro de version des fichiers CSS/JS pour forcer les navigateurs à charger la nouvelle version.
# Usage : ./scripts/bump-version.sh
set -euo pipefail
cd "$(dirname "$0")/.."
V=$(date +%Y%m%d%H%M)
sed -i -E "s#from \"\./(store|nova|free|tools)\.js(\?v=[^\"]*)?\"#from \"./\1.js?v=$V\"#g; s#from \"\./vendor/libs\.js(\?v=[^\"]*)?\"#from \"./vendor/libs.js?v=$V\"#g" js/*.js
sed -i -E "s#href=\"css/style\.css(\?v=[^\"]*)?\"#href=\"css/style.css?v=$V\"#; s#src=\"js/app\.js(\?v=[^\"]*)?\"#src=\"js/app.js?v=$V\"#" index.html
echo "Version : $V"
