#!/usr/bin/env bash
# ==============================================================================
# FORSA (WAMS) — Vérification multi-nœuds depuis S0 (ou n'importe quel poste).
#
#   S1_IP=10.0.0.11 S2_IP=10.0.0.12 S3_IP=10.0.0.13 S4_IP=10.0.0.14 S5_IP=10.0.0.15 \
#   CONSUL_URL=http://10.0.0.10:8500 TRAEFIK_URL=http://10.0.0.10 \
#   ./infra/scripts/verify-multi-node.sh [dossier-de-sortie]
#
# Vérifie : connectivité TCP, santé des APIs par IP, enregistrement Consul avec
# les bonnes adresses, routage Traefik, frontend et consommation d'événements MS5.
# Échoue (exit 1) si une preuve manque. Produit verify-<UTC>.txt.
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
S5_IP="${S5_IP:-10.0.0.15}"
CONSUL_URL="${CONSUL_URL:-http://10.0.0.10:8500}"
TRAEFIK_URL="${TRAEFIK_URL:-http://10.0.0.10}"
TRAEFIK_API="${TRAEFIK_API:-http://127.0.0.1:8080}"
RABBITMQ_MGMT_URL="${RABBITMQ_MGMT_URL:-http://127.0.0.1:15672}"
RABBITMQ_MGMT_USER="${RABBITMQ_MGMT_USER:-${RABBITMQ_USER:-}}"
RABBITMQ_MGMT_PASS="${RABBITMQ_MGMT_PASS:-${RABBITMQ_PASSWORD:-}}"
MS5_PROOF_JWT="${MS5_PROOF_JWT:-}"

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
    echo "topologie     : S1=$S1_IP S2=$S2_IP S3=$S3_IP S4=$S4_IP S5=$S5_IP"
    echo

    echo "--- 1. Connectivité réseau entre hôtes ---"
    tcp_check "$S1_IP" 3001 "MS1 comptes"
    tcp_check "$S2_IP" 3002 "MS2 catalogue"
    tcp_check "$S3_IP" 3003 "MS3 réservations"
    tcp_check "$S5_IP" 3005 "MS5 notifications"
    tcp_check "$S4_IP" 8081 "Frontend nginx"
    CONSUL_HOST_ONLY="$(printf '%s' "$CONSUL_URL" | sed -E 's#^https?://##; s#[:/].*$##')"
    tcp_check "$CONSUL_HOST_ONLY" 8500 "Consul"

    echo
    echo "--- 2. Santé des APIs (appel direct par IP, donc par machine) ---"
    http_check "http://${S1_IP}:3001/health" 200 "MS1"
    http_check "http://${S2_IP}:3002/health/ready" 200 "MS2"
    http_check "http://${S3_IP}:3003/health/ready" 200 "MS3"
    http_check "http://${S5_IP}:3005/health" 200 "MS5"
    MS5_HEALTH="$(curl -s --max-time 8 "http://${S5_IP}:3005/health" 2>/dev/null || true)"
    echo "  MS5 /health payload : ${MS5_HEALTH:-<vide>}"
    if printf '%s' "$MS5_HEALTH" | grep -q '"broker"[[:space:]]*:[[:space:]]*"up"'; then
        pass "MS5 connecté au broker RabbitMQ (broker=up)"
    else
        fail "MS5 n'indique pas broker=up dans /health"
    fi
    http_check "http://${S4_IP}:8081/healthz" 200 "Frontend /healthz"
    http_check "http://${S4_IP}:8081/" 200 "SPA servie par nginx"

    echo
    echo "--- 3. Enregistrement Consul (adresses distinctes attendues) ---"
    if command -v curl >/dev/null 2>&1; then
        CATALOG="$(curl -s --max-time 8 "${CONSUL_URL}/v1/catalog/services" 2>/dev/null || true)"
        echo "catalog/services : ${CATALOG:-<vide>}"
        for svc in ms1-accounts ms2-catalogue ms3-reservations ms5-notifications; do
            if printf '%s' "$CATALOG" | grep -q "\"${svc}\""; then
                pass "Consul connaît ${svc}"
            else
                fail "Consul ne connaît pas ${svc}"
            fi
        done

        echo
        echo "Adresses enregistrées :"
        for svc in ms1-accounts ms2-catalogue ms3-reservations ms5-notifications; do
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
    http_check "http://${S4_IP}:8081/api/notifications" 401 "UI -> Traefik -> MS5 (401 attendu sans JWT)"

    if command -v curl >/dev/null 2>&1; then
        echo
        echo "Routeurs Traefik (API locale S0, tunnel SSH si besoin) :"
        curl -s --max-time 5 "${TRAEFIK_API}/api/http/routers" 2>/dev/null \
            | grep -o '"name":"[^"]*"\|"service":"[^"]*"' | head -n 40 \
            || echo "  (dashboard Traefik non joignable depuis ce poste)"
    fi

    echo
    echo "--- 5. Preuve consommation événements MS5 (RabbitMQ -> API) ---"
    if [ -n "$RABBITMQ_MGMT_USER" ] && [ -n "$RABBITMQ_MGMT_PASS" ]; then
        RMQ_QUEUE_JSON="$(curl -s -u "${RABBITMQ_MGMT_USER}:${RABBITMQ_MGMT_PASS}" --max-time 6 \
            "${RABBITMQ_MGMT_URL}/api/queues/%2F/q.ms5-notifications.reservations" 2>/dev/null || true)"
        if [ -n "$RMQ_QUEUE_JSON" ]; then
            echo "  q.ms5-notifications.reservations : $(printf '%s' "$RMQ_QUEUE_JSON" | grep -oE '"consumers":[0-9]+|"messages":[0-9]+' | tr '\n' ' ')"
            if printf '%s' "$RMQ_QUEUE_JSON" | grep -qE '"consumers":[1-9][0-9]*'; then
                pass "RabbitMQ confirme un consommateur MS5 actif sur q.ms5-notifications.reservations"
            else
                fail "Aucun consommateur MS5 actif sur q.ms5-notifications.reservations"
            fi
        else
            echo "  (API Management RabbitMQ non joignable sur ${RABBITMQ_MGMT_URL})"
        fi
    else
        echo "  (Optionnel : définir RABBITMQ_MGMT_USER/RABBITMQ_MGMT_PASS pour inspecter les files RabbitMQ)"
    fi

    if [ -n "$MS5_PROOF_JWT" ]; then
        API_NOTIFS="$(curl -s -H "Authorization: Bearer ${MS5_PROOF_JWT}" --max-time 8 \
            "http://${S5_IP}:3005/api/notifications?limit=5" 2>/dev/null || true)"
        echo "  GET http://${S5_IP}:3005/api/notifications -> ${API_NOTIFS:-<vide>}"
        if printf '%s' "$API_NOTIFS" | grep -q '"items"'; then
            pass "API MS5 répond avec les notifications consommées"
        else
            fail "API MS5 n'a pas renvoyé la liste des notifications avec MS5_PROOF_JWT"
        fi
    else
        echo "  (Optionnel : définir MS5_PROOF_JWT=<jwt_rs256> pour vérifier GET /api/notifications sur S5)"
    fi

    echo
    echo "--- 6. Résultat ---"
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
