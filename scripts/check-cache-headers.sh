#!/usr/bin/env bash
# Auditoría de caché HTTP de las rutas públicas.
#
# Para cada URL del sitemap comprueba las cabeceras de caché que devuelve el
# origen (no el CDN): `cache-control`, `x-nextjs-cache` y `x-nextjs-prerender`.
# Sirve para detectar rutas públicas que se renderizan en cada petición
# (`private, no-cache`) y rutas estáticas con `s-maxage` excessive.
#
# Uso:
#   bash scripts/check-cache-headers.sh [BASE_URL]
#
# Por defecto usa la URL de producción. No modifica nada: solo peticiones HEAD.

set -uo pipefail

BASE_URL="${1:-https://the-serene-lens-nuevo.onrender.com}"
SITEMAP="${BASE_URL%/}/sitemap.xml"

TMP_URLS="$(mktemp)"
TMP_OUT="$(mktemp)"
trap 'rm -f "$TMP_URLS" "$TMP_OUT"' EXIT

echo "== Auditoría de caché: $BASE_URL =="

if ! curl -sf --max-time 30 "$SITEMAP" -o "$TMP_URLS.xml" 2>/dev/null; then
  echo "!! No se pudo descargar el sitemap: $SITEMAP" >&2
  exit 1
fi

grep -oE "<loc>[^<]+</loc>" "$TMP_URLS.xml" \
  | sed -E "s#</?loc>##g" \
  | grep -v "^$BASE_URL/sitemap" \
  > "$TMP_URLS"

TOTAL=$(wc -l < "$TMP_URLS" | tr -d ' ')
echo "URLs en el sitemap: $TOTAL"
echo

while IFS= read -r url; do
  [ -z "$url" ] && continue
  path="${url#$BASE_URL}"
  [ "$path" = "$url" ] && path="/"
  headers="$(curl -sSI --max-time 20 "$url" 2>/dev/null)"
  # Con `-I` curl puede devolver varias líneas de estado (103 Early Hints +
  # 200): vale la última.
  code="$(printf '%s' "$headers" | awk '/^HTTP\//{c=$2} END{print c}')"
  cc="$(printf '%s' "$headers" | grep -i '^cache-control:' | head -1 | cut -d' ' -f2- | tr -d '\r')"
  ncache="$(printf '%s' "$headers" | grep -i '^x-nextjs-cache:' | head -1 | cut -d' ' -f2- | tr -d '\r')"
  prerender="$(printf '%s' "$headers" | grep -i '^x-nextjs-prerender:' | head -1 | cut -d' ' -f2- | tr -d '\r')"
  # Un `Set-Cookie` impide que un CDN cachee la respuesta (cf-cache-status:
  # DYNAMIC): por eso se reporta como columna propia.
  setcookie="$(printf '%s' "$headers" | grep -ic '^set-cookie:' || true)"
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$code" "$path" "$cc" "$ncache" "$prerender" "$setcookie" >> "$TMP_OUT"
done < "$TMP_URLS"

echo "== Resumen por tipo de caché =="
awk -F'\t' '
  {
    if ($3 ~ /^private|no-store|no-cache/) tipo="dinamica";
    else if ($3 == "") tipo="sin-cache-control";
    else if ($3 ~ /s-maxage=31536000/) tipo="estatica-s-maxage-1-ano";
    else tipo="cacheable";
    n[tipo]++;
    if ($6+0 > 0) sc++;
  }
  END {
    for (t in n) printf "  %-24s %d\n", t, n[t];
    printf "  %-24s %d\n", "con Set-Cookie", sc;
  }' "$TMP_OUT" | sort

echo
echo "== Rutas con cache-control dinámico (se renderizan en cada petición) =="
awk -F'\t' '$3 ~ /^private|no-store|no-cache/ {printf "  %s %s\n", $1, $2}' "$TMP_OUT" | head -60

echo
echo "== Rutas con s-maxage de 1 año (no cacheables en un CDN sin riesgo) =="
awk -F'\t' '$3 ~ /s-maxage=31536000/ {printf "  %s %s\n", $1, $2}' "$TMP_OUT" | head -40

echo
echo "== Rutas con Set-Cookie (el CDN no puede cachearlas: cf-cache-status DYNAMIC) =="
awk -F'\t' '$6+0 > 0 {printf "  %s %s\n", $1, $2}' "$TMP_OUT" | head -40

echo
echo "Detalle completo: $TMP_OUT (se borra al salir)"
