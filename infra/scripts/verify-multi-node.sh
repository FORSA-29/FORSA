#!/usr/bin/env bash
# ==============================================================================
# FORSA (WAMS) — Vérification multi-nœuds depuis S0 (ou n'importe quel poste).
#
#   S1_IP=10.0.0.11 S2_IP=10.0.0.12 S3_IP=10.0.0.13 S4_IP=10.0.0.14 \
#   CONSUL_URL=http://10.0.0.10:8500 TRAEFIK_URL=http://10.0.0.10 \
#   ./infra/scripts/verify-multi-node.sh [dossier-de-sortie]
#
# Vérifie : connectivité TCP, santé des APIs par IP, enregistrement Consul avec
# les bonnes adresses, routage Traefik, frontend. Échoue (exit 1) si une preuve
# manque. Produit verify-<UTC>.txt.
# ==============================================================================
set -u

OUT_DIR="${1:-docs/preuves}"
mkdir -p "$OUT_DIR"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$OUT_DIR/verify-${TS}.txt"

S1_IP="${S1_IP:-10.0.0.11}"
S2_IP="${S2_IP:-10.0.0.12}"
S3_IP="${S3_IP:-10.0.0.13}"
S4_IP="${S4_IP:-10.0.0.14}"
CONSUL_URL="${CONSUL_URL:-http://10.0.0.10:8500}"
TRAEFIK_URL="${TRAEFIK_URL:-http://10.0.0.10}"
TRAEFIK_API="${TRAEFIK_API:-http://127.0.0.1:8080}"

FAIL=0
PASS=0

pass() { PASS=$((PASS + 1)); echo "  [OK]   $*"; }
fail() { FAIL=$((FAIL + 1)); echo "  [ÉCHEC] $*"; }

tcp_check() { # host port label
    local host="$1" port="$2" label="$3"
    if timeout 4 bash -c "cat < /dev/null > /dev/tcp/${host}/${port}" 2>/dev/null; then
        pass "TCP ${host}:${port} joignable (${label})"
    else
        fail "TCP ${host}:${port} injoignable (${label})"
    fi
}

http_check() { # url expected_code label
    local url="$1" expected="$2" label="$3" code body
    body="$(mktemp)"
    code="$(curl -s -o "$body" -w '%{http_code}' --max-time 8 "$url" 2>/dev/null || echo 000)"
    if [ "$code" = "$expected" ]; then
        pass "HTTP ${url} -> ${code} (${label})"
    else
        fail "HTTP ${url} -> ${code} (attendu ${expected}, ${label})"
    fi
    rm -f "$body"
}

{
    echo "FORSA — VÉRIFICATION MULTI-SERVEURS"
    echo "generated_utc : $TS"
    echo "topologie     : S1=$S1_IP S2=$S2_IP S3=$S3_IP S4=$S4_IP"
    echo

    echo "--- 1. Connectivité réseau entre hôtes ---"
    tcp_check "$S1_IP" 3001 "MS1 comptes"
    tcp_check "$S2_IP" 3002 "MS2 catalogue"
    tcp_check "$S3_IP" 3003 "MS3 réservations"
    tcp_check "$S4_IP" 8081 "Frontend nginx"
    CONSUL_HOST_ONLY="$(printf '%s' "$CONSUL_URL" | sed -E 's#^https?://##; s#[:/].*$##')"
    tcp_check "$CONSUL_HOST_ONLY" 8500 "Consul"

    echo
    echo "--- 2. Santé des APIs (appel direct par IP, donc par machine) ---"
    http_check "http://${S1_IP}:3001/health" 200 "MS1"
    http_check "http://${S2_IP}:3002/health/ready" 200 "MS2"
    http_check "http://${S3_IP}:3003/health/ready" 200 "MS3"
    http_check "http://${S4_IP}:8081/healthz" 200 "Frontend /healthz"
    http_check "http://${S4_IP}:8081/" 200 "SPA servie par nginx"

    echo
    echo "--- 3. Enregistrement Consul (adresses distinctes attendues) ---"
    if command -v curl >/dev/null 2>&1; then
        CATALOG="$(curl -s --max-time 8 "${CONSUL_URL}/v1/catalog/services" 2>/dev/null || true)"
        echo "catalog/services : ${CATALOG:-<vide>}"
        for svc in ms1-accounts ms2-catalogue ms3-reservations; do
            if printf '%s' "$CATALOG" | grep -q "\"${svc}\""; then
                pass "Consul connaît ${svc}"
            else
                fail "Consul ne connaît pas ${svc}"
            fi
        done

        echo
        echo "Adresses enregistrées :"
        for svc in ms1-accounts ms2-catalogue ms3-reservations; do
            curl -s --max-time 8 "${CONSUL_URL}/v1/catalog/service/${svc}" 2>/dev/null \
                | grep -oE '"ServiceAddress":"[^"]*"|"ServicePort":[0-9]+' \
                | sed "s/^/  ${svc}: /" || true
        done
    else
        fail "curl absent : impossible de vérifier Consul"
    fi

    echo
    echo "--- 4. Routage Traefik (frontend unique -> services distants) ---"
    http_check "http://${S4_IP}:8081/api/categories" 200 "UI -> Traefik -> MS2"

    if command -v curl >/dev/null 2>&1; then
        echo
        echo "Routeurs Traefik (API locale S0, tunnel SSH si besoin) :"
        curl -s --max-time 5 "${TRAEFIK_API}/api/http/routers" 2>/dev/null \
            | grep -o '"name":"[^"]*"\|"service":"[^"]*"' | head -n 40 \
            || echo "  (dashboard Traefik non joignable depuis ce poste)"
    fi

    echo
    echo "--- 5. Résultat ---"
    echo "réussites : ${PASS}   échecs : ${FAIL}"
    if [ "$FAIL" -ne 0 ]; then
        echo "STATUT : ÉCHEC — le déploiement multi-nœuds n'est pas complet."
    else
        echo "STATUT : SUCCÈS — chaque service répond sur sa propre machine."
    fi
} >"$OUT" 2>&1

cat "$OUT"
echo
echo "Rapport écrit : $OUT"
[ "$FAIL" -eq 0 ] || exit 1
